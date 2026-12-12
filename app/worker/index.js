/**
 * Family Hub Worker
 *
 * A family's hub repo wraps this with its own config:
 *
 *   import { createHub } from "homestream/app/worker/index.js";
 *   import config from "./.generated/hub-config.json";   // built by homestream/app/build.mjs
 *   export default createHub(config);
 *
 * Routes:
 *   GET /api/stream?view=…&output=…  — the stream: cards for every screen (stream.js)
 *   GET /api/stream/image/:card      — a card's photo
 *   /api/page/stream…                — the same, for the hub page. Screens' service tokens
 *                                      get their own Access application on /api/stream,
 *                                      and a browser signed in to the hub can't fetch
 *                                      through it, so the page has a path of its own.
 *   GET /api/events?days=N  — live Google Calendar events for every member (default 14 days)
 *   GET /api/config.js      — the page's share of the hub config (names, colors, trip apps)
 *   /api/data…              — published plan/family/strava data (see data-api.js)
 *   /api/grocery            — the shared grocery list (grocery.js), kept by the grocery app at /grocery/
 *   /api/household…         — household records: pets and their care (household.js)
 *   /api/agent…             — the family's assistant: scoped, logged changes (agent.js)
 *   /api/trip/:id/…         — trip app check-ins and packing lists
 *   /api/alexa…             — the family's Alexa skill and its photo links (alexa.js). Left
 *                             out of Access: the Worker checks Alexa's signature itself.
 *   All other paths         — static assets (the hub page, trip apps)
 *
 * Worker secrets (set via `wrangler secret put`):
 *   SA_CLIENT_EMAIL   — Google service account email
 *   SA_PRIVATE_KEY    — service account private key (full PEM string)
 *   API_TOKEN         — required as X-Api-Token on /api/events. The page gets it from
 *                       /api/config.js, so keep /api/config.js behind your auth (e.g.
 *                       Cloudflare Access) even if /api/events is excluded from it.
 *   PUBLISH_TOKEN     — bearer token the pipeline uses to PUT /api/data/:kind
 *   AGENT_TOKEN       — bearer token the family's assistant uses on /api/agent (optional)
 *   ALEXA_SKILL_ID    — the family's Alexa skill, for the Echo Show (optional; alexa.js)
 *
 * Bindings: ASSETS (static assets), HUB_DATA (KV, published data), TRIP_KV (KV, trip apps),
 *           HUB_DB (D1, household records; optional).
 */

import { handleDataApi } from "./data-api.js";
import { handleStream } from "./stream.js";
import { handleGrocery } from "./grocery.js";
import { handleHousehold } from "./household.js";
import { handleAgent } from "./agent.js";
import { handleAlexa } from "./alexa.js";
import { pageInbox, postInbox } from "./inbox.js";
import { identify } from "./access.js";
import { ensureSchema } from "./db/migrations.js";
import { isDemoWrite, demoRefusal, demoEvents } from "./demo.js";
import { albumSoon, photoFromAlbum, warmAlbums } from "./photos.js";
import { warmBirds } from "./birds.js";
import { tripAlbumLink, tripAlbumLinks } from "./trip-records.js";
import { serviceAccountToken, SCOPES } from "./google.js";

// Widgets refresh often and every phone asks separately; one Google fetch per
// window serves them all.
const EVENTS_CACHE_SECONDS = 300;

const STREAM_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "CF-Access-Client-Id, CF-Access-Client-Secret",
  "Access-Control-Max-Age": "86400",
};


