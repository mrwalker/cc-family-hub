import { test } from "node:test";
import assert from "node:assert/strict";
import * as four from "../app/public/play/games/four-in-a-row.js";
import * as dots from "../app/public/play/games/dots-and-boxes.js";
import { handleHousehold } from "../app/worker/household.js";
import { handleStream } from "../app/worker/stream.js";
import { memoryD1, memoryKV, HUB, NO_SQLITE } from "./helpers.js";

const D1 = { skip: NO_SQLITE };
const NOW = Date.parse("2027-06-21T19:00:00Z");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const play = (g, state, moves) => moves.reduce((s, m) => { assert.equal(g.check(s, m), null, JSON.stringify(m)); return g.apply(s, m); }, state);

test("four in a row: discs drop, four in a line wins, a full column refuses", () => {
  let s = four.setup(2);
  assert.equal(four.turn(s), 0);
  s = play(four, s, [{ col: 3 }, { col: 3 }]);
  assert.equal(s.cells[5 * 7 + 3], 0, "the first disc lands on the bottom row");
  assert.equal(s.cells[4 * 7 + 3], 1, "the next one on top of it");
  s = play(four, s, [{ col: 4 }, { col: 4 }, { col: 5 }, { col: 5 }]);
  assert.equal(four.result(s), null);
  s = play(four, s, [{ col: 2 }]);
  assert.deepEqual(four.result(s), { winners: [0] }, "four across");
  assert.equal(four.turn(s), null);
  assert.equal(four.check(s, { col: 0 }), "The game is over");

  let d = four.setup(2);
  d = play(four, d, [0, 1, 0, 1, 1, 0].map(col => ({ col })));
  assert.equal(four.check(d, { col: 9 }), "move.col: a column from 0 to 6");
  let full = four.setup(2);
  full = play(four, full, Array(6).fill({ col: 6 }));
  assert.equal(four.check(full, { col: 6 }), "That column is full");

  // A diagonal: player 0 at (5,0) (4,1) (3,2) (2,3).
  let diag = play(four, four.setup(2), [0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3].map(col => ({ col })));
  assert.deepEqual(four.result(diag), { winners: [0] });
});

test("dots and boxes: closing a box scores and goes again; most boxes wins", () => {
  let s = dots.setup(3);
  assert.deepEqual([s.w, s.h, s.n], [6, 5, 3]);
  s = play(dots, s, [{ line: "h:0:0" }, { line: "h:1:0" }, { line: "v:0:0" }]);
  assert.equal(s.next, 0, "no box yet: the turn went round");
  s = play(dots, s, [{ line: "v:0:1" }]);
  assert.deepEqual(s.scores, [1, 0, 0], "player 0 closed the box");
  assert.equal(s.next, 0, "and goes again");
  assert.equal(dots.check(s, { line: "v:0:1" }), "That line is already drawn");
  assert.equal(dots.check(s, { line: "h:9:0" }), "move.line: that line isn't on the board");
  assert.equal(dots.check(s, { line: "x" }), 'move.line: "h:<row>:<col>" or "v:<row>:<col>"');
  assert.equal(dots.summary(s, ["Sam", "Riley", "Alex"]), "Sam 1 · Riley 0 · Alex 0");

  // Draw every line of a 2-player board; someone wins or it's a draw, and it's over.
  let full = dots.setup(2);
  for (let r = 0; r <= full.h; r++) for (let c = 0; c < full.w; c++) full = dots.apply(full, { line: `h:${r}:${c}` });
  for (let r = 0; r < full.h; r++) for (let c = 0; c <= full.w; c++) full = dots.apply(full, { line: `v:${r}:${c}` });
  assert.equal(full.scores.reduce((a, b) => a + b), full.w * full.h);
  assert.ok(dots.result(full));
  assert.equal(dots.turn(full), null);
});

function setup() {
  const db = memoryD1();
  const kv = memoryKV();
  const env = member => ({ HUB_DB: db, HUB_DATA: kv, ...(member ? { DEV_MEMBER: member } : {}) });
  const call = async (member, path, { body, headers, now = NOW } = {}) => {
    const init = body === undefined ? {} : body instanceof Uint8Array
      ? { method: "POST", headers: { "Content-Type": "image/png", "X-Hub-Upload": "1", ...headers }, body }
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    const res = await handleHousehold(new Request(`https://hub.example.com/api/household${path}`, init), env(member), HUB, path, { now });
    return { status: res.status, body: await res.json() };
  };
  return { db, kv, env, call };
}

