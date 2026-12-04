import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUITS, createDeck, shuffle, createGame, cloneState, totalCards, isWon,
  canMoveToFoundation, canMoveTableau, canDrawFromStock,
  drawFromStock, moveToFoundation, moveTableau, topCard,
} from '../js/game.js';

// Deterministic RNG (mulberry32) for reproducible deals.
function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function card(suit, rank) { return { id: Math.floor(Math.random() * 1e9), suit, rank, faceUp: true }; }
function col(...cards) { return cards.map(c => ({ ...c, faceUp: true })); }
function stateWith(tableau, stock = [], waste = [], foundations = [[], [], [], []]) {
  const cols = Array.from({ length: 7 }, (_, i) => tableau[i] ?? []);
  return { stock: [...stock], waste: [...waste], foundations: foundations.map(f => [...f]), tableau: cols };
}

test('createGame deals a valid Klondike layout', () => {
  const state = createGame({ rng: seededRng(42) });
  assert.equal(totalCards(state), 52);
  for (let i = 0; i < 7; i++) {
    assert.equal(state.tableau[i].length, i + 1);
    for (let j = 0; j < state.tableau[i].length - 1; j++) {
      assert.equal(state.tableau[i][j].faceUp, false);
    }
    assert.equal(state.tableau[i][i].faceUp, true);
  }
  assert.equal(state.stock.length, 24);
  assert.ok(state.stock.every(c => !c.faceUp));
  assert.equal(state.waste.length, 0);
  assert.ok(state.foundations.every(f => f.length === 0));
});

test('createGame is deterministic for a seeded RNG and differs across seeds', () => {
  const a = createGame({ rng: seededRng(1) });
  const b = createGame({ rng: seededRng(1) });
  const c = createGame({ rng: seededRng(2) });
  assert.deepEqual(a, b); // same seed → identical deal
  const sig = s => JSON.stringify(s.tableau.map(col => col.map(x => `${x.suit}:${x.rank}`)));
  assert.notEqual(sig(a), sig(c)); // different seed → different deal
});

test('shuffle keeps all 52 unique cards and is deterministic for a seeded RNG', () => {
  const deck = createDeck();
  assert.equal(deck.length, 52);
  const s1 = shuffle(deck, seededRng(7));
  const s2 = shuffle(deck, seededRng(7));
  assert.deepEqual(s1, s2);
  const keys = new Set(s1.map(c => `${c.suit}:${c.rank}`));
  assert.equal(keys.size, 52);
});

test('drawFromStock moves the top stock card to waste and flips it face up', () => {
  const state = createGame({ rng: seededRng(3) });
  const top = state.stock[state.stock.length - 1];
  const next = drawFromStock(state);
  assert.equal(next.stock.length, state.stock.length - 1);
  assert.equal(next.waste.length, 1);
  assert.deepEqual({ suit: next.waste[0].suit, rank: next.waste[0].rank }, { suit: top.suit, rank: top.rank });
  assert.equal(next.waste[0].faceUp, true);
});

test('drawFromStock recycles waste back into stock when the stock is empty', () => {
  const state = createGame({ rng: seededRng(5) });
  // drain the stock by drawing all cards out of it (no other moves needed)
  let s = state;
  for (let i = 0; i < 24; i++) s = drawFromStock(s);
  assert.equal(s.stock.length, 0);
  assert.equal(s.waste.length, 24);
  const next = drawFromStock(s); // recycle
  assert.equal(next.waste.length, 0);
  assert.equal(next.stock.length, 24);
  // the first card drawn is now on top of the stock (last element = top)
  const firstDrawn = s.waste[0];
  assert.deepEqual({ suit: next.stock[next.stock.length - 1].suit, rank: next.stock[next.stock.length - 1].rank },
    { suit: firstDrawn.suit, rank: firstDrawn.rank });
  assert.ok(next.stock.every(c => !c.faceUp));
});

test('drawFromStock returns null when there is nothing to draw or recycle', () => {
  const empty = stateWith([[]]); // no stock, no waste
  assert.equal(drawFromStock(empty), null);
});

