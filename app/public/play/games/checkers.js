/**
 * Checkers (English draughts), for two, on the dark squares of an 8 × 8 board. The first
 * player is Black and moves up the board. Pieces move one square diagonally forward;
 * kings, crowned on the far row, move both ways. A jump over an opposing piece takes it,
 * and jumping is a must: when you can jump you have to, and keep jumping while you can
 * (a piece that is crowned stops there). Taking every piece, or leaving the other side
 * no move, wins. Forty moves each with no jump and no piece moving forward is a draw.
 *
 * The rules (setup, turn, check, apply, result) run in the hub Worker, which keeps every
 * match; draw and hit run in the play page (app/public/play/). See games/index.js.
 *
 *   state: { cells: [64 × -1 empty | 0 Black | 1 Red | 2 Black king | 3 Red king, row 0 at
 *            the top], next, moves, quiet, last: [path], end: null | { winners } | { draw } }
 *   move:  { path: [square, square, …] }  squares are 0 to 63, a jump's every landing listed
 */

export const id = "checkers";
export const name = "Checkers";
export const emoji = "🏁";
export const players = { min: 2, max: 2 };
export const howTo = "Tap a piece, then where it goes (each landing of a jump in turn), then Move. When you can jump, you have to.";
export const verb = "Move";
export const aspect = 1;   // a square board: the page's canvas is as tall as it is wide
export const sides = [{ name: "Black", color: "#1c1c1f" }, { name: "Red", color: "#d33b30" }];

const QUIET_DRAW = 80;   // half-moves: forty each

export function setup() {
  const cells = Array(64).fill(-1);
  for (let i = 0; i < 64; i++) {
    const r = Math.floor(i / 8);
    if (!dark(i)) continue;
    if (r < 3) cells[i] = 1;
    else if (r > 4) cells[i] = 0;
  }
  return { cells, next: 0, moves: 0, quiet: 0, last: null, end: null };
}

export function turn(state) {
  return state.end ? null : state.next;
}

export function check(state, move) {
  if (state.end) return "The game is over";
  const path = move && move.path;
  if (!Array.isArray(path) || path.length < 2 || !path.every(i => Number.isInteger(i) && i >= 0 && i < 64)) {
    return "move.path: two or more squares from 0 to 63";
  }
  const legal = legalPaths(state);
  if (legal.some(p => same(p, path))) return null;
  const piece = state.cells[path[0]];
  if (piece < 0 || piece % 2 !== state.next) return "Move one of your own pieces";
  if (legal[0] && isJump(legal[0]) && !isJump(path)) return "You have to jump";
  if (legal.some(p => p.length > path.length && same(p.slice(0, path.length), path))) return "Keep jumping: that piece can jump again";
  return "That piece can't move there";
}

export function apply(state, move) {
  const s = { ...state, cells: state.cells.slice() };
  const path = move.path, from = path[0], to = path[path.length - 1];
  let piece = s.cells[from];
  s.cells[from] = -1;
  const jumped = isJump(path);
  if (jumped) for (let k = 1; k < path.length; k++) s.cells[(path[k - 1] + path[k]) / 2] = -1;
  const row = Math.floor(to / 8);
  const forward = piece < 2;
  if (piece === 0 && row === 0) piece = 2;
  if (piece === 1 && row === 7) piece = 3;
  s.cells[to] = piece;
  s.moves = state.moves + 1;
  s.quiet = jumped || forward ? 0 : state.quiet + 1;
  s.last = path.slice();
  s.next = 1 - state.next;
  s.end = null;
  if (!legalPaths(s).length) s.end = { winners: [state.next] };
  else if (s.quiet >= QUIET_DRAW) s.end = { draw: true };
  return s;
}

export function result(state) {
  if (!state.end) return null;
  return state.end.draw ? { draw: true } : { winners: state.end.winners };
}

export function summary(state, names) {
  const left = p => state.cells.filter(v => v >= 0 && v % 2 === p).length;
  return `${names[0]} ${left(0)} · ${names[1]} ${left(1)} left`;
}

// ─── Rules ───────────────────────────────────────────────────────────────────

const dark = i => (Math.floor(i / 8) + i) % 2 === 1;
const same = (a, b) => a.length === b.length && a.every((v, k) => v === b[k]);
const isJump = path => Math.abs(path[1] - path[0]) > 9;

