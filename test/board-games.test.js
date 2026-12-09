import { test } from "node:test";
import assert from "node:assert/strict";
import * as chess from "../app/public/play/games/chess.js";
import * as checkers from "../app/public/play/games/checkers.js";
import * as go from "../app/public/play/games/go.js";
import * as reversi from "../app/public/play/games/reversi.js";
import { GAMES } from "../app/public/play/games/index.js";

const play = (g, state, moves) => moves.reduce((s, m) => { assert.equal(g.check(s, m), null, JSON.stringify(m)); return g.apply(s, m); }, state);
const uci = list => list.split(" ").map(m => ({ from: m.slice(0, 2), to: m.slice(2, 4), ...(m[4] ? { promote: m[4] } : {}) }));

test("every game has the rules, the drawing and a verb", () => {
  for (const g of GAMES) {
    for (const f of ["setup", "turn", "check", "apply", "result", "summary", "draw", "hit"]) assert.equal(typeof g[f], "function", `${g.id}.${f}`);
    assert.match(g.id, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(g.verb && g.howTo && g.emoji, g.id);
    const s = g.setup(g.players.min);
    assert.equal(g.turn(s), 0, `${g.id}: the first player goes first`);
    assert.equal(g.result(s), null);
    assert.deepEqual(JSON.parse(JSON.stringify(s)), s, `${g.id}: the state survives JSON`);
  }
});

test("chess: twenty opening moves; fool's mate ends it", () => {
  const s = chess.setup();
  assert.equal(chess.legalMoves(s).length, 20);
  assert.equal(chess.check(s, { from: "e7", to: "e5" }), "That's Black's piece");
  assert.equal(chess.check(s, { from: "e2", to: "e5" }), "That piece can't move there");
  assert.equal(chess.check(s, { from: "e4", to: "e5" }), "There's no piece on e4");
  assert.equal(chess.check(s, { from: "x9", to: "e4" }), 'move.from and move.to: squares like "e2" and "e4"');
  const mate = play(chess, s, uci("f2f3 e7e5 g2g4 d8h4"));
  assert.deepEqual(chess.result(mate), { winners: [1] });
  assert.equal(chess.turn(mate), null);
  assert.equal(chess.summary(mate, ["Sam", "Riley"]), "Checkmate");
  assert.equal(chess.check(mate, { from: "a2", to: "a3" }), "The game is over");
});

test("chess: castling, en passant, promotion, and a pinned piece", () => {
  // White castles short; the rook lands on f1 and the rights are gone.
  let s = play(chess, chess.setup(), uci("e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1"));
  assert.equal(s.board[chess.squareIndex("g1")], "wK");
  assert.equal(s.board[chess.squareIndex("f1")], "wR");
  assert.equal(s.castling, "kq");

  // En passant: the pawn that jumped two is taken from beside it.
  s = play(chess, chess.setup(), uci("e2e4 a7a6 e4e5 d7d5"));
  assert.equal(s.ep, "d6");
  s = play(chess, s, uci("e5d6"));
  assert.equal(s.board[chess.squareIndex("d5")], "", "the black pawn is gone");
  assert.equal(s.board[chess.squareIndex("d6")], "wP");

  // Promotion: a queen unless the move says otherwise.
  s = play(chess, chess.setup(), uci("h2h4 g7g5 h4g5 h7h6 g5h6 g8f6 h6h7 f6g8"));
  const queen = play(chess, s, uci("h7g8"));
  assert.equal(queen.board[chess.squareIndex("g8")], "wQ");
  const knight = play(chess, s, uci("h7g8N"));
  assert.equal(knight.board[chess.squareIndex("g8")], "wN");

  // In check, only a move out of it.
  s = play(chess, chess.setup(), uci("e2e4 f7f6 d1h5"));
  assert.equal(s.inCheck, true);
  assert.equal(chess.summary(s, ["Sam", "Riley"]), "Move 2 · Check");
  assert.equal(chess.check(s, { from: "a7", to: "a6" }), "Your king is in check");
  assert.equal(chess.check(s, { from: "g7", to: "g6" }), null, "blocking it is fine");
});

test("chess: stalemate is a draw; resigning hands the other side the win", () => {
  // White: Kf7 Qg6 … Black: Kh8, after Qg6 it's Black to move with nothing legal.
  const s = { ...chess.setup(), board: Array(64).fill(""), castling: "", seen: {} };
  s.board[chess.squareIndex("h8")] = "bK";
  s.board[chess.squareIndex("f7")] = "wK";
  s.board[chess.squareIndex("g5")] = "wQ";
  const stale = play(chess, s, uci("g5g6"));
  assert.deepEqual(chess.result(stale), { draw: true });
  assert.equal(chess.summary(stale, ["Sam", "Riley"]), "Stalemate");

  const resigned = play(chess, chess.setup(), [{ resign: true }]);
  assert.deepEqual(chess.result(resigned), { winners: [1] });
  assert.equal(chess.summary(resigned, []), "White resigned");
});

test("chess: a tap picks a piece up, the next puts it down", () => {
  const s = chess.setup(), W = 800, H = 800;
  const at = sq => { const i = chess.squareIndex(sq), cell = Math.floor(800 * 0.94 / 8), x = (800 - cell * 8) / 2; return [x + (i % 8 + 0.5) * cell, x + (Math.floor(i / 8) + 0.5) * cell]; };
  const up = chess.hit(s, ...at("e2"), W, H, null);
  assert.deepEqual(up, { from: "e2", partial: true });
  assert.deepEqual(chess.hit(s, ...at("e4"), W, H, up), { from: "e2", to: "e4" });
  assert.equal(chess.hit(s, ...at("e5"), W, H, null), null, "a square with nothing of yours");
  assert.deepEqual(chess.hit(s, ...at("g1"), W, H, up), { from: "g1", partial: true }, "another piece of yours");
});

test("checkers: a jump is a must, a double jump goes on, the far row crowns", () => {
  let s = checkers.setup();
  assert.equal(s.cells.filter(v => v === 0).length, 12);
  assert.equal(checkers.legalPaths(s).length, 7);
  // Black 42→35 (row 5 col 2 → row 4 col 3)… red 21→28: now black must jump 35→21.
  s = play(checkers, s, [{ path: [42, 35] }, { path: [21, 28] }]);
  assert.deepEqual(checkers.legalPaths(s), [[35, 21]]);
  assert.equal(checkers.check(s, { path: [40, 33] }), "You have to jump");
  s = play(checkers, s, [{ path: [35, 21] }]);
  assert.equal(s.cells[28], -1, "the jumped piece is gone");
  assert.equal(checkers.summary(s, ["Sam", "Riley"]), "Sam 12 · Riley 11 left");

  // A double jump, then a crowning that ends the move.
  const b = { ...checkers.setup(), cells: Array(64).fill(-1) };
  b.cells[56 + 1] = 0;       // black at row 7 col 1 … no, put it where it can jump twice
  b.cells[57] = -1;
  b.cells[44] = 0;           // black man, row 5 col 4
  b.cells[35] = 1;           // red, row 4 col 3
  b.cells[19] = 1;           // red, row 2 col 3
  b.cells[1] = 1;            // a red man far away, so red still has a piece
  assert.deepEqual(checkers.legalPaths(b), [[44, 26, 12]]);
  assert.equal(checkers.check(b, { path: [44, 26] }), "Keep jumping: that piece can jump again");
  const after = play(checkers, b, [{ path: [44, 26, 12] }]);
  assert.equal(after.cells[12], 0);
  const crown = play(checkers, after, [{ path: [1, 8] }, { path: [12, 5] }]);
  assert.equal(crown.cells[5], 2, "crowned on the far row");
});

test("checkers: no pieces or no move left loses", () => {
  const s = { ...checkers.setup(), cells: Array(64).fill(-1) };
  s.cells[44] = 0; s.cells[35] = 1;   // black jumps red's last piece
  const done = play(checkers, s, [{ path: [44, 26] }]);
  assert.deepEqual(checkers.result(done), { winners: [0] });
  assert.equal(checkers.turn(done), null);
});

test("go: capture, no suicide, ko, and scoring after two passes", () => {
  const P = (r, c) => r * 9 + c;
  let s = go.setup();
  assert.equal(go.check(s, { at: 81 }), 'move.at: a point from 0 to 80, or { "pass": true }');
  // Black surrounds a white stone at (1,1) and takes it.
  s = play(go, s, [{ at: P(0, 1) }, { at: P(1, 1) }, { at: P(1, 0) }, { at: P(8, 8) }, { at: P(2, 1) }, { at: P(8, 7) }, { at: P(1, 2) }]);
  assert.equal(s.board[P(1, 1)], -1);
  assert.deepEqual(s.captured, [1, 0]);
  assert.equal(go.check(s, { at: P(0, 1) }), "There's a stone there");
  // White playing into the hole would have no liberties.
  assert.equal(go.check(s, { at: P(1, 1) }), "That stone would have no room to breathe");

  // Ko: black takes at (1,2); white can't take straight back.
  let k = go.setup();
  k = play(go, k, [
    { at: P(0, 1) }, { at: P(0, 2) },
    { at: P(1, 0) }, { at: P(1, 3) },
    { at: P(2, 1) }, { at: P(2, 2) },
    { at: P(5, 5) }, { at: P(1, 1) },   // white plays into the eye, black can take it
    { at: P(1, 2) },                      // black takes (1,1)
  ]);
  assert.equal(k.board[P(1, 1)], -1);
  assert.equal(go.check(k, { at: P(1, 1) }), "Ko: you can't take that stone back yet. Play somewhere else first");
  k = play(go, k, [{ at: P(7, 7) }, { at: P(7, 6) }]);
  assert.equal(go.check(k, { at: P(1, 1) }), null, "after a move elsewhere, it can");

  // Two passes on an empty board: White wins by komi.
  const over = play(go, go.setup(), [{ pass: true }, { pass: true }]);
  assert.deepEqual(over.scores, [0, 6.5]);
  assert.deepEqual(go.result(over), { winners: [1] });
  assert.equal(go.summary(over, ["Sam", "Riley"]), "Sam 0 · Riley 6.5");
  // A wall of black down column 4 owns the left side.
  let wall = go.setup();
  for (let r = 0; r < 9; r++) wall = play(go, wall, [{ at: P(r, 4) }, r < 8 ? { at: P(r, 8) } : { pass: true }]);
  wall = play(go, wall, [{ pass: true }]);
  assert.equal(wall.end ? 1 : 0, 1);
  assert.deepEqual(wall.scores, [9 + 36, 8 + 6.5], "black: 9 stones + 36 points; the right side touches both");
});

test("reversi: four opening moves, flips, a forced pass and the end", () => {
  let s = reversi.setup();
  const legal = [...Array(64).keys()].filter(p => !reversi.check(s, { at: p }));
  assert.deepEqual(legal, [19, 26, 37, 44]);
  assert.equal(reversi.check(s, { at: 0 }), "That doesn't trap any discs");
  assert.equal(reversi.check(s, { at: 27 }), "There's a disc there");
  s = play(reversi, s, [{ at: 19 }]);
  assert.deepEqual(s.scores, [4, 1]);
  assert.equal(s.cells[27], 0, "the white disc between flipped");
  assert.equal(reversi.turn(s), 1);
  assert.equal(reversi.summary(s, ["Sam", "Riley"]), "Sam 4 · Riley 1");

  // White has no move after this one, so Black goes again; then nobody can and it's over.
  const t = { ...reversi.setup(), cells: Array(64).fill(-1), scores: [0, 0] };
  t.cells[0] = 0; t.cells[1] = 1;
  for (let c = 56; c < 62; c++) t.cells[c] = 0;
  t.cells[62] = 1;
  const after = play(reversi, t, [{ at: 2 }]);
  assert.equal(after.next, 0, "white couldn't move, black again");
  assert.equal(after.passed, 1);
  assert.equal(reversi.summary(after, ["Sam", "Riley"]), "Riley had no move · Sam 9 · Riley 1");
  const end = play(reversi, after, [{ at: 63 }]);
  assert.equal(end.over, true);
  assert.deepEqual(reversi.result(end), { winners: [0] });
});

test("the Games app keeps every game's file for offline", async () => {
  const { readFile } = await import("node:fs/promises");
  const sw = await readFile(new URL("../app/public/play/sw.js", import.meta.url), "utf8");
  for (const g of GAMES) assert.ok(sw.includes(`"games/${g.id}.js"`), `app/public/play/sw.js: assets: add "games/${g.id}.js"`);
});
