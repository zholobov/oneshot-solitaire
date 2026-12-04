// UI layer for the Solitaire PWA.
// Renders the board from a pure game state (js/game.js) and wires up
// touch/mouse interactions: tap to select, tap a destination to move,
// double-tap a face-up top card to send it to the foundations.

import {
  SUITS, SUIT_SYMBOLS, isRed, createGame, cloneState, totalCards, isWon,
  canMoveToFoundation, canMoveTableau, drawFromStock, moveToFoundation, moveTableau, topCard,
} from './game.js';

const STORAGE_KEY = 'solitaire-pwa.state.v1';
const HISTORY_LIMIT = 100;
const DOUBLE_TAP_MS = 350;

function rankLabel(rank) {
  if (rank === 1) return 'A';
  if (rank === 11) return 'J';
  if (rank === 12) return 'Q';
  if (rank === 13) return 'K';
  return String(rank);
}

function validCard(c) {
  return c && typeof c === 'object' && SUITS.includes(c.suit)
    && Number.isInteger(c.rank) && c.rank >= 1 && c.rank <= 13;
}

function validateState(s) {
  if (!s || typeof s !== 'object') return false;
  if (!Array.isArray(s.stock) || !Array.isArray(s.waste)) return false;
  if (!Array.isArray(s.foundations) || s.foundations.length !== 4) return false;
  if (!Array.isArray(s.tableau) || s.tableau.length !== 7) return false;
  if (!s.stock.every(c => validCard(c) && !c.faceUp)) return false;
  if (!s.waste.every(c => validCard(c) && c.faceUp)) return false;
  if (!s.foundations.every(f => Array.isArray(f) && f.every(c => validCard(c) && c.faceUp))) return false;
  if (!s.tableau.every(col => Array.isArray(col) && col.every(c => validCard(c)))) return false;
  if (totalCards(s) !== 52) return false;
  // foundations must be strictly ascending same-suit runs (light sanity check)
  for (const f of s.foundations) {
    for (let i = 1; i < f.length; i++) {
      if (f[i].suit !== f[0].suit || f[i].rank !== f[i - 1].rank + 1) return false;
    }
  }
  return true;
}

