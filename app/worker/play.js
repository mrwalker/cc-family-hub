/**
 * Games the family plays on the hub, one move at a time (docs/games.md#playing-on-the-hub).
 * A match is kept in D1 (play_matches); the rules are the play page's own game modules
 * (app/public/play/games/), so a move is checked here before it's kept. After each move
 * the page sends a picture of the board, which every screen shows on the match's card
 * (components/games.js), since a TV can't run the game's code.
 *
 * The page (signed in; routed from household.js):
 *   GET  /api/household/play                 → { viewer, games, members, matches }
 *   POST /api/household/play                   { game, players: [member id…] } → { match }
 *   GET  /api/household/play/:id               → { match }
 *   POST /api/household/play/:id/move          { move, version } → { match }; 409 with the match when
 *                                              someone moved first
 *   POST /api/household/play/:id/picture       the board as image/png or image/jpeg, X-Hub-Upload: 1
 *   POST /api/household/play/:id/stop          → { match }: ends a match nobody's finishing
 *   GET  /api/household/play/push              → { publicKey, phones }: the hub's VAPID key, and how many
 *                                              of your phones hear when it's your move
 *   POST /api/household/play/push              { subscription } from PushManager.subscribe: this phone hears
 *   POST /api/household/play/push/off          { endpoint }: it doesn't any more
 *
 * Notifications (webpush.js) go to the player whose move it is, to everyone asked into a
 * new game, and to every player when a game ends: never to whoever just played.
 *
 * Who may play: anyone in the family moves for whoever's turn it is (a wall tablet is one
 * sign-in for everyone, as with chores); the match keeps who made each move. Guests watch.
 *
 *   match: { id, game, name, emoji, players: [{ id, name, color }], state, status, turn,
 *            winners: [member id…], version, moves, picture, createdAt, updatedAt, lastBy }
 *     status: "playing" | "won" | "draw" | "stopped"; turn: the member to move, or null.
 */

import { json } from "./util.js";
import { sendPush, vapidKeys } from "./webpush.js";
import { GAMES, gameById } from "../public/play/games/index.js";

const ID_RE = /^m-[a-z0-9]{8,40}$/;
const MAX_PLAYING = 20;
const MAX_PICTURE = 2 * 1024 * 1024;
const PICTURE_TYPES = /^image\/(png|jpeg)$/;
/** How long a finished match keeps its card. */
export const FINISHED_SHOWS_MS = 36 * 3_600_000;
const FALLBACK_COLORS = ["#ef4444", "#facc15", "#22c55e", "#3b82f6"];
const pictureKey = id => `play-picture:${id}`;

const parse = s => { try { return JSON.parse(s); } catch { return null; } };

/** Each player's color: their own, unless two would look alike. */
function colorsFor(people) {
  const seen = new Set();
  return people.map((p, i) => {
    const c = (p.color || "").toLowerCase();
    const color = c && !seen.has(c) ? c : FALLBACK_COLORS.find(f => !seen.has(f)) || FALLBACK_COLORS[i % 4];
    seen.add(color);
    return color;
  });
}

function playersOf(hub, ids) {
  const people = ids.map(id => hub.members.find(m => m.id === id) || { id, name: id });
  const colors = colorsFor(people);
  return people.map((p, i) => ({ id: p.id, name: p.name, color: colors[i] }));
}

export function matchFromRow(hub, r) {
  const game = gameById(r.game);
  const ids = parse(r.players) || [];
  return {
    id: r.id,
    game: r.game,
    name: game ? game.name : r.game,
    emoji: game ? game.emoji : "🎲",
    players: playersOf(hub, ids),
    state: parse(r.state),
    status: r.status,
    turn: r.turn ?? null,
    winners: parse(r.winners) || [],
    version: r.version,
    moves: r.moves,
    picture: r.picture ?? null,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
    lastBy: r.updated_by ?? null,
  };
}

