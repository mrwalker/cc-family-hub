/**
 * Go, for two, on a 9 × 9 board. The first player is Black. Place a stone on an empty
 * point; a group with no empty point beside it is captured. A move can't capture your own
 * group, and can't take back a single stone straight away (ko). Pass when there's nothing
 * left worth playing; two passes in a row end the game. Before passing, capture the stones
 * that can't live: the board is scored as it stands. Each side scores its stones plus the
 * empty points only it surrounds; White adds 6.5 for going second.
 *
 * The rules (setup, turn, check, apply, result) run in the hub Worker, which keeps every
 * match; draw and hit run in the play page (app/public/play/). See games/index.js.
 *
 *   state: { size, board: [size² × -1 | 0 Black | 1 White, row 0 at the top], next, moves,
 *            passes, ko: point or -1, captured: [by Black, by White], last: point | "pass" | null,
 *            scores: [Black, White] once it's over, end: null | { winners } }
 *   move:  { at: point (row × size + col) }  or  { pass: true }  or  { resign: true }
 */

export const id = "go";
export const name = "Go";
export const emoji = "⚫";
export const players = { min: 2, max: 2 };
export const howTo = "Tap a point, then Play. The first player is Black. Capture stones that can't live, then both pass to score.";
export const verb = "Play";
export const aspect = 1;   // a square board: the page's canvas is as tall as it is wide
export const sides = [{ name: "Black", color: "#1c1c1f" }, { name: "White", color: "#f4f1ea" }];

const SIZE = 9;
export const KOMI = 6.5;

export function setup() {
  return { size: SIZE, board: Array(SIZE * SIZE).fill(-1), next: 0, moves: 0, passes: 0, ko: -1, captured: [0, 0], last: null, end: null };
}

export function turn(state) {
  return state.end ? null : state.next;
}

export function check(state, move) {
  if (state.end) return "The game is over";
  if (move && (move.pass === true || move.resign === true)) return null;
  const p = move && move.at;
  const n = state.size * state.size;
  if (!Number.isInteger(p) || p < 0 || p >= n) return `move.at: a point from 0 to ${n - 1}, or { "pass": true }`;
  if (state.board[p] >= 0) return "There's a stone there";
  if (p === state.ko) return "Ko: you can't take that stone back yet. Play somewhere else first";
  const after = place(state, p);
  if (!after) return "That stone would have no room to breathe";
  return null;
}

export function apply(state, move) {
  if (move.resign) return { ...state, end: { winners: [1 - state.next], resigned: state.next } };
  if (move.pass) {
    const s = { ...state, next: 1 - state.next, moves: state.moves + 1, passes: state.passes + 1, ko: -1, last: "pass" };
    if (s.passes >= 2) {
      s.scores = score(s);
      s.end = { winners: [s.scores[0] > s.scores[1] ? 0 : 1] };
    }
    return s;
  }
  const { board, taken, ko } = place(state, move.at);
  const captured = state.captured.slice();
  captured[state.next] += taken;
  return { ...state, board, captured, ko, next: 1 - state.next, moves: state.moves + 1, passes: 0, last: move.at, end: null };
}

export function result(state) {
  return state.end ? { winners: state.end.winners } : null;
}

export function summary(state, names) {
  if (state.end && state.scores) return `${names[0]} ${state.scores[0]} · ${names[1]} ${state.scores[1]}`;
  if (state.end) return `${names[state.end.resigned]} resigned`;
  if (state.passes === 1) return `Move ${state.moves + 1} · ${names[1 - state.next]} passed`;
  return `Move ${state.moves + 1} · captured ${state.captured[0]}–${state.captured[1]}`;
}

export function actions(state) {
  return state.end ? [] : [{ label: "Pass", move: { pass: true } }, { label: "Resign", move: { resign: true } }];
}

// ─── Rules ───────────────────────────────────────────────────────────────────

function neighbors(size, p) {
  const r = Math.floor(p / size), c = p % size, out = [];
  if (r > 0) out.push(p - size);
  if (r < size - 1) out.push(p + size);
  if (c > 0) out.push(p - 1);
  if (c < size - 1) out.push(p + 1);
  return out;
}

/** The group at p and how many liberties it has. */
function group(board, size, p) {
  const color = board[p], stones = [p], seen = { [p]: true }, libs = {};
  for (let k = 0; k < stones.length; k++) {
    for (const q of neighbors(size, stones[k])) {
      if (board[q] < 0) libs[q] = true;
      else if (board[q] === color && !seen[q]) { seen[q] = true; stones.push(q); }
    }
  }
  return { stones, liberties: Object.keys(libs).length };
}

/** The board after the side to move plays at p, or null when the stone would be captured. */
function place(state, p) {
  const size = state.size, board = state.board.slice(), me = state.next;
  board[p] = me;
  let taken = 0, last = -1;
  for (const q of neighbors(size, p)) {
    if (board[q] !== 1 - me) continue;
    const gr = group(board, size, q);
    if (gr.liberties) continue;
    for (const s of gr.stones) { board[s] = -1; taken++; last = s; }
  }
  const mine = group(board, size, p);
  if (!mine.liberties) return null;
  const ko = taken === 1 && mine.stones.length === 1 && mine.liberties === 1 ? last : -1;
  return { board, taken, ko };
}

