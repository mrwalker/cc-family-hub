/**
 * Reversi, for two, on an 8 × 8 board that starts with four discs in the middle. The first
 * player is Black. Place a disc so that it closes a straight line of the other color, across,
 * down or diagonally, between it and one of yours: every disc in those lines flips. A player
 * with no such move passes, by itself; when neither can move the game is over and the most
 * discs wins.
 *
 * The rules (setup, turn, check, apply, result) run in the hub Worker, which keeps every
 * match; draw and hit run in the play page (app/public/play/). See games/index.js.
 *
 *   state: { cells: [64 × -1 | 0 Black | 1 White, row 0 at the top], next, moves,
 *            scores: [Black, White], last: square or null, passed: player who had no move
 *            or null, over }
 *   move:  { at: square (row × 8 + col) }
 */

export const id = "reversi";
export const name = "Reversi";
export const emoji = "⚪";
export const players = { min: 2, max: 2 };
export const howTo = "Tap a square that traps a line of the other color, then Play. The dots show where you can go. Most discs wins.";
export const verb = "Play";
export const aspect = 1;   // a square board: the page's canvas is as tall as it is wide
export const sides = [{ name: "Black", color: "#1c1c1f" }, { name: "White", color: "#f4f1ea" }];

export function setup() {
  const cells = Array(64).fill(-1);
  cells[27] = 1; cells[28] = 0; cells[35] = 0; cells[36] = 1;
  return { cells, next: 0, moves: 0, scores: [2, 2], last: null, passed: null, over: false };
}

export function turn(state) {
  return state.over ? null : state.next;
}

export function check(state, move) {
  if (state.over) return "The game is over";
  const p = move && move.at;
  if (!Number.isInteger(p) || p < 0 || p > 63) return "move.at: a square from 0 to 63";
  if (state.cells[p] >= 0) return "There's a disc there";
  if (!flips(state.cells, p, state.next).length) return "That doesn't trap any discs";
  return null;
}

export function apply(state, move) {
  const cells = state.cells.slice(), me = state.next;
  cells[move.at] = me;
  for (const q of flips(state.cells, move.at, me)) cells[q] = me;
  const scores = [0, 1].map(p => cells.filter(v => v === p).length);
  const s = { ...state, cells, scores, moves: state.moves + 1, last: move.at, passed: null };
  if (canMove(cells, 1 - me)) s.next = 1 - me;
  else if (canMove(cells, me)) { s.next = me; s.passed = 1 - me; }
  else s.over = true;
  return s;
}

export function result(state) {
  if (!state.over) return null;
  const [b, w] = state.scores;
  return b === w ? { draw: true } : { winners: [b > w ? 0 : 1] };
}

export function summary(state, names) {
  const score = `${names[0]} ${state.scores[0]} · ${names[1]} ${state.scores[1]}`;
  return state.passed !== null && !state.over ? `${names[state.passed]} had no move · ${score}` : score;
}

// ─── Rules ───────────────────────────────────────────────────────────────────

const DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

/** The discs a disc of `me` at p would flip. */
function flips(cells, p, me) {
  if (cells[p] >= 0) return [];
  const out = [], r0 = Math.floor(p / 8), c0 = p % 8;
  for (const [dr, dc] of DIRS) {
    const line = [];
    let r = r0 + dr, c = c0 + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8 && cells[r * 8 + c] === 1 - me) { line.push(r * 8 + c); r += dr; c += dc; }
    if (line.length && r >= 0 && r < 8 && c >= 0 && c < 8 && cells[r * 8 + c] === me) out.push(...line);
  }
  return out;
}

function canMove(cells, me) {
  for (let p = 0; p < 64; p++) if (cells[p] < 0 && flips(cells, p, me).length) return true;
  return false;
}

// ─── Drawing (the play page) ─────────────────────────────────────────────────

function geometry(w, h) {
  const cell = Math.floor(Math.min(w, h) * 0.94 / 8);
  return { cell, x: Math.round((w - cell * 8) / 2), y: Math.round((h - cell * 8) / 2) };
}

/** Draws the board, with dots where the mover can go. hint: { at } before it's played. */
export function draw(canvas, state, colors, hint) {
  const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  g.clearRect(0, 0, w, h);
  const { cell, x, y } = geometry(w, h);
  g.fillStyle = "#1f7a4a";
  g.fillRect(x, y, cell * 8, cell * 8);
  g.strokeStyle = "#0f4a2b"; g.lineWidth = Math.max(1, cell * 0.03);
  g.beginPath();
  for (let k = 0; k <= 8; k++) {
    g.moveTo(x, y + k * cell); g.lineTo(x + 8 * cell, y + k * cell);
    g.moveTo(x + k * cell, y); g.lineTo(x + k * cell, y + 8 * cell);
  }
  g.stroke();
  const center = p => [x + (p % 8 + 0.5) * cell, y + (Math.floor(p / 8) + 0.5) * cell];
  const disc = (p, who, alpha) => {
    const [cx, cy] = center(p);
    g.globalAlpha = alpha;
    g.beginPath(); g.arc(cx, cy, cell * 0.4, 0, Math.PI * 2);
    g.fillStyle = who === 0 ? "#18181b" : "#f6f4ee"; g.fill();
    g.globalAlpha = 1;
  };
  let cells = state.cells;
  const ready = hint && Number.isInteger(hint.at) && !check(state, hint);
  if (ready) {
    cells = cells.slice();
    for (const q of flips(state.cells, hint.at, state.next)) cells[q] = state.next;
  }
  for (let p = 0; p < 64; p++) if (cells[p] >= 0) disc(p, cells[p], 1);
  if (ready) disc(hint.at, state.next, 0.6);
  if (state.last !== null && state.cells[state.last] >= 0) {
    const [cx, cy] = center(state.last);
    g.beginPath(); g.arc(cx, cy, cell * 0.1, 0, Math.PI * 2); g.fillStyle = "#e11d48"; g.fill();
  }
  if (!state.over && !ready) {
    g.fillStyle = "rgba(0, 0, 0, .28)";
    for (let p = 0; p < 64; p++) {
      if (state.cells[p] >= 0 || !flips(state.cells, p, state.next).length) continue;
      const [cx, cy] = center(p);
      g.beginPath(); g.arc(cx, cy, cell * 0.12, 0, Math.PI * 2); g.fill();
    }
  }
}

export function hit(state, px, py, w, h) {
  const { cell, x, y } = geometry(w, h);
  const c = Math.floor((px - x) / cell), r = Math.floor((py - y) / cell);
  if (c < 0 || c > 7 || r < 0 || r > 7 || state.over) return null;
  return { at: r * 8 + c };
}