/** Status, turn and winners for a state, as member ids. */
function standing(game, state, ids) {
  const res = game.result(state);
  if (!res) return { status: "playing", turn: ids[game.turn(state)], winners: [] };
  if (res.draw) return { status: "draw", turn: null, winners: [] };
  return { status: "won", turn: null, winners: res.winners.map(i => ids[i]) };
}

/** Matches being played, and those that finished lately, newest move first. For the stream. */
export async function loadMatches(env, hub, now = Date.now()) {
  if (!env.HUB_DB) return [];
  const { results } = await env.HUB_DB.prepare(
    `SELECT * FROM play_matches WHERE status = 'playing' OR updated_at > ? ORDER BY updated_at DESC LIMIT 40`,
  ).bind(now - FINISHED_SHOWS_MS).all();
  return results.filter(r => r.status !== "stopped").map(r => matchFromRow(hub, r));
}

/** The picture of a match's board, for its card. */
export async function matchPicture(env, id) {
  if (!ID_RE.test(id) || !env.HUB_DATA) return null;
  const got = await env.HUB_DATA.getWithMetadata(pictureKey(id), "arrayBuffer");
  if (!got || got.value == null) return null;
  return new Response(got.value, { headers: { "Content-Type": got.metadata?.type || "image/png", "Cache-Control": "public, max-age=86400" } });
}

const isFamily = v => v && (v.role === "adult" || v.role === "child");

const andList = a => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : a[0] || "");

/**
 * What each player's phones should hear about a match that just changed, or nothing:
 * [{ member, title, body }]. `was` is the match before (null for a new one); `by`, who acted.
 */
export function notices(was, match, by) {
  const name = id => (match.players.find(p => p.id === id) || { name: id }).name;
  const others = id => match.players.filter(p => p.id !== id).map(p => p.name);
  const out = [];
  if (!was) {
    for (const p of match.players) {
      if (p.id === by) continue;
      out.push({ member: p.id, title: `${name(by)} started ${match.name}`,
        body: match.turn === p.id ? `You're playing ${andList(others(p.id))}. Your move` : `You're playing ${andList(others(p.id))}. ${name(match.turn)} goes first` });
    }
  } else if (match.status === "playing") {
    if (match.turn && match.turn !== by && match.turn !== was.turn) {
      out.push({ member: match.turn, title: "Your move", body: `${match.name} with ${andList(others(match.turn))}` });
    }
  } else if (match.status === "won" || match.status === "draw") {
    const how = match.status === "won" ? `${andList(match.winners.map(name))} won ${match.name}` : `${match.name} ended in a draw`;
    for (const p of match.players) if (p.id !== by) out.push({ member: p.id, title: match.winners.includes(p.id) ? "You won!" : how, body: match.winners.includes(p.id) ? how : `With ${andList(others(p.id))}` });
  }
  return out;
}

/** Sends a match's notices to the phones that asked, forgetting phones that have gone. */
/** How many games are waiting on `member`: the number on the Games app's icon. */
async function waitingOn(db, member) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM play_matches WHERE status = 'playing' AND turn = ?").bind(member).first();
  return r ? r.n : 0;
}

async function notify(env, db, origin, was, match, by, opts) {
  const list = notices(was, match, by);
  if (!list.length) return;
  const run = async () => {
    for (const n of list) {
      const { results } = await db.prepare("SELECT endpoint, p256dh, auth FROM play_push WHERE member = ?").bind(n.member).all();
      if (!results.length) continue;
      const badge = await waitingOn(db, n.member);
      const gone = await sendPush(db, results, { title: n.title, body: n.body, url: `${origin}/play/?match=${match.id}`, tag: match.id, badge },
        { subject: origin, fetchFn: opts.pushFetch || fetch });
      for (const e of gone) await db.prepare("DELETE FROM play_push WHERE endpoint = ?").bind(e).run();
    }
  };
  // After the answer when the Worker can wait for it; otherwise before.
  const done = run().catch(err => console.log(`Notifications failed: ${err.message}`));
  if (opts.waitUntil) opts.waitUntil(done); else await done;
}

