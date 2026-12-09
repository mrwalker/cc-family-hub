/**
 * Dots and boxes, for two to four. Take turns drawing a line between two dots. Close a box
 * and it's yours, and you go again. When every box is taken, the most boxes wins.
 *
 * The rules (setup, turn, check, apply, result) run in the hub Worker, which keeps every
 * match; draw and hit run in the play page (app/public/play/). See games/index.js.
 *
 *   state: { w, h (boxes across and down), n (players), lines: { "h:r:c" | "v:r:c": player },
 *            boxes: [player index or -1], scores: [boxes each], next, moves }
 *     h:r:c is the line along dot row r from dot c to c+1; v:r:c the line down dot column c
 *     from dot row r to r+1.
 *   move:  { line: "h:r:c" | "v:r:c" }
 */

export const id = "dots-and-boxes";
export const name = "Dots and boxes";
export const emoji = "🔲";
export const players = { min: 2, max: 4 };
export const howTo = "Tap between two dots, then Draw. Close a box to take it and go again. Most boxes wins.";
export const verb = "Draw";

const SIZE = { 2: [5, 4], 3: [6, 5], 4: [7, 5] };   // boxes across, down

export function setup(n) {
  const [w, h] = SIZE[n] || SIZE[2];
  return { w, h, n, lines: {}, boxes: Array(w * h).fill(-1), scores: Array(n).fill(0), next: 0, moves: 0 };
}

export function turn(state) {
  return result(state) ? null : state.next;
}

const LINE_RE = /^([hv]):(\d+):(\d+)$/;

export function check(state, move) {
  if (result(state)) return "The game is over";
  const m = LINE_RE.exec(move && move.line || "");
  if (!m) return 'move.line: "h:<row>:<col>" or "v:<row>:<col>"';
  const [, kind, r, c] = [m[1], m[1], +m[2], +m[3]];
  const ok = kind === "h" ? r <= state.h && c < state.w : r < state.h && c <= state.w;
  if (!ok) return "move.line: that line isn't on the board";
  if (move.line in state.lines) return "That line is already drawn";
  return null;
}

export function apply(state, move) {
  const s = { ...state, lines: { ...state.lines }, boxes: state.boxes.slice(), scores: state.scores.slice() };
  s.lines[move.line] = state.next;
  s.moves = state.moves + 1;
  s.last = move.line;
  let closed = 0;
  for (const b of boxesBeside(s, move.line)) {
    if (s.boxes[b] < 0 && sides(s, b).every(l => l in s.lines)) { s.boxes[b] = state.next; s.scores[state.next]++; closed++; }
  }
  if (!closed) s.next = (state.next + 1) % state.n;
  return s;
}

export function result(state) {
  if (state.boxes.some(b => b < 0)) return null;
  const best = Math.max(...state.scores);
  const winners = state.scores.map((s, i) => (s === best ? i : -1)).filter(i => i >= 0);
  return winners.length === state.n ? { draw: true } : { winners };
}

export function summary(state, names) {
  return state.scores.map((s, i) => `${names[i]} ${s}`).join(" · ");
}

function sides(s, b) {
  const r = Math.floor(b / s.w), c = b % s.w;
  return [`h:${r}:${c}`, `h:${r + 1}:${c}`, `v:${r}:${c}`, `v:${r}:${c + 1}`];
}

function boxesBeside(s, line) {
  const [kind, r, c] = line.split(":").map((x, i) => (i ? +x : x));
  const out = [];
  if (kind === "h") { if (r > 0) out.push((r - 1) * s.w + c); if (r < s.h) out.push(r * s.w + c); }
  else { if (c > 0) out.push(r * s.w + c - 1); if (c < s.w) out.push(r * s.w + c); }
  return out;
}

// ─── Drawing (the play page) ─────────────────────────────────────────────────

function geometry(state, w, h) {
  const gap = Math.min(w / (state.w + 0.8), h / (state.h + 0.8));
  return { gap, x: (w - gap * state.w) / 2, y: (h - gap * state.h) / 2 };
}

/** Draws the board. colors: each player's color. hint: { line } to show before it's drawn. */
export function draw(canvas, state, colors, hint) {
  const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  g.clearRect(0, 0, w, h);
  const { gap, x, y } = geometry(state, w, h);
  g.lineCap = "round";
  for (let b = 0; b < state.boxes.length; b++) {
    if (state.boxes[b] < 0) continue;
    const r = Math.floor(b / state.w), c = b % state.w;
    g.globalAlpha = 0.55; g.fillStyle = colors[state.boxes[b]];
    g.fillRect(x + c * gap + gap * 0.08, y + r * gap + gap * 0.08, gap * 0.84, gap * 0.84);
    g.globalAlpha = 1;
  }
  const stroke = (line, color, width, alpha) => {
    const [kind, r, c] = line.split(":").map((v, i) => (i ? +v : v));
    g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = width;
    g.beginPath();
    g.moveTo(x + c * gap, y + r * gap);
    g.lineTo(x + (c + (kind === "h" ? 1 : 0)) * gap, y + (r + (kind === "v" ? 1 : 0)) * gap);
    g.stroke(); g.globalAlpha = 1;
  };
  for (const line in state.lines) stroke(line, colors[state.lines[line]], gap * (line === state.last ? 0.13 : 0.09), 1);
  if (hint && hint.line && !(hint.line in state.lines)) stroke(hint.line, colors[state.next], gap * 0.11, 0.5);
  g.fillStyle = "#f2f2f5";
  for (let r = 0; r <= state.h; r++) for (let c = 0; c <= state.w; c++) {
    g.beginPath(); g.arc(x + c * gap, y + r * gap, gap * 0.08, 0, Math.PI * 2); g.fill();
  }
}

/** The nearest line to a tap at (px, py), or null when the tap is off the board. */
export function hit(state, px, py, w, h) {
  const { gap, x, y } = geometry(state, w, h);
  const fx = (px - x) / gap, fy = (py - y) / gap;
  if (fx < -0.35 || fy < -0.35 || fx > state.w + 0.35 || fy > state.h + 0.35) return null;
  const c = Math.floor(fx), r = Math.floor(fy);
  const dx = fx - Math.round(fx), dy = fy - Math.round(fy);
  // Nearer a horizontal row of dots than a vertical column: a horizontal line.
  if (Math.abs(dy) < Math.abs(dx)) {
    const row = Math.round(fy), col = Math.max(0, Math.min(state.w - 1, c));
    return { line: `h:${Math.max(0, Math.min(state.h, row))}:${col}` };
  }
  const col = Math.round(fx), row = Math.max(0, Math.min(state.h - 1, r));
  return { line: `v:${row}:${Math.max(0, Math.min(state.w, col))}` };
}