test("a game on the hub: start it, take turns from any screen, and it ends", D1, async () => {
  const { call } = setup();
  const home = await call("sam", "/play");
  assert.deepEqual(home.body.games.map(g => g.id), ["four-in-a-row", "dots-and-boxes", "checkers", "reversi", "chess", "go"]);
  assert.deepEqual(home.body.matches, []);

  assert.equal((await call("sam", "/play", { body: { game: "backgammon", players: ["sam", "alex"] } })).body.error, "game: one of four-in-a-row, dots-and-boxes, checkers, reversi, chess, go");
  assert.equal((await call("sam", "/play", { body: { game: "four-in-a-row", players: ["sam"] } })).body.error, "players: Four in a row is for 2 players");
  assert.equal((await call("sam", "/play", { body: { game: "four-in-a-row", players: ["sam", "pat"] } })).body.error, 'players: "pat" isn\'t in the family');
  assert.equal((await call("pat", "/play", { body: { game: "four-in-a-row", players: ["sam", "alex"] } })).status, 403, "a guest watches");

  const started = await call("sam", "/play", { body: { game: "four-in-a-row", players: ["sam", "alex"] } });
  const m = started.body.match;
  assert.deepEqual([m.status, m.turn, m.version, m.players.map(p => p.name)], ["playing", "sam", 1, ["Sam", "Alex"]]);

  // Alex moves for Sam from the wall tablet: anyone in the family can.
  const one = await call("alex", `/play/${m.id}/move`, { body: { move: { col: 3 }, version: 1 } });
  assert.deepEqual([one.body.match.turn, one.body.match.version, one.body.match.lastBy], ["alex", 2, "alex"]);
  assert.equal(one.body.yours, 1, "it's Alex's move now: one game waits on the mover");
  assert.equal((await call("sam", `/play/${m.id}`)).body.yours, 0, "and none on Sam, for the app's badge");

  const stale = await call("sam", `/play/${m.id}/move`, { body: { move: { col: 2 }, version: 1 } });
  assert.equal(stale.status, 409, "a move on an old board is refused");
  assert.equal(stale.body.match.version, 2, "with the board as it is now");

  const bad = await call("sam", `/play/${m.id}/move`, { body: { move: { col: 12 }, version: 2 } });
  assert.deepEqual([bad.status, bad.body.error], [400, "move.col: a column from 0 to 6"]);

  let version = 2;
  for (const col of [4, 3, 4, 3, 4, 3]) {
    const r = await call("sam", `/play/${m.id}/move`, { body: { move: { col }, version } });
    assert.equal(r.status, 200, r.body.error);
    version = r.body.match.version;
  }
  const over = (await call("sam", `/play/${m.id}`)).body.match;
  assert.deepEqual([over.status, over.winners, over.turn], ["won", ["sam"], null], "Sam's four down column 3");
  assert.equal((await call("sam", `/play/${m.id}/move`, { body: { move: { col: 0 }, version } })).status, 409);
});

test("a board's picture shows on the game's card on every screen", D1, async () => {
  const { call, env } = setup();
  const { match } = (await call("sam", "/play", { body: { game: "dots-and-boxes", players: ["sam", "alex"] } })).body;
  assert.equal((await call("sam", `/play/${match.id}/picture`, { body: PNG, headers: { "X-Hub-Upload": "" } })).status, 400);
  assert.equal((await call("sam", `/play/${match.id}/picture`, { body: PNG, headers: { "Content-Type": "text/plain" } })).status, 415);
  const sent = await call("sam", `/play/${match.id}/picture`, { body: PNG, headers: { "X-Match-Version": "1" } });
  assert.ok(sent.body.match.picture);

  const stream = await handleStream(new Request("https://hub.example.com/api/stream?all=1&components=games"), env(), HUB, async () => [], "", "/api/stream");
  const { cards } = await stream.json();
  const card = cards.find(c => c.id === `games:dots-and-boxes:${match.id}`);
  assert.ok(card, "the match has a card");
  assert.equal(card.glance.headline, "Sam's move");
  assert.equal(card.glance.detail, "Sam 0 · Alex 0");
  assert.equal(card.glance.art, true, "the board is drawn whole");
  assert.equal(card.url, `https://hub.example.com/play/?match=${match.id}`);
  assert.deepEqual(card.data.match.players, ["sam", "alex"]);

  const picture = await handleStream(new Request(card.glance.image), env(), HUB, async () => [], `/image/${encodeURIComponent(card.id)}`, "/api/stream");
  assert.equal(picture.headers.get("Content-Type"), "image/png");
  assert.deepEqual(new Uint8Array(await picture.arrayBuffer()), PNG);

  const stopped = await call("alex", `/play/${match.id}/stop`, { body: {} });
  assert.equal(stopped.body.match.status, "stopped");
  const after = await (await handleStream(new Request("https://hub.example.com/api/stream?all=1&components=games"), env(), HUB, async () => [], "", "/api/stream")).json();
  assert.equal(after.cards.filter(c => c.id.includes(match.id)).length, 0, "a stopped game has no card");
});