/** Builds the Worker for one family's config (the JSON written by app/build.mjs). */
export function createHub(config) {
  const hub = {
    title: config.title,
    timezone: config.timezone,
    locale: config.locale || "en-US",
    members: config.members,
    tripApps: config.tripApps,
    // How the Worker checks a sign-in before a household write (access.js).
    access: config.access ?? null,
    // The Google Calendar that booked household appointments go on (household-calendar.js).
    householdCalendar: config.householdCalendar ?? null,
    photosAlbum: config.photos?.icloudAlbum ?? null,
    // Which house each Bird Buddy feeder is at: feeder name → house name (birds.js placeFor).
    birdFeeders: config.birdBuddy?.feeders ?? null,
    // The family's assistant: which channel may touch what, and who's who there (agent.js).
    agent: config.agent ?? null,
    // A public, read-only showcase: fixture calendar, one viewer, no writes (demo.js).
    demo: config.demo === true,
    // What was built and when, for the health check.
    build: config.build ?? null,
    // The stream's settings: the family's default, and each output's overrides.
    stream: config.stream ?? {},
    outputs: config.outputs ?? {},
    // Trips that have an app, and who can score on each (family members plus
    // the trip's guests). Unknown trip ids 404.
    tripMembers: Object.fromEntries(config.tripApps.map(t => [t.appId, new Set(t.players)])),
    // Sign-in email → player, so a trip app can pick the right player automatically.
    // Guests' emails are only used for this; their calendars are never fetched.
    emailToMember: Object.fromEntries([
      ...config.members.flatMap(m => m.emails.map(e => [e, m.id])),
      ...config.guests.filter(g => g.email).map(g => [g.email, g.id]),
    ]),
    // The page's share of the config: no emails or calendar ids.
    pageConfig: {
      title: config.title,
      timezone: config.timezone,
      members: config.members.map(({ id, name, color }) => ({ id, name, color })),
      tripApps: Object.fromEntries(config.tripApps.map(t => [t.trip, t.path])),
      groceryEmailUrl: config.groceryEmailUrl ?? null,
      demo: config.demo === true,
    },
  };
  return {
    fetch: (request, env, ectx) => route(request, env, hub, ectx),
    // The cron trigger (wrangler.jsonc "triggers"): loads the photo albums that take
    // iCloud too long to list while a screen waits (photos.js warmAlbums), and keeps
    // the Bird Buddy feeder's birds fresh (birds.js warmBirds).
    scheduled: (event, env, ectx) => ectx.waitUntil(Promise.all([
      warmPhotoAlbums(env, hub),
      warmBirds(env).then(line => line && console.log(line)),
    ])),
  };
}

async function warmPhotoAlbums(env, hub) {
  const links = [hub.photosAlbum, ...(await tripAlbumLinks(env).catch(() => []))].filter(Boolean);
  const result = await warmAlbums(env, links);
  console.log(`Photo albums: ${result.albums} in all, ${result.due} due; loaded ${result.done.length}${result.done.length ? ` (${result.done.join("; ")})` : ""}${result.failed.length ? `; failed: ${result.failed.join("; ")}` : ""}`);
}

