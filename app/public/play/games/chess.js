/**
 * Chess, for two. The first player is White. The full rules: castling, en passant, and
 * promotion (to a queen unless the move says otherwise). Checkmate wins; stalemate, fifty
 * moves without a capture or a pawn move, the same position three times, or too little
 * left to mate is a draw. A player can also resign.
 *
 * The rules (setup, turn, check, apply, result) run in the hub Worker, which keeps every
 * match; draw and hit run in the play page (app/public/play/). See games/index.js.
 *
 *   state: { board: [64 × "" | "wK" … "bP", a8 first, h1 last], next (0 White, 1 Black),
 *            castling: "KQkq" or what's left, ep: en passant target square or null,
 *            quiet: half-moves since a capture or pawn move, plies, seen: { position: times },
 *            last: { from, to }, inCheck, end: null | { winners: [i], why } | { draw: true, why } }
 *   move:  { from: "e2", to: "e4", promote?: "Q" | "R" | "B" | "N" }  or  { resign: true }
 */

export const id = "chess";
export const name = "Chess";
export const emoji = "♟️";
export const players = { min: 2, max: 2 };
export const howTo = "Tap a piece, then the square it goes to, then Move. The first player is White.";
export const verb = "Move";
export const aspect = 1;   // a square board: the page's canvas is as tall as it is wide
export const sides = [{ name: "White", color: "#f4f1ea" }, { name: "Black", color: "#1c1c1f" }];

const FILES = "abcdefgh";
const BACK = "RNBQKBNR";

export const squareName = i => FILES[i % 8] + (8 - Math.floor(i / 8));
export function squareIndex(s) {
  return typeof s === "string" && /^[a-h][1-8]$/.test(s) ? (8 - Number(s[1])) * 8 + FILES.indexOf(s[0]) : -1;
}

export function setup() {
  const board = Array(64).fill("");
  for (let c = 0; c < 8; c++) {
    board[c] = "b" + BACK[c]; board[8 + c] = "bP";
    board[48 + c] = "wP"; board[56 + c] = "w" + BACK[c];
  }
  const s = { board, next: 0, castling: "KQkq", ep: null, quiet: 0, plies: 0, seen: {}, last: null, inCheck: false, end: null };
  s.seen[positionKey(s)] = 1;
  return s;
}

export function turn(state) {
  return state.end ? null : state.next;
}

export function check(state, move) {
  if (state.end) return "The game is over";
  if (move && move.resign === true) return null;
  const from = squareIndex(move && move.from), to = squareIndex(move && move.to);
  if (from < 0 || to < 0) return 'move.from and move.to: squares like "e2" and "e4"';
  if (move.promote !== undefined && !/^[QRBN]$/.test(move.promote)) return 'move.promote: "Q", "R", "B" or "N"';
  const side = state.next === 0 ? "w" : "b";
  const piece = state.board[from];
  if (!piece) return `There's no piece on ${move.from}`;
  if (piece[0] !== side) return `That's ${side === "w" ? "Black" : "White"}'s piece`;
  if (!pseudoMoves(state, side).some(m => m.from === from && m.to === to)) return "That piece can't move there";
  if (!legalMoves(state).some(m => m.from === from && m.to === to)) return state.inCheck ? "Your king is in check" : "That would leave your king in check";
  return null;
}