test('moveToFoundation accepts an Ace on an empty foundation and rejects non-Aces', () => {
  const ace = card('spades', 1);
  const state = stateWith([[]], [], [ace]); // waste has the ace
  const next = moveToFoundation(state, { type: 'waste' });
  assert.ok(next);
  assert.equal(next.foundations[0].length, 1);
  assert.equal(next.waste.length, 0);

  const notAce = card('spades', 5);
  assert.equal(moveToFoundation(stateWith([[]], [], [notAce]), { type: 'waste' }), null);
});

test('moveToFoundation accepts same-suit rank+1 and rejects wrong suit / wrong rank', () => {
  const state = stateWith([[]], [], [card('hearts', 2)], [[], [card('hearts', 1)], [], []]);
  const next = moveToFoundation(state, { type: 'waste' });
  assert.ok(next);
  assert.equal(next.foundations[1].length, 2);

  const wrongSuit = stateWith([[]], [], [card('clubs', 2)], [[card('spades', 1)], [], [], []]);
  assert.equal(moveToFoundation(wrongSuit, { type: 'waste' }), null);

  const wrongRank = stateWith([[]], [], [card('hearts', 4)], [[], [card('hearts', 1)], [], []]);
  assert.equal(moveToFoundation(wrongRank, { type: 'waste' }), null);
});

test('moveToFoundation from a tableau column flips the card below face up', () => {
  const state = stateWith([col(card('spades', 1), card('clubs', 9))]);
  // top of column is the ace (face up), below it a face-down card
  state.tableau[0] = [{ ...card('clubs', 9), faceUp: false }, { ...card('spades', 1), faceUp: true }];
  const next = moveToFoundation(state, { type: 'tableau', col: 0 });
  assert.ok(next);
  assert.equal(next.tableau[0].length, 1);
  assert.equal(next.tableau[0][0].faceUp, true); // flipped
});

test('moveTableau moves a single card onto an opposite-color rank+1 target', () => {
  const state = stateWith([col(card('spades', 8)), col(card('hearts', 9))]);
  const next = moveTableau(state, 0, 0, 1);
  assert.ok(next);
  assert.equal(next.tableau[0].length, 0);
  assert.equal(next.tableau[1].length, 2);
  assert.deepEqual({ suit: next.tableau[1][1].suit, rank: next.tableau[1][1].rank }, { suit: 'spades', rank: 8 });
});

test('moveTableau rejects same-color targets and wrong ranks', () => {
  const state = stateWith([col(card('spades', 8)), col(card('clubs', 9))]); // both black
  assert.equal(moveTableau(state, 0, 0, 1), null);

  const wrongRank = stateWith([col(card('spades', 8)), col(card('hearts', 11))]);
  assert.equal(moveTableau(wrongRank, 0, 0, 1), null);
});

test('moveTableau rejects moving a sequence of 2+ cards to an empty column', () => {
  const state = stateWith([col(card('spades', 12), card('hearts', 11), card('spades', 10))]);
  // bottom-first: Q(12) at index 0, J(11) at index 1, T(10) at index 2 (top)
  const next = moveTableau(state, 0, 1, 6); // move J+T (top two cards) to empty column
  assert.equal(next, null); // sequence of 2 cards cannot go to an empty column
});

test('moveTableau rejects a sequence whose bottom card is not one rank below the target top', () => {
  const state = stateWith([col(card('spades', 12), card('hearts', 11), card('spades', 10))]);
  state.tableau[6] = [{ ...card('hearts', 13), faceUp: true }]; // red King on top
  const next = moveTableau(state, 0, 1, 6); // bottom of sequence is J(11) on red K(13): not one rank lower
  assert.equal(next, null);
});

test('moveTableau moves a sequence onto the correct target (rank+1, opposite color)', () => {
  const state = stateWith([col(card('spades', 12), card('hearts', 11), card('spades', 10))]);
  state.tableau[6] = [{ ...card('spades', 12), faceUp: true }]; // black Queen on top
  const next = moveTableau(state, 0, 1, 6); // bottom of sequence is J(11) on red Q(12): opposite color ✓ one rank lower ✓
  assert.ok(next);
  assert.equal(next.tableau[0].length, 1); // only the Q remains
  assert.equal(next.tableau[0][0].faceUp, true); // flipped face up
  assert.equal(next.tableau[6].length, 3); // Q + J + T
});