function directions(piece) {
  if (piece >= 2) return [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  return piece === 0 ? [[-1, -1], [-1, 1]] : [[1, -1], [1, 1]];
}
const at = (r, c) => (r >= 0 && r < 8 && c >= 0 && c < 8 ? r * 8 + c : -1);

/** Every legal move for the side to move, as paths. Jumps only, when there is one. */
export function legalPaths(state) {
  const jumps = [], steps = [];
  for (let i = 0; i < 64; i++) {
    const v = state.cells[i];
    if (v < 0 || v % 2 !== state.next) continue;
    jumpsFrom(state.cells, i, v, [i], {}, jumps);
    if (jumps.length) continue;
    const r = Math.floor(i / 8), c = i % 8;
    for (const [dr, dc] of directions(v)) {
      const t = at(r + dr, c + dc);
      if (t >= 0 && state.cells[t] < 0) steps.push([i, t]);
    }
  }
  return jumps.length ? jumps : steps;
}

/** Collects every complete jump sequence for `piece`, now at the end of `path`. */
function jumpsFrom(cells, start, piece, path, taken, out) {
  const here = path[path.length - 1], r = Math.floor(here / 8), c = here % 8;
  let more = false;
  for (const [dr, dc] of directions(piece)) {
    const over = at(r + dr, c + dc), land = at(r + 2 * dr, c + 2 * dc);
    if (land < 0 || taken[over]) continue;
    const v = cells[over];
    if (v < 0 || v % 2 === piece % 2) continue;
    if (cells[land] >= 0 && land !== start) continue;
    more = true;
    const next = path.concat([land]);
    const row = Math.floor(land / 8);
    const crowned = (piece === 0 && row === 0) || (piece === 1 && row === 7);
    if (crowned) out.push(next);
    else jumpsFrom(cells, start, piece, next, { ...taken, [over]: true }, out);
  }
  if (!more && path.length > 1) out.push(path);
}

// ─── Drawing (the play page) ─────────────────────────────────────────────────

const LOOK = { 0: ["#26262b", "#55555e"], 1: ["#d33b30", "#f08a80"] };

function geometry(w, h) {
  const cell = Math.floor(Math.min(w, h) * 0.94 / 8);
  return { cell, x: Math.round((w - cell * 8) / 2), y: Math.round((h - cell * 8) / 2) };
}

/** Draws the board, Black at the bottom. hint: { path, partial? } as it's being built. */
export function draw(canvas, state, colors, hint) {
  const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  g.clearRect(0, 0, w, h);
  const { cell, x, y } = geometry(w, h);
  const center = i => [x + (i % 8 + 0.5) * cell, y + (Math.floor(i / 8) + 0.5) * cell];
  const box = (i, color) => { g.fillStyle = color; g.fillRect(x + (i % 8) * cell, y + Math.floor(i / 8) * cell, cell, cell); };
  for (let i = 0; i < 64; i++) box(i, dark(i) ? "#6f9a6a" : "#ead9b8");
  if (state.last) for (const i of state.last) box(i, "rgba(255, 214, 64, .4)");
  const path = hint && hint.path ? hint.path : null;
  const cells = state.cells.slice();
  if (path && path.length > 1) {
    const v = cells[path[0]];
    cells[path[0]] = -1;
    for (let k = 1; k < path.length; k++) if (Math.abs(path[k] - path[k - 1]) > 9) cells[(path[k] + path[k - 1]) / 2] = -1;
    cells[path[path.length - 1]] = v;
  }
  if (path) for (const i of path) box(i, "rgba(56, 189, 248, .5)");
  for (let i = 0; i < 64; i++) {
    const v = cells[i];
    if (v < 0) continue;
    const [cx, cy] = center(i), [fill, rim] = LOOK[v % 2];
    g.beginPath(); g.arc(cx, cy + cell * 0.04, cell * 0.38, 0, Math.PI * 2); g.fillStyle = "rgba(0,0,0,.35)"; g.fill();
    g.beginPath(); g.arc(cx, cy, cell * 0.38, 0, Math.PI * 2); g.fillStyle = fill; g.fill();
    g.lineWidth = cell * 0.05; g.strokeStyle = rim;
    g.beginPath(); g.arc(cx, cy, cell * 0.27, 0, Math.PI * 2); g.stroke();
    if (v >= 2) {
      g.fillStyle = "#facc15";
      g.font = `${Math.round(cell * 0.36)}px -apple-system, Roboto, sans-serif`;
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText("♔︎", cx, cy + cell * 0.02);
    }
  }
  if (hint && hint.partial && path) {
    g.fillStyle = "rgba(255, 255, 255, .45)";
    for (const p of legalPaths(state)) {
      if (p.length <= path.length || !same(p.slice(0, path.length), path)) continue;
      const [cx, cy] = center(p[path.length]);
      g.beginPath(); g.arc(cx, cy, cell * 0.14, 0, Math.PI * 2); g.fill();
    }
  }
}

/** A tap: picks up a piece, then adds each square it lands on until the move is whole. */
export function hit(state, px, py, w, h, hint) {
  const { cell, x, y } = geometry(w, h);
  const c = Math.floor((px - x) / cell), r = Math.floor((py - y) / cell);
  if (c < 0 || c > 7 || r < 0 || r > 7 || state.end) return null;
  const sq = r * 8 + c, legal = legalPaths(state);
  if (hint && hint.partial && hint.path) {
    const path = hint.path.concat([sq]);
    if (legal.some(p => same(p, path))) return { path };
    if (legal.some(p => p.length > path.length && same(p.slice(0, path.length), path))) return { path, partial: true };
  }
  if (legal.some(p => p[0] === sq)) return { path: [sq], partial: true };
  return null;
}
