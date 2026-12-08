/**
 * Demo mode: a hub anyone can look at and nobody can change.
 *
 * With `hub.demo: true` in family.yaml, the Worker:
 *
 *   - refuses every write with 403 and `{ error, demo: true }`, so the pages can say
 *     "this is the demo" instead of "sign in". Publishing (PUT /api/data/…, the movie
 *     picks) and the assistant's token-protected routes are left alone: they have their own keys.
 *   - answers for the calendar from a published `events` kind (data-api.js) instead of
 *     Google. Each fixture event says how many days from today it is, so the demo
 *     family's week always looks current.
 *   - treats every visitor as one member (DEMO_MEMBER, or the first adult), since
 *     there's no Cloudflare Access sign-in in front of a public demo.
 *
 * Fixture shape (workspace/demo-events.yaml, published by the pipeline):
 *
 *   events:
 *     - title: Soccer practice
 *       members: [sam]        # whose calendars it's on (a shared invite lists several)
 *       day: 0                # days from today; negative for one that started earlier
 *       time: "15:20"         # local time; leave out for an all-day event
 *       minutes: 70           # how long (default 60)
 *       location: Field 4
 */

import { json, ymd, addDays } from "./util.js";

export const DEMO_MESSAGE = "This is the demo hub, so nothing here can be changed. Make your own: https://github.com/mrwalker/cc-family-hub";

const READS = new Set(["GET", "HEAD", "OPTIONS"]);
// Writes that prove themselves with a token of their own (the pipeline's PUBLISH_TOKEN,
// the assistant's AGENT_TOKEN), which their handlers check. Everything else relies on
// the sign-in, which a demo doesn't have.
const TOKEN_ROUTES = [/^\/api\/data(\/|$)/, /^\/api\/agent(\/|$)/, /^\/api\/household\/movies\/picks$/];

/** True for a request the demo refuses: any write that isn't the publisher's or the assistant's. */
export function isDemoWrite(request, url) {
  if (READS.has(request.method)) return false;
  return !TOKEN_ROUTES.some(re => re.test(url.pathname));
}

export function demoRefusal() {
  return json({ error: DEMO_MESSAGE, demo: true }, 403);
}

/** The published fixture events, placed on the calendar relative to `now` in the family's timezone. */
export async function demoEvents(env, hub, days, now = new Date()) {
  const stored = env.HUB_DATA ? await env.HUB_DATA.get("data:events", "json") : null;
  const list = Array.isArray(stored?.events) ? stored.events : [];
  const today = ymd(now, hub.timezone);
  const out = [];
  list.forEach((e, n) => {
    if (e.day < -1 || e.day > days) return;
    const day = addDays(today, e.day);
    const allDay = !e.time;
    const startAt = allDay ? day : zoned(day, e.time, hub.timezone);
    const endAt = allDay ? addDays(day, 1) : zoned(day, plusMinutes(e.time, e.minutes ?? 60), hub.timezone, day);
    for (const memberId of e.members) {
      const event = { id: `demo:${n}`, title: e.title, startAt, endAt, allDay, calendarId: "demo", declined: false, memberId };
      if (e.location) event.location = e.location;
      out.push(event);
    }
  });
  return out;
}

/** "HH:MM" plus minutes, as "HH:MM" (past midnight it just keeps counting; see zoned). */
function plusMinutes(hm, minutes) {
  const [h, m] = hm.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** The instant `day` at `hm` in `tz`, as ISO 8601 with that zone's offset. */
export function zoned(day, hm, tz) {
  const [h, m] = hm.split(":").map(Number);
  const [y, mo, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, m);
  // Guess the offset at the wall time read as UTC, then correct it at the instant found.
  let utc = wall - offsetMinutes(new Date(wall), tz) * 60_000;
  utc = wall - offsetMinutes(new Date(utc), tz) * 60_000;
  return withOffset(new Date(utc), tz);
}

function withOffset(date, tz) {
  const off = offsetMinutes(date, tz);
  const sign = off < 0 ? "-" : "+";
  const abs = Math.abs(off);
  const parts = wallParts(date, tz);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

function wallParts(date, tz) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return Object.fromEntries(f.formatToParts(date).map(p => [p.type, p.value]));
}

/** Minutes east of UTC that `tz` is at `date`. */
function offsetMinutes(date, tz) {
  const p = wallParts(date, tz);
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUTC - date.getTime()) / 60_000);
}