test('moveTableau rejects moving a sequence onto the same column and to an empty column unless it is a single King', () => {
  const state = stateWith([col(card('spades', 13))]);
  assert.equal(moveTableau(state, 0, 0, 0), null); // same column

  const king = stateWith([col(card('spades', 13))]);
  const next = moveTableau(king, 0, 0, 6);
  assert.ok(next); // single King to empty column ✓
  assert.equal(next.tableau[6].length, 1);

  const twoKings = stateWith([col(card('spades', 13), card('hearts', 12))]);
  assert.equal(moveTableau(twoKings, 0, 0, 6), null); // sequence of 2 cannot go to empty column
});

test('moveTableau rejects moving a sequence whose cards are not descending', () => {
  const state = stateWith([col(card('spades', 10), card('hearts', 12))]); // not descending
  assert.equal(moveTableau(state, 0, 0, 6), null);
});

test('moveTableau rejects moving a sequence that includes a face-down card', () => {
  const state = stateWith([col(card('spades', 12), card('hearts', 11))]);
  state.tableau[0] = [{ ...card('spades', 12), faceUp: false }, { ...card('hearts', 11), faceUp: true }];
  assert.equal(moveTableau(state, 0, 0, 6), null); // includes face-down card
});

test('isWon is false initially and true when all foundations are full', () => {
  const state = createGame({ rng: seededRng(11) });
  assert.equal(isWon(state), false);
  const won = { ...cloneState(state) };
  won.foundations = SUITS.map(suit => {
    const f = [];
    for (let r = 1; r <= 13; r++) f.push({ id: Math.floor(Math.random() * 1e9), suit, rank: r, faceUp: true });
    return f;
  });
  won.stock = []; won.waste = []; won.tableau = [[], [], [], [], [], [], []];
  assert.equal(isWon(won), true);
});

test('moves are pure: the input state is never mutated', () => {
  const state = createGame({ rng: seededRng(13) });
  const before = JSON.stringify(state);
  drawFromStock(state);
  moveToFoundation(state, { type: 'waste' });
  moveTableau(state, 0, 0, 1);
  assert.equal(JSON.stringify(state), before);
});

test('validators agree with the move functions (consistency)', () => {
  const state = createGame({ rng: seededRng(17) });
  // draw a few cards so there is something to move
  let s = state;
  for (let i = 0; i < 5; i++) s = drawFromStock(s);
  for (let col = 0; col < 7; col++) {
    const topIdx = s.tableau[col].length - 1;
    if (topIdx >= 0) {
      for (let to = 0; to < 7; to++) {
        const can = canMoveTableau(s, col, topIdx, to);
        const moved = moveTableau(s, col, topIdx, to);
        assert.equal(can, moved !== null, `col ${col} -> col ${to}: validator/move disagree`);
      }
    }
  }
  const canF = canMoveToFoundation(s, { type: 'waste' });
  const movedF = moveToFoundation(s, { type: 'waste' });
  assert.equal(canF, movedF !== null);
});

test('a random game stays valid (52 cards, no crash) for many moves', () => {
  let s = createGame({ rng: seededRng(23) });
  for (let step = 0; step < 300 && !isWon(s); step++) {
    const moves = [];
    if (canDrawFromStock(s)) moves.push(() => drawFromStock(s));
    for (let col = 0; col < 7; col++) {
      for (let i = 0; i < s.tableau[col].length; i++) {
        for (let to = 0; to < 7; to++) {
          if (canMoveTableau(s, col, i, to)) moves.push(() => moveTableau(s, col, i, to));
        }
      }
      if (s.tableau[col].length > 0 && canMoveToFoundation(s, { type: 'tableau', col })) {
        moves.push(() => moveToFoundation(s, { type: 'tableau', col }));
      }
    }
    if (canMoveToFoundation(s, { type: 'waste' })) moves.push(() => moveToFoundation(s, { type: 'waste' }));
    if (moves.length === 0) break; // no legal moves left — game is stuck
    const pick = Math.floor(Math.random() * moves.length);
    s = moves[pick]();
    assert.equal(totalCards(s), 52, `card count broke at step ${step}`);
    assert.ok(s.tableau.every(col => col.length <= 52), 'column overflow');
    assert.ok(s.foundations.every(f => f.length <= 13), 'foundation overflow');
    assert.ok(s.stock.length + s.waste.length <= 52, 'stock/waste overflow');
  }
});