async function route(request, env, hub, ectx = null) {
  const waitUntil = ectx?.waitUntil ? p => ectx.waitUntil(p) : null;
  const url = new URL(request.url);

  if (hub.demo && isDemoWrite(request, url)) return demoRefusal();

  if (url.pathname === "/api/events") {
    return handleEvents(request, env, hub);
  }

  const streamPath = url.pathname.match(/^(\/api(?:\/page)?\/stream)(\/.*)?$/);
  if (streamPath) {
    // TV apps (app/tizen) run from their own origin and send the service token as
    // headers, so the stream answers cross-origin requests. It's read-only, and
    // Cloudflare Access still requires the token.
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: STREAM_CORS });
    const res = await handleStream(request, env, hub, days => cachedEvents(env, hub, days), streamPath[2] ?? "", streamPath[1], waitUntil);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(STREAM_CORS)) out.headers.set(k, v);
    return out;
  }

  const alexa = url.pathname.match(/^\/api\/alexa(\/.*)?$/);
  if (alexa) {
    // The Echo Show draws the same stream as every other screen.
    const streamFor = req => handleStream(req, env, hub, days => cachedEvents(env, hub, days), new URL(req.url).pathname.replace(/^\/api\/stream/, ""), "/api/stream", waitUntil);
    return handleAlexa(request, env, alexa[1] ?? "", streamFor);
  }

  if (url.pathname === "/api/grocery") {
    return handleGrocery(request, env, hub);
  }

  const household = url.pathname.match(/^\/api\/household(\/.*)?$/);
  if (household) {
    return handleHousehold(request, env, hub, household[1] ?? "", { waitUntil });
  }

  const agent = url.pathname.match(/^\/api\/agent(\/.*)?$/);
  if (agent) {
    return handleAgent(request, env, hub, agent[1] ?? "", { loadRange: (from, to) => eventsBetween(env, hub, from, to) });
  }

  if (url.pathname === "/api/config.js") {
    const page = { ...hub.pageConfig, eventsToken: env.API_TOKEN ?? null, household: !!env.HUB_DB, assistant: env.HUB_DB && hub.agent ? hub.agent.name : null };
    return new Response(`window.HUB_CONFIG = ${JSON.stringify(page).replace(/<\//g, "<\\/")};\n`, {
      headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  }

  if (url.pathname.startsWith("/api/data")) {
    const res = await handleDataApi(request, env);
    if (res) return res;
  }

  const tripMatch = url.pathname.match(/^\/api\/trip\/([a-z0-9-]{1,40})\/checkins$/);
  if (tripMatch) {
    return handleTripCheckins(request, env, hub, tripMatch[1]);
  }

  const inboxMatch = url.pathname.match(/^\/api\/trip\/([a-z0-9-]{1,40})\/inbox$/);
  if (inboxMatch) {
    return handleTripInbox(request, env, hub, inboxMatch[1]);
  }

  const packMatch = url.pathname.match(/^\/api\/trip\/([a-z0-9-]{1,40})\/packing$/);
  if (packMatch) {
    return handleTripPacking(request, env, hub, packMatch[1]);
  }

  const photosMatch = url.pathname.match(/^\/api\/trip\/([a-z0-9-]{1,40})\/photos(?:\/([^/]+))?$/);
  if (photosMatch) {
    return handleTripPhotos(request, env, hub, photosMatch[1], photosMatch[2] ?? null, waitUntil);
  }

  // /<trip> (and /grocery) → with a slash, so relative asset paths and the service worker scope resolve
  if (url.pathname === "/grocery") return Response.redirect(`${url.origin}/grocery/`, 301);
  const app = hub.tripApps.find(t => t.path === `${url.pathname}/`);
  if (app) {
    return Response.redirect(`${url.origin}${app.path}`, 301);
  }

  // Fall through to static assets (the hub page, trip apps, etc.)
  return env.ASSETS.fetch(request);
}

// ─── Event handler ────────────────────────────────────────────────────────────

async function handleEvents(request, env, hub) {
  // Auth check
  if (request.headers.get("X-Api-Token") !== env.API_TOKEN) {
    return new Response("Unauthorized", { status: 401 });
  }

  const url  = new URL(request.url);
  const days = Math.min(parseInt(url.searchParams.get("days") ?? "14"), 90);

  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + days * 86_400_000).toISOString();

  try {
    const events = hub.demo ? await demoEvents(env, hub, days)
      : await fetchAllEvents(await serviceAccountToken(env, SCOPES.calendarRead), hub.members, timeMin, timeMax);
    return jsonResponse({ generatedAt: new Date().toISOString(), events });
  } catch (err) {
    console.error("Calendar fetch error:", err.message);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }
}