export function apply(state, move) {
  const side = state.next === 0 ? "w" : "b";
  if (move.resign) {
    return { ...state, end: { winners: [1 - state.next], why: `${side === "w" ? "White" : "Black"} resigned` } };
  }
  const from = squareIndex(move.from), to = squareIndex(move.to);
  const m = legalMoves(state).find(x => x.from === from && x.to === to);
  const s = makeMove(state, m, move.promote || "Q");
  s.plies = state.plies + 1;
  s.last = { from: move.from, to: move.to };
  s.next = 1 - state.next;
  const capture = !!state.board[to] || m.ep;
  s.quiet = capture || state.board[from][1] === "P" ? 0 : state.quiet + 1;
  s.seen = s.quiet === 0 ? {} : { ...state.seen };
  const key = positionKey(s);
  s.seen[key] = (s.seen[key] || 0) + 1;
  const them = side === "w" ? "b" : "w";
  s.inCheck = attacked(s.board, s.board.indexOf(them + "K"), side);
  s.end = null;
  if (!legalMoves(s).length) s.end = s.inCheck ? { winners: [state.next], why: "Checkmate" } : { draw: true, why: "Stalemate" };
  else if (s.quiet >= 100) s.end = { draw: true, why: "Fifty moves without a capture" };
  else if (s.seen[key] >= 3) s.end = { draw: true, why: "The same position three times" };
  else if (tooLittle(s.board)) s.end = { draw: true, why: "Not enough left to checkmate" };
  return s;
}

export function result(state) {
  if (!state.end) return null;
  return state.end.draw ? { draw: true } : { winners: state.end.winners };
}

export function summary(state, names) {
  if (state.end) return state.end.why;
  const move = `Move ${Math.floor(state.plies / 2) + 1}`;
  return state.inCheck ? `${move} · Check` : move;
}

export function actions(state) {
  return state.end ? [] : [{ label: "Resign", move: { resign: true } }];
}

/** Every legal move for the side to move: [{ from, to, ep?, castle?, promo? }] as indices. */
export function legalMoves(state) {
  const side = state.next === 0 ? "w" : "b", them = side === "w" ? "b" : "w";
  return pseudoMoves(state, side).filter(m => {
    const b = makeMove(state, m, "Q").board;
    return !attacked(b, b.indexOf(side + "K"), them);
  });
}

// ─── Rules ───────────────────────────────────────────────────────────────────

const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const ROOK = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const BISHOP = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const at = (r, c) => (r >= 0 && r < 8 && c >= 0 && c < 8 ? r * 8 + c : -1);

function pseudoMoves(state, side) {
  const b = state.board, out = [];
  const them = side === "w" ? "b" : "w";
  const ep = state.ep ? squareIndex(state.ep) : -1;
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (!p || p[0] !== side) continue;
    const r = Math.floor(i / 8), c = i % 8, kind = p[1];
    const add = to => out.push({ from: i, to });
    if (kind === "P") {
      const dir = side === "w" ? -1 : 1, start = side === "w" ? 6 : 1;
      const one = at(r + dir, c);
      if (one >= 0 && !b[one]) {
        add(one);
        const two = at(r + 2 * dir, c);
        if (r === start && !b[two]) out.push({ from: i, to: two, double: true });
      }
      for (const dc of [-1, 1]) {
        const t = at(r + dir, c + dc);
        if (t < 0) continue;
        if (b[t] && b[t][0] === them) add(t);
        else if (t === ep) out.push({ from: i, to: t, ep: true });
      }
    } else if (kind === "N" || kind === "K") {
      for (const [dr, dc] of kind === "N" ? KNIGHT : KING) {
        const t = at(r + dr, c + dc);
        if (t >= 0 && (!b[t] || b[t][0] === them)) add(t);
      }
      if (kind === "K") castles(state, side, i, out);
    } else {
      const dirs = kind === "R" ? ROOK : kind === "B" ? BISHOP : ROOK.concat(BISHOP);
      for (const [dr, dc] of dirs) {
        for (let k = 1; ; k++) {
          const t = at(r + dr * k, c + dc * k);
          if (t < 0) break;
          if (!b[t]) { add(t); continue; }
          if (b[t][0] === them) add(t);
          break;
        }
      }
    }
  }
  return out;
}

function castles(state, side, king, out) {
  const b = state.board, them = side === "w" ? "b" : "w";
  const home = side === "w" ? 60 : 4;
  if (king !== home || attacked(b, king, them)) return;
  const [short, long] = side === "w" ? ["K", "Q"] : ["k", "q"];
  if (state.castling.includes(short) && b[home + 3] === side + "R" && !b[home + 1] && !b[home + 2]
      && !attacked(b, home + 1, them) && !attacked(b, home + 2, them)) {
    out.push({ from: home, to: home + 2, castle: [home + 3, home + 1] });
  }
  if (state.castling.includes(long) && b[home - 4] === side + "R" && !b[home - 1] && !b[home - 2] && !b[home - 3]
      && !attacked(b, home - 1, them) && !attacked(b, home - 2, them)) {
    out.push({ from: home, to: home - 2, castle: [home - 4, home - 1] });
  }
}