test("phones hear when it's their move, and nobody hears about their own move", D1, async () => {
  const db = memoryD1();
  const env = member => ({ HUB_DB: db, HUB_DATA: memoryKV(), DEV_MEMBER: member });
  const sent = [];
  const pushFetch = async (url, init) => { sent.push({ url, auth: init.headers.Authorization }); return new Response(null, { status: url.includes("gone") ? 410 : 201 }); };
  const call = async (member, path, body) => {
    const res = await handleHousehold(new Request(`https://hub.example.com/api/household${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      env(member), HUB, path, { now: NOW, pushFetch });
    return { status: res.status, body: await res.json() };
  };
  const phone = async () => {
    const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
    const b64 = b => Buffer.from(b).toString("base64url");
    return { p256dh: b64(raw), auth: b64(crypto.getRandomValues(new Uint8Array(16))) };
  };

  const key = await call("sam", "/play/push");
  assert.equal(key.body.phones, 0);
  assert.match(key.body.publicKey, /^[A-Za-z0-9_-]{80,90}$/);
  assert.equal((await call("sam", "/play/push", { subscription: { endpoint: "http://x", keys: await phone() } })).status, 400);
  assert.equal((await call("sam", "/play/push", { subscription: { endpoint: "https://push.example.net/sam", keys: await phone() } })).status, 200);
  assert.equal((await call("alex", "/play/push", { subscription: { endpoint: "https://push.example.net/alex", keys: await phone() } })).status, 200);
  assert.equal((await call("sam", "/play/push")).body.phones, 1);

  const { match } = (await call("alex", "/play", { game: "four-in-a-row", players: ["sam", "alex"] })).body;
  assert.deepEqual(sent.map(s => s.url), ["https://push.example.net/sam"], "Sam hears about the new game; Alex started it");
  assert.match(sent[0].auth, /^vapid t=.+, k=/);

  sent.length = 0;
  await call("sam", `/play/${match.id}/move`, { move: { col: 0 }, version: 1 });
  assert.deepEqual(sent.map(s => s.url), ["https://push.example.net/alex"], "Alex's move");

  sent.length = 0;
  await call("sam", `/play/${match.id}/move`, { move: { col: 1 }, version: 2 });
  assert.deepEqual(sent.map(s => s.url), [], "Sam moved for Alex on the wall: it's Sam's move and Sam knows");

  // A phone that's gone is forgotten.
  await call("alex", "/play/push", { subscription: { endpoint: "https://push.example.net/gone", keys: await phone() } });
  await call("sam", `/play/${match.id}/move`, { move: { col: 2 }, version: 3 });
  assert.deepEqual(sent.map(s => s.url).sort(), ["https://push.example.net/alex", "https://push.example.net/gone"]);
  assert.equal((await call("alex", "/play/push")).body.phones, 1);

  assert.equal((await call("sam", "/play/push/off", { endpoint: "https://push.example.net/sam" })).status, 200);
  assert.equal((await call("sam", "/play/push")).body.phones, 0);
});

test("what each player hears", async () => {
  const { notices } = await import("../app/worker/play.js");
  const players = [{ id: "sam", name: "Sam" }, { id: "riley", name: "Riley" }, { id: "alex", name: "Alex" }];
  const m = (over) => ({ id: "m-1", name: "Dots and boxes", players, status: "playing", turn: "sam", winners: [], ...over });
  assert.deepEqual(notices(null, m(), "riley"), [
    { member: "sam", title: "Riley started Dots and boxes", body: "You're playing Riley and Alex. Your move" },
    { member: "alex", title: "Riley started Dots and boxes", body: "You're playing Sam and Riley. Sam goes first" },
  ]);
  assert.deepEqual(notices(m(), m({ turn: "riley" }), "sam"), [{ member: "riley", title: "Your move", body: "Dots and boxes with Sam and Alex" }]);
  assert.deepEqual(notices(m(), m(), "sam"), [], "Sam closed a box and goes again: nothing to say");
  assert.deepEqual(notices(m(), m({ status: "won", turn: null, winners: ["riley"] }), "sam"), [
    { member: "riley", title: "You won!", body: "Riley won Dots and boxes" },
    { member: "alex", title: "Riley won Dots and boxes", body: "With Sam and Riley" },
  ]);
});