/** Live events for the next `days` days, cached briefly at the edge. */
async function cachedEvents(env, hub, days) {
  if (hub.demo) return demoEvents(env, hub, days);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://family-hub.internal/events?days=${days}`);
  const hit = cache && (await cache.match(key));
  if (hit) return hit.json();

  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + days * 86_400_000).toISOString();
  const token = await serviceAccountToken(env, SCOPES.calendarRead);
  const events = await fetchAllEvents(token, hub.members, timeMin, timeMax);
  if (cache) {
    await cache.put(key, new Response(JSON.stringify(events), {
      headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${EVENTS_CACHE_SECONDS}` },
    }));
  }
  return events;
}

// ─── Calendar fetching ────────────────────────────────────────────────────────

/**
 * Every member's events (and the household calendar's) between two times, for the
 * assistant (agent.js). An event on several calendars comes once, with everyone's ids.
 */
async function eventsBetween(env, hub, timeMin, timeMax) {
  const token = await serviceAccountToken(env, SCOPES.calendarRead);
  const sources = hub.householdCalendar ? [...hub.members, { id: "household", calendars: [hub.householdCalendar] }] : hub.members;
  const byId = new Map();
  for (const e of await fetchAllEvents(token, sources, timeMin, timeMax)) {
    const seen = byId.get(e.id);
    if (seen) { if (!seen.memberIds.includes(e.memberId)) seen.memberIds.push(e.memberId); }
    else byId.set(e.id, { ...e, memberIds: [e.memberId] });
  }
  return [...byId.values()];
}

async function fetchAllEvents(accessToken, members, timeMin, timeMax) {
  const allEvents = [];

  for (const { id: memberId, calendars } of members) {
    for (const calendarId of calendars) {
      try {
        const events = await fetchCalendarEvents(accessToken, calendarId, timeMin, timeMax);
        for (const e of events) {
          e.memberId = memberId;
        }
        allEvents.push(...events);
      } catch (err) {
        // Log and continue — one bad calendar shouldn't break the whole response
        console.error(`Failed to fetch ${calendarId} for ${memberId}: ${err.message}`);
      }
    }
  }

  return allEvents;
}

async function fetchCalendarEvents(accessToken, calendarId, timeMin, timeMax) {
  const params = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
  });

  const resp = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Calendar API ${resp.status} for ${calendarId}: ${body.slice(0, 200)}`);
  }

  const data = await resp.json();
  return (data.items ?? []).map((item) => mapEvent(item, calendarId));
}

function mapEvent(item, calendarId) {
  const allDay = Boolean(item.start?.date && !item.start?.dateTime);

  // RSVP status: attendee marked `self` is the calendar owner. An event is
  // "declined" when that attendee's responseStatus is declined, or when the
  // organizer cancelled it. Used to render declined meetings struck/dimmed.
  const attendees = Array.isArray(item.attendees) ? item.attendees : [];
  const selfAttendee = attendees.find(a => a.self === true);
  const declined =
    item.status === "cancelled" ||
    (selfAttendee && selfAttendee.responseStatus === "declined");

  const event = {
    id:       `google-calendar:${item.id}`,
    title:    item.summary ?? "(No title)",
    startAt:  item.start?.dateTime ?? item.start?.date ?? "",
    endAt:    item.end?.dateTime   ?? item.end?.date   ?? "",
    allDay,
    calendarId,
    declined: !!declined,
  };
  if (item.location) {
    event.location = item.location.replace(/<[^>]+>/g, "").slice(0, 120);
  }
  return event;
}

// ─── Trip quest check-ins (vacation leaderboard) ─────────────────────────────
//
// Each check-in is its own KV key, with the data in key metadata, so one
// list() call returns the whole leaderboard and concurrent writes from
// different phones never clobber each other.
//
//   GET  /api/trip/:tripId/checkins → { checkins: [...], viewer, serverTime }
//   POST /api/trip/:tripId/checkins   { upserts: [{id, member, quest, ts, note?}], deletes: [id] }
//
// Gated by Cloudflare Access like the rest of the site (not excluded like
// /api/events). Requires the TRIP_KV binding in wrangler.jsonc.

async function handleTripCheckins(request, env, hub, tripId) {
  const members = hub.tripMembers[tripId];
  if (!members) return jsonResponse({ error: "Unknown trip" }, 404);
  if (!env.TRIP_KV) {
    return jsonResponse({ error: "TRIP_KV binding not configured" }, 503);
  }
  const prefix = `trip:${tripId}:ci:`;

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ error: "Bad JSON" }, 400); }

    const upserts = Array.isArray(body.upserts) ? body.upserts.slice(0, 200) : [];
    const deletes = Array.isArray(body.deletes) ? body.deletes.slice(0, 200) : [];
    const writes = [];

    for (const c of upserts) {
      const clean = cleanCheckin(c, members);
      if (clean) writes.push(env.TRIP_KV.put(prefix + clean.id, "1", { metadata: clean }));
    }
    for (const id of deletes) {
      if (isValidId(id)) writes.push(env.TRIP_KV.delete(prefix + id));
    }
    await Promise.all(writes);
  } else if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }

  const checkins = [];
  let cursor;
  do {
    const page = await env.TRIP_KV.list({ prefix, cursor });
    for (const k of page.keys) if (k.metadata) checkins.push(k.metadata);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  const email = (request.headers.get("Cf-Access-Authenticated-User-Email") || "").toLowerCase();
  return jsonResponse({
    checkins,
    viewer: hub.emailToMember[email] ?? null,
    serverTime: Date.now(),
  });
}

// Packing checklists: one KV key per member, newest `ts` wins.
//   GET  /api/trip/:tripId/packing → { lists: { member: { checked: [...], ts } } }
//   POST /api/trip/:tripId/packing   { lists: { member: { checked: [...], ts } } }
async function handleTripPacking(request, env, hub, tripId) {
  const tripMembers = hub.tripMembers[tripId];
  if (!tripMembers) return jsonResponse({ error: "Unknown trip" }, 404);
  if (!env.TRIP_KV) {
    return jsonResponse({ error: "TRIP_KV binding not configured" }, 503);
  }
  const key = m => `trip:${tripId}:pack:${m}`;
  const members = [...tripMembers];
  const current = Object.fromEntries(await Promise.all(
    members.map(async m => [m, await env.TRIP_KV.get(key(m), "json")])
  ));

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ error: "Bad JSON" }, 400); }
    const writes = [];
    for (const [m, list] of Object.entries(body.lists || {})) {
      if (!tripMembers.has(m) || !list || !Array.isArray(list.checked)) continue;
      const ts = Number(list.ts);
      if (!Number.isFinite(ts) || (current[m] && current[m].ts >= ts)) continue;
      const checked = list.checked
        .filter(x => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x))
        .slice(0, 300);
      current[m] = { checked, ts };
      writes.push(env.TRIP_KV.put(key(m), JSON.stringify(current[m])));
    }
    await Promise.all(writes);
  } else if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }

  const lists = {};
  for (const m of members) if (current[m]) lists[m] = current[m];
  return jsonResponse({ lists });
}