/** Area scoring: stones on the board plus empty regions that touch only one color. */
export function score(state) {
  const size = state.size, b = state.board, out = [0, KOMI], seen = {};
  for (let p = 0; p < b.length; p++) {
    if (b[p] >= 0) { out[b[p]]++; continue; }
    if (seen[p]) continue;
    const region = [p], touches = {};
    seen[p] = true;
    for (let k = 0; k < region.length; k++) {
      for (const q of neighbors(size, region[k])) {
        if (b[q] >= 0) touches[b[q]] = true;
        else if (!seen[q]) { seen[q] = true; region.push(q); }
      }
    }
    const owners = Object.keys(touches);
    if (owners.length === 1) out[Number(owners[0])] += region.length;
  }
  return out;
}

// ─── Drawing (the play page) ─────────────────────────────────────────────────

function geometry(state, w, h) {
  const gap = Math.floor(Math.min(w, h) * 0.94 / state.size);
  const span = gap * (state.size - 1);
  return { gap, x: Math.round((w - span) / 2), y: Math.round((h - span) / 2) };
}

/** Draws the board. hint: { at } to show a stone before it's played. */
export function draw(canvas, state, colors, hint) {
  const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height, n = state.size;
  g.clearRect(0, 0, w, h);
  const { gap, x, y } = geometry(state, w, h);
  const span = gap * (n - 1), pad = gap * 0.6;
  g.fillStyle = "#dcb468";
  g.fillRect(x - pad, y - pad, span + pad * 2, span + pad * 2);
  g.strokeStyle = "#3b2a14"; g.lineWidth = Math.max(1, gap * 0.03);
  g.beginPath();
  for (let k = 0; k < n; k++) {
    g.moveTo(x, y + k * gap); g.lineTo(x + span, y + k * gap);
    g.moveTo(x + k * gap, y); g.lineTo(x + k * gap, y + span);
  }
  g.stroke();
  g.fillStyle = "#3b2a14";
  for (const [r, c] of [[2, 2], [2, 6], [6, 2], [6, 6], [4, 4]]) { g.beginPath(); g.arc(x + c * gap, y + r * gap, gap * 0.09, 0, Math.PI * 2); g.fill(); }
  const pt = p => [x + (p % n) * gap, y + Math.floor(p / n) * gap];
  const stone = (p, who, alpha) => {
    const [cx, cy] = pt(p);
    g.globalAlpha = alpha;
    g.beginPath(); g.arc(cx, cy, gap * 0.47, 0, Math.PI * 2);
    g.fillStyle = who === 0 ? "#18181b" : "#f6f4ee"; g.fill();
    g.lineWidth = Math.max(1, gap * 0.03); g.strokeStyle = who === 0 ? "#000" : "#8a8578"; g.stroke();
    g.globalAlpha = 1;
  };
  for (let p = 0; p < state.board.length; p++) if (state.board[p] >= 0) stone(p, state.board[p], 1);
  if (typeof state.last === "number" && state.board[state.last] >= 0) {
    const [cx, cy] = pt(state.last);
    g.beginPath(); g.arc(cx, cy, gap * 0.18, 0, Math.PI * 2);
    g.lineWidth = gap * 0.06; g.strokeStyle = state.board[state.last] === 0 ? "#f6f4ee" : "#18181b"; g.stroke();
  }
  if (state.end && state.scores) territory(g, state, pt, gap);
  if (hint && Number.isInteger(hint.at) && state.board[hint.at] < 0) stone(hint.at, state.next, 0.55);
}

function territory(g, state, pt, gap) {
  const size = state.size, b = state.board, seen = {};
  for (let p = 0; p < b.length; p++) {
    if (b[p] >= 0 || seen[p]) continue;
    const region = [p], touches = {};
    seen[p] = true;
    for (let k = 0; k < region.length; k++) {
      for (const q of neighbors(size, region[k])) {
        if (b[q] >= 0) touches[b[q]] = true;
        else if (!seen[q]) { seen[q] = true; region.push(q); }
      }
    }
    const owners = Object.keys(touches);
    if (owners.length !== 1) continue;
    g.fillStyle = owners[0] === "0" ? "#18181b" : "#f6f4ee";
    for (const q of region) { const [cx, cy] = pt(q); g.fillRect(cx - gap * 0.14, cy - gap * 0.14, gap * 0.28, gap * 0.28); }
  }
}

/** The nearest point to a tap, or null off the board or on a stone. */
export function hit(state, px, py, w, h) {
  const { gap, x, y } = geometry(state, w, h);
  const c = Math.round((px - x) / gap), r = Math.round((py - y) / gap);
  if (c < 0 || r < 0 || c >= state.size || r >= state.size || state.end) return null;
  return { at: r * state.size + c };
}