export function initApp() {
  const board = document.getElementById('board');
  const tableauEl = document.getElementById('tableau');
  const foundationsEl = document.getElementById('foundations');
  const stockBtn = document.getElementById('stock');
  const wasteEl = document.getElementById('waste');
  const btnUndo = document.getElementById('btn-undo');
  const btnNew = document.getElementById('btn-new');
  const winOverlay = document.getElementById('win-overlay');
  const btnWinNew = document.getElementById('btn-win-new');

  let state = loadState() ?? createGame();
  let history = []; // stack of previous states (for Undo)
  let selection = null; // { type: 'waste' } | { type: 'tableau', col, index }
  let lastTap = { time: 0, key: null, preSelection: null };

  // ---------- persistence ----------
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return validateState(parsed) ? parsed : null;
    } catch { return null; }
  }
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage blocked — ignore */ }
  }

  // ---------- rendering ----------
  function cardEl(card, { selected = false } = {}) {
    const el = document.createElement('div');
    el.className = `card ${isRed(card) ? 'red' : 'black'}`;
    if (!card.faceUp) {
      el.classList.add('face-down');
    } else {
      el.classList.add('face-up');
      const rank = rankLabel(card.rank);
      const sym = SUIT_SYMBOLS[card.suit];
      el.innerHTML = `<span class="corner tl"><b>${rank}</b><i>${sym}</i></span>`
        + `<span class="center-suit" aria-hidden="true">${sym}</span>`
        + `<span class="corner br" aria-hidden="true"><b>${rank}</b><i>${sym}</i></span>`;
    }
    if (selected) el.classList.add('selected');
    return el;
  }

  function selectionSource() {
    if (!selection) return null;
    if (selection.type === 'waste') return { type: 'waste' };
    return { type: 'tableau', col: selection.col };
  }

  function isTopCardSelection() {
    if (selection?.type !== 'tableau') return false;
    const col = state.tableau[selection.col];
    return selection.index === col.length - 1;
  }

  function legalTargets() {
    // returns a Set of foundation indices and tableau column indices that accept the selection
    const targets = { foundations: new Set(), columns: new Set() };
    if (!selection) return targets;
    const source = selectionSource();
    if (source.type === 'waste') {
      const card = topCard(state.waste);
      if (card && canMoveToFoundation(state, source)) {
        targets.foundations.add(SUITS.indexOf(card.suit));
      }
    } else {
      if (isTopCardSelection() && canMoveToFoundation(state, source)) {
        const card = topCard(state.tableau[selection.col]);
        targets.foundations.add(SUITS.indexOf(card.suit));
      }
      for (let to = 0; to < 7; to++) {
        if (canMoveTableau(state, selection.col, selection.index, to)) targets.columns.add(to);
      }
    }
    return targets;
  }

  function render() {
    // stock button (face-down card back, or a recycle icon when the stock is empty)
    stockBtn.innerHTML = '';
    if (state.stock.length > 0) {
      stockBtn.classList.add('face-down');
      stockBtn.disabled = false;
    } else if (state.waste.length > 0) {
      stockBtn.classList.remove('face-down');
      stockBtn.disabled = false;
      const icon = document.createElement('span');
      icon.className = 'recycle';
      icon.textContent = '↻';
      stockBtn.appendChild(icon);
    } else {
      stockBtn.classList.remove('face-down');
      stockBtn.disabled = true;
    }

    // waste pile (top card only)
    wasteEl.innerHTML = '';
    const wasteTop = topCard(state.waste);
    if (wasteTop) {
      const el = cardEl(wasteTop, { selected: selection?.type === 'waste' });
      wasteEl.appendChild(el);
    }

    // foundations (top card of each foundation, or the suit hint)
    const targets = legalTargets();
    foundationsEl.innerHTML = '';
    for (let fi = 0; fi < 4; fi++) {
      const slot = document.createElement('div');
      slot.className = 'slot foundation-slot';
      slot.dataset.foundation = String(fi);
      if (targets.foundations.has(fi)) slot.classList.add('legal');
      const foundation = state.foundations[fi];
      if (foundation.length > 0) {
        slot.appendChild(cardEl(foundation[foundation.length - 1]));
      } else {
        const suit = document.createElement('span');
        suit.className = 'foundation-suit';
        suit.textContent = SUIT_SYMBOLS[SUITS[fi]];
        slot.appendChild(suit);
      }
      foundationsEl.appendChild(slot);
    }

    // tableau columns
    tableauEl.innerHTML = '';
    for (let col = 0; col < 7; col++) {
      const colEl = document.createElement('div');
      colEl.className = 'col';
      colEl.dataset.col = String(col);
      if (targets.columns.has(col)) colEl.classList.add('legal');
      const cards = state.tableau[col];
      if (cards.length === 0) {
        const slot = document.createElement('div');
        slot.className = 'slot';
        colEl.appendChild(slot);
      } else {
        cards.forEach((card, index) => {
          const selected = selection?.type === 'tableau' && selection.col === col && index >= selection.index;
          const el = cardEl(card, { selected });
          el.dataset.col = String(col);
          el.dataset.index = String(index);
          colEl.appendChild(el);
        });
      }
      tableauEl.appendChild(colEl);
    }

    // buttons + win overlay
    btnUndo.disabled = history.length === 0;
    winOverlay.classList.toggle('hidden', !isWon(state));
  }

  // ---------- actions ----------
  function pushHistory() {
    history.push(cloneState(state));
    if (history.length > HISTORY_LIMIT) history.shift();
  }

  function afterAction() {
    selection = null;
    saveState();
    render();
  }

  function doDrawFromStock() {
    const next = drawFromStock(state);
    if (!next) return;
    pushHistory();
    state = next;
    afterAction();
  }

  function doMoveToFoundation(source) {
    const next = moveToFoundation(state, source);
    if (!next) return false;
    pushHistory();
    state = next;
    afterAction();
    return true;
  }

  function doMoveTableau(fromCol, fromIndex, toCol) {
    const next = moveTableau(state, fromCol, fromIndex, toCol);
    if (!next) return false;
    pushHistory();
    state = next;
    afterAction();
    return true;
  }

  function newGame() {
    state = createGame();
    history = [];
    selection = null;
    saveState();
    render();
  }

  function undo() {
    if (history.length === 0) return;
    state = history.pop();
    selection = null;
    saveState();
    render();
  }

  // ---------- interactions ----------
  function handleCardClick(source, colIndex, cardIndex) {
    const key = source.type === 'waste' ? 'waste' : `tableau:${colIndex}:${cardIndex}`;
    const now = Date.now();
    if (lastTap.key === key && now - lastTap.time < DOUBLE_TAP_MS) {
      // double-tap: restore the pre-double selection, then try the foundation move
      selection = lastTap.preSelection;
      lastTap = { time: 0, key: null, preSelection: null };
      doMoveToFoundation(source); // renders on success
      render(); // safe even after a successful move (idempotent)
      return;
    }
    lastTap = { time: now, key, preSelection: selection ? JSON.parse(JSON.stringify(selection)) : null };
    // single click: toggle / switch selection
    if (source.type === 'waste') {
      selection = selection?.type === 'waste' ? null : { type: 'waste' };
    } else {
      const col = state.tableau[colIndex];
      if (!col[cardIndex]?.faceUp) return; // face-down cards are not selectable
      if (selection?.type === 'tableau' && selection.col === colIndex && selection.index === cardIndex) {
        selection = null; // toggle off
      } else {
        selection = { type: 'tableau', col: colIndex, index: cardIndex };
      }
    }
    render();
  }

  function handleColumnClick(colIndex) {
    if (!selection || selection.type !== 'tableau') return; // waste cannot move to a tableau column
    if (selection.col === colIndex) return; // same column — handled by card click
    doMoveTableau(selection.col, selection.index, colIndex);
  }

  function handleFoundationClick() {
    if (!selection) return;
    const source = selectionSource();
    if (source.type === 'tableau' && !isTopCardSelection()) return; // only top cards move to foundations
    if (!canMoveToFoundation(state, source)) return;
    doMoveToFoundation(source);
  }

  // event delegation on the board
  board.addEventListener('click', (e) => {
    const cardEl = e.target.closest('.card');
    if (cardEl && wasteEl.contains(cardEl)) {
      handleCardClick({ type: 'waste' }, null, null);
      return;
    }
    if (cardEl && cardEl.dataset.col !== undefined) {
      const colIndex = Number(cardEl.dataset.col);
      const cardIndex = Number(cardEl.dataset.index);
      // if a selection exists and this column is a legal target, move there
      if (selection && selection.type === 'tableau' && selection.col !== colIndex) {
        if (canMoveTableau(state, selection.col, selection.index, colIndex)) {
          doMoveTableau(selection.col, selection.index, colIndex);
          return;
        }
      }
      handleCardClick({ type: 'tableau', col: colIndex }, colIndex, cardIndex);
      return;
    }
    const colEl = e.target.closest('.col');
    if (colEl && tableauEl.contains(colEl)) {
      handleColumnClick(Number(colEl.dataset.col));
      return;
    }
    const foundationEl = e.target.closest('.foundation-slot');
    if (foundationEl && foundationsEl.contains(foundationEl)) {
      handleFoundationClick();
      return;
    }
  });

  stockBtn.addEventListener('click', () => { doDrawFromStock(); });
  btnUndo.addEventListener('click', () => { undo(); });
  btnNew.addEventListener('click', () => { newGame(); });
  btnWinNew.addEventListener('click', () => { newGame(); });

  render();
}