/** Whether square `sq` is attacked by `by` ("w" or "b") on board `b`. */
function attacked(b, sq, by) {
  if (sq < 0) return false;
  const r = Math.floor(sq / 8), c = sq % 8;
  const is = (t, kinds) => t >= 0 && b[t] && b[t][0] === by && kinds.includes(b[t][1]);
  const pr = by === "w" ? r + 1 : r - 1;
  if (is(at(pr, c - 1), "P") || is(at(pr, c + 1), "P")) return true;
  for (const [dr, dc] of KNIGHT) if (is(at(r + dr, c + dc), "N")) return true;
  for (const [dr, dc] of KING) if (is(at(r + dr, c + dc), "K")) return true;
  for (const [dirs, kinds] of [[ROOK, "RQ"], [BISHOP, "BQ"]]) {
    for (const [dr, dc] of dirs) {
      for (let k = 1; ; k++) {
        const t = at(r + dr * k, c + dc * k);
        if (t < 0) break;
        if (!b[t]) continue;
        if (is(t, kinds)) return true;
        break;
      }
    }
  }
  return false;
}

/** The board, castling rights and en passant square after move m (indices). */
function makeMove(state, m, promote) {
  const b = state.board.slice();
  const piece = b[m.from], side = piece[0];
  b[m.to] = piece; b[m.from] = "";
  if (m.ep) b[m.to + (side === "w" ? 8 : -8)] = "";
  if (m.castle) { b[m.castle[1]] = b[m.castle[0]]; b[m.castle[0]] = ""; }
  const row = Math.floor(m.to / 8);
  if (piece[1] === "P" && (row === 0 || row === 7)) b[m.to] = side + promote;
  let castling = state.castling;
  const lose = s => { castling = castling.replace(s, ""); };
  if (piece[1] === "K") { if (side === "w") { lose("K"); lose("Q"); } else { lose("k"); lose("q"); } }
  for (const [sq, right] of [[63, "K"], [56, "Q"], [7, "k"], [0, "q"]]) if (m.from === sq || m.to === sq) lose(right);
  const ep = m.double ? squareName((m.from + m.to) / 2) : null;
  return { ...state, board: b, castling, ep };
}

function positionKey(s) {
  return s.board.map(p => p || ".").join("") + s.next + s.castling + (s.ep || "");
}

/** Kings alone, or with one bishop or knight, or bishops all on one color: nobody can mate. */
function tooLittle(b) {
  const rest = [];
  for (let i = 0; i < 64; i++) if (b[i] && b[i][1] !== "K") rest.push([b[i][1], (Math.floor(i / 8) + i) % 2]);
  if (!rest.length) return true;
  if (rest.length === 1 && "BN".includes(rest[0][0])) return true;
  return rest.every(([k]) => k === "B") && rest.every(([, color]) => color === rest[0][1]);
}

// ─── Drawing (the play page) ─────────────────────────────────────────────────

const GLYPH = { K: "♚", Q: "♛", R: "♜", B: "♝", N: "♞", P: "♟" };
const OUTLINE = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙" };
const FONT = '"Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols2", "DejaVu Sans", serif';

function geometry(w, h) {
  const cell = Math.floor(Math.min(w, h) * 0.94 / 8);
  return { cell, x: Math.round((w - cell * 8) / 2), y: Math.round((h - cell * 8) / 2) };
}