async function handlePush(request, db, viewer, action) {
  if (request.method === "GET" && !action) {
    const { n } = await db.prepare("SELECT COUNT(*) AS n FROM play_push WHERE member = ?").bind(viewer.id).first();
    return json({ publicKey: (await vapidKeys(db)).publicKey, phones: n });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!isFamily(viewer)) return json({ error: "Only the family's players hear about their moves" }, 403);
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: "Body is not valid JSON" }, 400);
  if (action === "off") {
    await db.prepare("DELETE FROM play_push WHERE endpoint = ? AND member = ?").bind(String(body.endpoint || ""), viewer.id).run();
    return json({ ok: true });
  }
  const s = body.subscription || {};
  const keys = s.keys || {};
  if (typeof s.endpoint !== "string" || !/^https:\/\//.test(s.endpoint) || s.endpoint.length > 1000) return json({ error: "subscription.endpoint: the push service's https:// address" }, 400);
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string" || keys.p256dh.length > 200 || keys.auth.length > 100) return json({ error: "subscription.keys: p256dh and auth" }, 400);
  await db.prepare(`INSERT INTO play_push (endpoint, member, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(endpoint) DO UPDATE SET member = excluded.member, p256dh = excluded.p256dh, auth = excluded.auth`)
    .bind(s.endpoint, viewer.id, keys.p256dh, keys.auth, Date.now()).run();
  return json({ ok: true });
}

