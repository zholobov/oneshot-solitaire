// Classic Klondike Solitaire — pure game logic.
// No DOM access here: every function takes a state object and returns a NEW
// state object (or null when the move is illegal). This keeps the logic fully
// testable in Node and makes undo trivial (keep a stack of previous states).
//
// State shape:
// {
//   stock:      Card[],            // face-down cards; top = last element
//   waste:      Card[],            // face-up cards; top = last element
//   foundations: Card[][4],        // index 0..3 = SUITS order; top = last element
//   tableau:    Card[][7],         // each column is bottom-first; top = last element
// }
// Card: { id, suit, rank (1=Ace..13=King), faceUp }
// Tableau cards carry a faceUp flag; stock/waste/foundation cards are always face up.

export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'];
export const SUIT_SYMBOLS = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' };
export const RED_SUITS = new Set(['hearts', 'diamonds']);

export function isRed(card) { return RED_SUITS.has(card.suit); }

export function createDeck() {
  const deck = [];
  let id = 0;
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 13; rank++) {
      deck.push({ id: id++, suit, rank });
    }
  }
  return deck;
}

export function defaultRng() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 4294967296;
}

export function shuffle(deck, rng = defaultRng) {
  const arr = [...deck];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createGame({ rng = defaultRng } = {}) {
  const deck = shuffle(createDeck(), rng);
  let idx = 0;
  const tableau = [];
  for (let i = 0; i < 7; i++) {
    const col = [];
    for (let j = 0; j <= i; j++) {
      const card = deck[idx++];
      col.push({ ...card, faceUp: j === i }); // top card of each column is face up
    }
    tableau.push(col);
  }
  const stock = deck.slice(idx).map(c => ({ ...c, faceUp: false }));
  return { stock, waste: [], foundations: [[], [], [], []], tableau };
}

export function topCard(pile) { return pile.length ? pile[pile.length - 1] : null; }

export function cloneState(state) {
  return {
    stock: state.stock.map(c => ({ ...c })),
    waste: state.waste.map(c => ({ ...c })),
    foundations: state.foundations.map(f => f.map(c => ({ ...c }))),
    tableau: state.tableau.map(col => col.map(c => ({ ...c }))),
  };
}

export function totalCards(state) {
  return state.stock.length + state.waste.length
    + state.foundations.reduce((n, f) => n + f.length, 0)
    + state.tableau.reduce((n, col) => n + col.length, 0);
}

export function isWon(state) {
  return state.foundations.every(f => f.length === 13);
}

// --- validators -----------------------------------------------------------

export function canMoveToFoundation(state, source) {
  const card = source.type === 'waste' ? topCard(state.waste) : topCard(state.tableau[source.col]);
  if (!card || !card.faceUp) return false;
  const fi = SUITS.indexOf(card.suit);
  const foundation = state.foundations[fi];
  if (foundation.length === 0) return card.rank === 1;
  const top = foundation[foundation.length - 1];
  return card.suit === top.suit && card.rank === top.rank + 1;
}

export function canMoveTableau(state, fromCol, fromIndex, toCol) {
  if (fromCol === toCol) return false;
  const from = state.tableau[fromCol];
  if (fromIndex < 0 || fromIndex >= from.length) return false;
  const moving = from.slice(fromIndex);
  if (moving.some(c => !c.faceUp)) return false;
  for (let i = 0; i < moving.length - 1; i++) {
    if (moving[i].rank <= moving[i + 1].rank) return false; // must descend
  }
  const bottom = moving[0]; // lowest card of the sequence (closest to column bottom)
  const to = state.tableau[toCol];
  if (to.length === 0) {
    return moving.length === 1 && bottom.rank === 13; // only a single King
  }
  const targetTop = to[to.length - 1];
  return bottom.rank === targetTop.rank - 1 && isRed(bottom) !== isRed(targetTop);
}

export function canDrawFromStock(state) {
  return state.stock.length > 0 || state.waste.length > 0;
}

// --- moves (pure: return a new state, or null if illegal) ------------------

export function drawFromStock(state) {
  if (!canDrawFromStock(state)) return null;
  const next = cloneState(state);
  if (next.stock.length > 0) {
    const card = next.stock.pop(); // top of stock
    next.waste.push({ ...card, faceUp: true });
  } else {
    // recycle waste back into stock (all face down), standard Klondike rule
    next.stock = next.waste.reverse().map(c => ({ ...c, faceUp: false }));
    next.waste = [];
  }
  return next;
}

export function moveToFoundation(state, source) {
  if (!canMoveToFoundation(state, source)) return null;
  const next = cloneState(state);
  let card;
  if (source.type === 'waste') {
    card = next.waste.pop();
  } else {
    const col = next.tableau[source.col];
    card = col.pop(); // only the top card can move to a foundation
    if (col.length > 0 && !col[col.length - 1].faceUp) {
      col[col.length - 1] = { ...col[col.length - 1], faceUp: true };
    }
  }
  const fi = SUITS.indexOf(card.suit);
  next.foundations[fi].push({ ...card, faceUp: true });
  return next;
}

export function moveTableau(state, fromCol, fromIndex, toCol) {
  if (!canMoveTableau(state, fromCol, fromIndex, toCol)) return null;
  const next = cloneState(state);
  const from = next.tableau[fromCol];
  const moving = from.splice(fromIndex); // bottom-first slice of the sequence
  if (from.length > 0 && !from[from.length - 1].faceUp) {
    from[from.length - 1] = { ...from[from.length - 1], faceUp: true };
  }
  next.tableau[toCol].push(...moving);
  return next;
}