/** Draws the board, White at the bottom. hint: { from, partial } or { from, to }. */
export function draw(canvas, state, colors, hint) {
  const g = canvas.getContext("2d"), w = canvas.width, h = canvas.height;
  g.clearRect(0, 0, w, h);
  const { cell, x, y } = geometry(w, h);
  const box = (i, color) => { g.fillStyle = color; g.fillRect(x + (i % 8) * cell, y + Math.floor(i / 8) * cell, cell, cell); };
  for (let i = 0; i < 64; i++) box(i, (Math.floor(i / 8) + i) % 2 ? "#b58863" : "#f0d9b5");
  if (state.last) for (const s of [state.last.from, state.last.to]) box(squareIndex(s), "rgba(255, 214, 64, .45)");
  if (state.inCheck) box(state.board.indexOf((state.next === 0 ? "w" : "b") + "K"), "rgba(220, 38, 38, .6)");
  const from = hint && hint.from ? squareIndex(hint.from) : -1;
  const to = hint && hint.to ? squareIndex(hint.to) : -1;
  if (from >= 0) box(from, "rgba(56, 189, 248, .55)");
  if (to >= 0) box(to, "rgba(56, 189, 248, .55)");
  g.textAlign = "center"; g.textBaseline = "middle";
  g.font = `${Math.round(cell * 0.82)}px ${FONT}`;
  for (let i = 0; i < 64; i++) {
    const p = state.board[i];
    if (!p || (to >= 0 && i === from)) continue;
    piece(g, p, x + (i % 8 + 0.5) * cell, y + (Math.floor(i / 8) + 0.55) * cell);
  }
  if (to >= 0 && state.board[from]) {
    box(to, "rgba(56, 189, 248, .55)");
    piece(g, state.board[from], x + (to % 8 + 0.5) * cell, y + (Math.floor(to / 8) + 0.55) * cell);
  }
  if (hint && hint.partial && from >= 0) {
    g.fillStyle = "rgba(15, 23, 42, .35)";
    for (const m of legalMoves(state)) {
      if (m.from !== from) continue;
      g.beginPath();
      g.arc(x + (m.to % 8 + 0.5) * cell, y + (Math.floor(m.to / 8) + 0.5) * cell, cell * (state.board[m.to] ? 0.44 : 0.16), 0, Math.PI * 2);
      if (state.board[m.to]) { g.lineWidth = cell * 0.07; g.strokeStyle = "rgba(15, 23, 42, .35)"; g.stroke(); } else g.fill();
    }
  }
  g.font = `600 ${Math.round(cell * 0.19)}px -apple-system, Roboto, sans-serif`;
  for (let k = 0; k < 8; k++) {
    g.fillStyle = k % 2 ? "#f0d9b5" : "#b58863";
    g.textAlign = "left"; g.textBaseline = "top";
    g.fillText(String(8 - k), x + cell * 0.05, y + k * cell + cell * 0.04);
    g.fillStyle = k % 2 ? "#b58863" : "#f0d9b5";
    g.textAlign = "right"; g.textBaseline = "bottom";
    g.fillText(FILES[k], x + (k + 1) * cell - cell * 0.05, y + 8 * cell - cell * 0.03);
  }
}

function piece(g, p, cx, cy) {
  const white = p[0] === "w";
  g.fillStyle = white ? "#ffffff" : "#1c1c1f";
  g.fillText(GLYPH[p[1]] + "︎", cx, cy);
  g.fillStyle = white ? "#1c1c1f" : "#55555c";
  g.fillText(OUTLINE[p[1]] + "︎", cx, cy);
}

/** A tap: picks up one of the mover's pieces, then puts it down on a square it can reach. */
export function hit(state, px, py, w, h, hint) {
  const { cell, x, y } = geometry(w, h);
  const c = Math.floor((px - x) / cell), r = Math.floor((py - y) / cell);
  if (c < 0 || c > 7 || r < 0 || r > 7 || state.end) return null;
  const sq = r * 8 + c, moves = legalMoves(state);
  const from = hint && hint.from ? squareIndex(hint.from) : -1;
  if (from >= 0 && from !== sq && moves.some(m => m.from === from && m.to === sq)) return { from: hint.from, to: squareName(sq) };
  if (moves.some(m => m.from === sq)) return { from: squareName(sq), partial: true };
  return null;
}