// Questions for the assistant about this trip (inbox.js): the signed-in family member or
// the trip's guest, never the player the app was told it is.
//   GET  /api/trip/:tripId/inbox → { scopes, threads, notes, name }
//   POST /api/trip/:tripId/inbox   { id, body, threadId? }
async function handleTripInbox(request, env, hub, appId) {
  const app = hub.tripApps.find(a => a.appId === appId);
  if (!app) return jsonResponse({ error: "Unknown trip" }, 404);
  if (!env.HUB_DB || !hub.agent) return jsonResponse({ error: "The assistant isn't set up on this hub" }, 404);
  await ensureSchema(env.HUB_DB);
  const who = await identify(request, env, hub);
  if (!who.viewer) return jsonResponse({ error: who.problem }, 403);
  const only = `trip:${app.trip}`;
  if (request.method === "POST") {
    if (!/^application\/json\b/i.test(request.headers.get("Content-Type") || "")) return jsonResponse({ error: "Send JSON" }, 415);
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ error: "Bad JSON" }, 400); }
    const refused = await postInbox(env.HUB_DB, hub, who.viewer, body, Date.now(), { only });
    if (refused) return refused;
  } else if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }
  return jsonResponse(await pageInbox(env.HUB_DB, hub, who.viewer, Date.now(), { only }));
}

// Photos from the trip's shared album, newest first, for the app's Photos tab. The album
// link itself stays here. During a trip people keep adding photos, so a list older than
// TRIP_PHOTOS_AGE_MS is read from iCloud again.
//   GET /api/trip/:tripId/photos                → { album: false } without an album link, else
//                                                 { album: true, photos: [{ id, takenAt }] | null }
//                                                 (null: still loading, or `error`)
//   GET /api/trip/:tripId/photos/:id[?size=thumb] → the photo
const TRIP_PHOTOS_AGE_MS = 10 * 60_000;

async function handleTripPhotos(request, env, hub, appId, photoId, waitUntil) {
  const app = hub.tripApps.find(a => a.appId === appId);
  if (!app) return jsonResponse({ error: "Unknown trip" }, 404);
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
  const link = app.trip ? await tripAlbumLink(env, app.trip) : null;
  if (photoId) {
    if (!link) return jsonResponse({ error: "This trip has no album" }, 404);
    let id;
    try { id = decodeURIComponent(photoId); } catch { return jsonResponse({ error: "No such photo" }, 404); }
    try {
      return await photoFromAlbum(link, id, env, { thumb: new URL(request.url).searchParams.get("size") === "thumb" });
    } catch (err) {
      return jsonResponse({ error: err.message }, 502);
    }
  }
  if (!link) return jsonResponse({ album: false });
  try {
    const photos = await albumSoon(env, link, { waitUntil, maxAgeMs: TRIP_PHOTOS_AGE_MS });
    return jsonResponse({ album: true, photos: photos && photos.map(({ id, takenAt }) => ({ id, takenAt })) });
  } catch (err) {
    console.error(`Album for ${app.trip}: ${err.message}`);
    return jsonResponse({ album: true, photos: null, error: "unreadable" });
  }
}

function isValidId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{6,40}$/.test(id);
}

// KV metadata is capped at 1024 bytes, so keep each check-in compact.
function cleanCheckin(c, members) {
  if (!c || !isValidId(c.id)) return null;
  if (!members.has(c.member)) return null;
  if (typeof c.quest !== "string" || !/^[a-z0-9-]{1,40}$/.test(c.quest)) return null;
  const ts = Number(c.ts);
  if (!Number.isFinite(ts)) return null;
  const out = { id: c.id, member: c.member, quest: c.quest, ts };
  if (typeof c.note === "string" && c.note.trim()) out.note = c.note.trim().slice(0, 140);
  return out;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