/** Routes under /api/household/play. Returns a Response, or null when the path isn't ours. */
export async function handlePlay(request, env, hub, db, who, path, now, opts = {}) {
  const push = path.match(/^\/play\/push(?:\/(off))?$/);
  if (push) {
    if (!who.viewer) return json({ error: who.problem }, hub.access ? 403 : 503);
    return handlePush(request, db, who.viewer, push[1] || null);
  }
  const origin = new URL(request.url).origin;
  const m = path.match(/^\/play(?:\/([^/]+)(?:\/(move|picture|stop))?)?$/);
  if (!m) return null;
  const [, id, action] = m;
  if (!who.viewer) return json({ error: who.problem }, hub.access ? 403 : 503);
  const viewer = who.viewer;

  if (!id) {
    if (request.method === "GET") {
      const { results } = await db.prepare(`SELECT * FROM play_matches WHERE status = 'playing' OR updated_at > ? ORDER BY updated_at DESC LIMIT 60`)
        .bind(now - 14 * 86_400_000).all();
      return json({
        viewer,
        games: GAMES.map(g => ({ id: g.id, name: g.name, emoji: g.emoji, players: g.players, howTo: g.howTo })),
        members: hub.members.map(p => ({ id: p.id, name: p.name, color: p.color || null })),
        matches: results.map(r => matchFromRow(hub, r)),
      });
    }
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!isFamily(viewer)) return json({ error: "Only the family can start a game" }, 403);
    const body = await request.json().catch(() => null);
    if (!body) return json({ error: "Body is not valid JSON" }, 400);
    const game = gameById(body.game);
    if (!game) return json({ error: `game: one of ${GAMES.map(g => g.id).join(", ")}` }, 400);
    const ids = Array.isArray(body.players) ? body.players : [];
    if (ids.length < game.players.min || ids.length > game.players.max) {
      return json({ error: `players: ${game.name} is for ${game.players.min === game.players.max ? game.players.min : `${game.players.min} to ${game.players.max}`} players` }, 400);
    }
    const unknown = ids.find(p => !hub.members.some(x => x.id === p));
    if (unknown !== undefined) return json({ error: `players: "${unknown}" isn't in the family` }, 400);
    if (new Set(ids).size !== ids.length) return json({ error: "players: each player once" }, 400);
    const { n } = await db.prepare("SELECT COUNT(*) AS n FROM play_matches WHERE status = 'playing'").first();
    if (n >= MAX_PLAYING) return json({ error: `${MAX_PLAYING} games are going already. Finish or stop one first` }, 409);

    const state = game.setup(ids.length);
    const s = standing(game, state, ids);
    const matchId = `m-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await db.prepare(`INSERT INTO play_matches (id, game, players, state, status, turn, winners, version, moves, picture, created_at, created_by, updated_at, updated_by)
                      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, ?, ?, ?, ?)`)
      .bind(matchId, game.id, JSON.stringify(ids), JSON.stringify(state), s.status, s.turn, JSON.stringify(s.winners), now, viewer.id, now, viewer.id).run();
    const created = matchFromRow(hub, await db.prepare("SELECT * FROM play_matches WHERE id = ?").bind(matchId).first());
    await notify(env, db, origin, null, created, viewer.id, opts);
    return json({ match: created });
  }

  if (!ID_RE.test(id)) return json({ error: "No such game" }, 404);
  const row = await db.prepare("SELECT * FROM play_matches WHERE id = ?").bind(id).first();
  if (!row) return json({ error: "No such game" }, 404);
  const match = matchFromRow(hub, row);

  if (!action) {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    return json({ match, yours: await waitingOn(db, viewer.id) });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!isFamily(viewer)) return json({ error: "Only the family can play" }, 403);

  if (action === "picture") {
    // A form on another site can't set this header, so it can't send a picture with the browser's sign-in.
    if (request.headers.get("X-Hub-Upload") !== "1") return json({ error: "Send the picture with X-Hub-Upload: 1" }, 400);
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!PICTURE_TYPES.test(type)) return json({ error: "Send the board as a PNG or JPEG" }, 415);
    if (!env.HUB_DATA) return json({ error: "HUB_DATA KV binding not configured" }, 503);
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_PICTURE) return json({ error: `Send a picture of at most ${MAX_PICTURE / 1024 / 1024} MB` }, 413);
    // The picture is of one version of the board; a picture of an older one is ignored.
    const of = Number(request.headers.get("X-Match-Version") || match.version);
    if (of !== match.version) return json({ match });
    await env.HUB_DATA.put(pictureKey(id), bytes, { metadata: { type } });
    const tag = `${match.version}-${now.toString(36)}`;
    await db.prepare("UPDATE play_matches SET picture = ? WHERE id = ? AND version = ?").bind(tag, id, match.version).run();
    return json({ match: { ...match, picture: tag } });
  }

  if (match.status !== "playing") return json({ error: "This game is over", match }, 409);

  if (action === "stop") {
    await db.prepare("UPDATE play_matches SET status = 'stopped', turn = NULL, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ?")
      .bind(now, viewer.id, id).run();
    return json({ match: matchFromRow(hub, await db.prepare("SELECT * FROM play_matches WHERE id = ?").bind(id).first()), yours: await waitingOn(db, viewer.id) });
  }

  // action === "move"
  const game = gameById(match.game);
  if (!game) return json({ error: `This hub doesn't have ${match.game} any more` }, 409);
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: "Body is not valid JSON" }, 400);
  if (body.version !== match.version) return json({ error: "Someone moved first. Here's the board now", match }, 409);
  const problem = game.check(match.state, body.move);
  if (problem) return json({ error: problem, match }, 400);
  const state = game.apply(match.state, body.move);
  const ids = match.players.map(p => p.id);
  const s = standing(game, state, ids);
  const done = await db.prepare(`UPDATE play_matches SET state = ?, status = ?, turn = ?, winners = ?, version = version + 1, moves = moves + 1,
                                   updated_at = ?, updated_by = ? WHERE id = ? AND version = ?`)
    .bind(JSON.stringify(state), s.status, s.turn, JSON.stringify(s.winners), now, viewer.id, id, match.version).run();
  const after = matchFromRow(hub, await db.prepare("SELECT * FROM play_matches WHERE id = ?").bind(id).first());
  if (!done.meta?.changes) return json({ error: "Someone moved first. Here's the board now", match: after }, 409);
  await notify(env, db, origin, match, after, viewer.id, opts);
  return json({ match: after, yours: await waitingOn(db, viewer.id) });
}
