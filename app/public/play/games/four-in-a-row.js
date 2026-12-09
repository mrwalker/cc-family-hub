/**
 * Four in a row, for two. Drop a disc into a column; four of yours in a line, across,
 * down or diagonally, wins. A full board with no line is a draw.
 *
 * The rules (setup, turn, check, apply, result) run in the hub Worker, which keeps every
 * match; draw and hit run in the play page (app/public/play/). See games/index.js.
 *
 *   state: { cols, rows, cells: [player index or -1, row 0 at the top], next, moves, line }
 *   move:  { col }
 */

export const id = "four-in-a-row";
export const name = "Four in a row";
export const emoji = "🔴";
export const players = { min: 2, max: 2 };
export const howTo = "Tap a column to drop a disc, then Drop. Four in a line wins: across, down or diagonally.";
export const verb = "Drop";

const COLS = 7, ROWS = 6;

export function setup() {
  return { cols: COLS, rows: ROWS, cells: Array(COLS * ROWS).fill(-1), next: 0, moves: 0, line: null };
}

/** Whose turn it is (a player index), or null when the game is over. */
export function turn(state) {
  return result(state) ? null : state.next;
}

/** Why `move` can't be made now, or null when it can. */
export function check(state, move) {
  if (result(state)) return "The game is over";
  const col = move && move.col;
  if (!Number.isInteger(col) || col < 0 || col >= state.cols) return `move.col: a column from 0 to ${state.cols - 1}`;
  if (landing(state, col) < 0) return "That column is full";
  return null;
}

export function apply(state, move) {
  const s = { ...state, cells: state.cells.slice() };
  const row = landing(s, move.col);
  s.cells[row * s.cols + move.col] = s.next;
  s.moves = state.moves + 1;
  s.line = lineThrough(s, row, move.col);
  s.next = (state.next + 1) % 2;
  s.last = { row, col: move.col };
  return s;
}

/** null while it's on; { winners: [index] } or { draw: true } once it's over. */
export function result(state) {
  if (state.line) return { winners: [state.cells[state.line[0]]] };
  if (state.moves >= state.cols * state.rows) return { draw: true };
  return null;
}

/** A line for each player's screen card, under the headline. */
export function summary(state, names) {
  return `Move ${state.moves + (result(state) ? 0 : 1)}`;
}

/** The row a disc dropped in `col` lands in, or -1 when the column is full. */
function landing(s, col) {
  for (let r = s.rows - 1; r >= 0; r--) if (s.cells[r * s.cols + col] < 0) return r;
  return -1;
}

/** The four (or more) cells in a line through (row, col), or null. */
function lineThrough(s, row, col) {
  const who = s.cells[row * s.cols + col];
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const run = [row * s.cols + col];
    for (const sign of [1, -1]) {
      let r = row + dr * sign, c = col + dc * sign;
      while (r >= 0 && r < s.rows && c >= 0 && c < s.cols && s.cells[r * s.cols + c] === who) {
        run.push(r * s.cols + c);
        r += dr * sign; c += dc * sign;
      }
    }
    if (run.length >= 4) return run.sort((a, b) => a - b);
  }
  return null;
}

// ─── Drawing (the play page) ─────────────────────────────────────────────────

function geometry(state, w, h) {
  const cell = Math.min(w / (state.cols + 0.6), h / (state.rows + 1.4));
  const bw = cell * state.cols, bh = cell * state.rows;
  return { cell, x: (w - bw) / 2, y: (h - bh) / 2 + cell * 0.45, bw, bh };
}

/**
 * Draws the board on a canvas. colors: each player's color. hint: { col } to show where a
 * disc would go before it's dropped.
 */
export function draw(canvas, state, colors, hint) {
  const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  g.clearRect(0, 0, w, h);
  const { cell, x, y, bw, bh } = geometry(state, w, h);
  const r = cell * 0.38;
  g.fillStyle = "#1d3b8f";
  roundRect(g, x - cell * 0.15, y - cell * 0.15, bw + cell * 0.3, bh + cell * 0.3, cell * 0.3);
  g.fill();
  const won = state.line ? new Set(state.line) : null;
  for (let row = 0; row < state.rows; row++) for (let col = 0; col < state.cols; col++) {
    const who = state.cells[row * state.cols + col];
    const cx = x + col * cell + cell / 2, cy = y + row * cell + cell / 2;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = who < 0 ? "#0b1020" : colors[who];
    g.fill();
    if (won && won.has(row * state.cols + col)) { g.lineWidth = cell * 0.08; g.strokeStyle = "#fff"; g.stroke(); }
    else if (state.last && state.last.row === row && state.last.col === col) { g.lineWidth = cell * 0.05; g.strokeStyle = "rgba(255,255,255,.65)"; g.stroke(); }
  }
  if (hint && !result(state) && landing(state, hint.col) >= 0) {
    const row = landing(state, hint.col);
    const cx = x + hint.col * cell + cell / 2;
    g.globalAlpha = 0.45;
    g.beginPath(); g.arc(cx, y + row * cell + cell / 2, r, 0, Math.PI * 2); g.fillStyle = colors[state.next]; g.fill();
    g.globalAlpha = 1;
    g.beginPath(); g.arc(cx, y - cell * 0.6, r * 0.8, 0, Math.PI * 2); g.fillStyle = colors[state.next]; g.fill();
  }
}

/** The move a tap at (px, py) on the canvas means, or null. */
export function hit(state, px, py, w, h) {
  const { cell, x, bw } = geometry(state, w, h);
  if (px < x || px > x + bw) return null;
  return { col: Math.min(state.cols - 1, Math.floor((px - x) / cell)) };
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}
