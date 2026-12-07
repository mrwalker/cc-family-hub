/**
 * Screenshots (or other pictures) a family member sends from a game's app, for whatever
 * reads them for that game (docs/games.md#sending-screenshots). The picture waits in
 * HUB_DATA (KV) under upload:<id>, with a row in D1 (game_uploads); the publisher's machine
 * fetches the waiting ones and marks them taken, which deletes the picture. Pictures nobody
 * takes expire after 30 days.
 *
 * The page (signed in, family members only):
 *   GET  /api/household/games/:game/uploads   → { viewer: { id, name, role }, uploads: [your last 30 days] }
 *   POST /api/household/games/:game/uploads   the picture's bytes; Content-Type image/…,
 *                                              X-Hub-Upload: 1, X-File-Name: <name> (optional)
 *
 * The publisher (Authorization: Bearer <PUBLISH_TOKEN>):
 *   GET  /api/data/uploads?game=               → { uploads: [waiting] }
 *   GET  /api/data/uploads/:id                 → the picture
 *   POST /api/data/uploads/:id/taken           → { ok } (deletes the picture; the row stays)
 */

import { json } from "./util.js";

export const MAX_UPLOAD = 15 * 1024 * 1024;
const PER_DAY = 200;
const KEEP_S = 30 * 86_400;
const TYPES = /^image\/(png|jpeg|heic|heif|webp|gif)$/;
const GAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ID_RE = /^u-[a-z0-9]{8,40}$/;
const blob = id => `upload:${id}`;

const row = r => ({ id: r.id, game: r.game, member: r.member, name: r.name, type: r.type, size: r.size, status: r.status,
  at: new Date(r.created_at).toISOString(), takenAt: r.taken_at ? new Date(r.taken_at).toISOString() : null });

/** The games a family has published (their ids), so uploads go only to a real game. */
async function gameIds(env) {
  const data = env.HUB_DATA ? await env.HUB_DATA.get("data:games", "json") : null;
  return new Set((Array.isArray(data?.games) ? data.games : []).map(g => g?.id).filter(Boolean));
}

const nameOf = (hub, viewer) => hub.members.find(m => m.id === viewer.id)?.name ?? viewer.id;

/** The page's side. Returns a Response, or null when the path isn't an upload path. */
export async function handlePageUploads(request, env, hub, db, who, path, now) {
  const m = path.match(/^\/games\/([^/]+)\/uploads$/);
  if (!m) return null;
  const game = m[1];
  if (!who.viewer) return json({ error: who.problem }, hub.access ? 403 : 503);
  const viewer = who.viewer;
  if (viewer.role !== "adult" && viewer.role !== "child") return json({ error: "Only the family can send pictures to a game" }, 403);
  if (!GAME_RE.test(game) || !(await gameIds(env)).has(game)) return json({ error: `No game "${game}" on this hub` }, 404);

  const mine = async () => (await db.prepare(`SELECT * FROM game_uploads WHERE game = ? AND member = ? AND created_at > ? ORDER BY created_at DESC LIMIT 200`)
    .bind(game, viewer.id, now - KEEP_S * 1000).all()).results.map(row);
  const answer = async () => json({ viewer: { id: viewer.id, name: nameOf(hub, viewer), role: viewer.role }, uploads: await mine() });

  if (request.method === "GET") return answer();
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  // A form on another site can't set this header, so it can't send a picture with the browser's sign-in.
  if (request.headers.get("X-Hub-Upload") !== "1") return json({ error: "Send the picture with X-Hub-Upload: 1" }, 400);
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!TYPES.test(type)) return json({ error: "Send a picture (PNG, JPEG, HEIC, WebP or GIF)" }, 415);
  if (!env.HUB_DATA) return json({ error: "HUB_DATA KV binding not configured" }, 503);
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > MAX_UPLOAD) return json({ error: `That picture is over ${MAX_UPLOAD / 1024 / 1024} MB` }, 413);
  const bytes = await request.arrayBuffer();
  if (!bytes.byteLength) return json({ error: "That picture is empty" }, 400);
  if (bytes.byteLength > MAX_UPLOAD) return json({ error: `That picture is over ${MAX_UPLOAD / 1024 / 1024} MB` }, 413);
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM game_uploads WHERE member = ? AND created_at > ?").bind(viewer.id, now - 86_400_000).first();
  if (n >= PER_DAY) return json({ error: "That's a lot of pictures today. Try again tomorrow" }, 429);

  const name = (request.headers.get("X-File-Name") || "").replace(/[^\w .()-]/g, "").trim().slice(0, 80) || "picture";
  const id = `u-${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  await env.HUB_DATA.put(blob(id), bytes, { expirationTtl: KEEP_S, metadata: { type } });
  await db.prepare(`INSERT INTO game_uploads (id, game, member, name, type, size, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?)`)
    .bind(id, game, viewer.id, name, type, bytes.byteLength, now).run();
  return answer();
}

/** The publisher's side, under /api/data/uploads. Returns a Response, or null when the path isn't ours. */
export async function handlePublisherUploads(request, env, path, now, { authorized, db }) {
  const m = path.match(/^\/api\/data\/uploads(?:\/([^/]+)(\/taken)?)?$/);
  if (!m) return null;
  if (!authorized) return json({ error: "Missing or wrong publish token (Authorization: Bearer …)" }, 401);
  if (!db) return json({ error: "Uploads need the household database (HUB_DB)" }, 503);
  if (!env.HUB_DATA) return json({ error: "HUB_DATA KV binding not configured" }, 503);
  const [, id, taken] = m;

  if (!id) {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    const game = new URL(request.url).searchParams.get("game");
    const { results } = await db.prepare(`SELECT * FROM game_uploads WHERE status = 'waiting' AND created_at > ? ${game ? "AND game = ?" : ""} ORDER BY created_at LIMIT 500`)
      .bind(...[now - KEEP_S * 1000, ...(game ? [game] : [])]).all();
    return json({ uploads: results.map(row) });
  }
  if (!ID_RE.test(id)) return json({ error: "No such upload" }, 404);
  const r = await db.prepare("SELECT * FROM game_uploads WHERE id = ?").bind(id).first();
  if (!r) return json({ error: "No such upload" }, 404);

  if (taken) {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    await env.HUB_DATA.delete(blob(id));
    if (r.status !== "taken") await db.prepare("UPDATE game_uploads SET status = 'taken', taken_at = ? WHERE id = ?").bind(now, id).run();
    return json({ ok: true });
  }
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const bytes = await env.HUB_DATA.get(blob(id), "arrayBuffer");
  if (bytes == null) return json({ error: r.status === "taken" ? "Already taken" : "The picture has expired" }, 410);
  return new Response(bytes, { headers: { "Content-Type": r.type, "Cache-Control": "private, no-store" } });
}
