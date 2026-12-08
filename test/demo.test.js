// Demo mode (app/worker/demo.js): a hub anyone can look at and nobody can change, with a
// fixture calendar placed relative to today.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleDataApi } from "../app/worker/data-api.js";
import { demoEvents, zoned } from "../app/worker/demo.js";
import { identify } from "../app/worker/access.js";
import { createHub } from "../app/worker/index.js";
import { memoryKV, HUB } from "./helpers.js";

const NOW = new Date("2027-06-21T19:00:00Z");   // a Monday; 12:00 in Los Angeles
const put = (env, body) => handleDataApi(new Request("https://hub.example.com/api/data/events", {
  method: "PUT", headers: { Authorization: "Bearer t" }, body: JSON.stringify(body),
}), env);

test("fixture events are validated on publish, field by field", async () => {
  const env = { HUB_DATA: memoryKV(), PUBLISH_TOKEN: "t" };
  const bad = await put(env, { events: [{ title: "", members: [], day: 1.5, time: "3pm", minutes: 0 }] });
  assert.equal(bad.status, 400);
  const { errors } = await bad.json();
  assert.deepEqual(errors.map(e => e.split(":")[0]), ["events.events[0].title", "events.events[0].members", "events.events[0].day", "events.events[0].time", "events.events[0].minutes"]);
  const ok = await put(env, { events: [{ title: "Soccer", members: ["sam"], day: 0, time: "15:20", minutes: 70 }, { title: "No school", members: ["sam"], day: 3 }] });
  assert.equal(ok.status, 200);
});

test("a local time becomes an instant with the family's offset, through daylight saving", () => {
  assert.equal(zoned("2027-06-21", "15:20", "America/Los_Angeles"), "2027-06-21T15:20:00-07:00");
  assert.equal(zoned("2027-01-21", "09:00", "America/Los_Angeles"), "2027-01-21T09:00:00-08:00");
  assert.equal(zoned("2027-06-21", "23:30", "Europe/Paris"), "2027-06-21T23:30:00+02:00");
});

test("events land on today and the days after it, one per member, shaped like Google's", async () => {
  const env = { HUB_DATA: memoryKV({ "data:events": { events: [
    { title: "Soccer", members: ["sam"], day: 0, time: "15:20", minutes: 70, location: "Field 4" },
    { title: "Date night", members: ["alex", "jordan"], day: 2, time: "19:00" },
    { title: "No school", members: ["sam"], day: 3 },
    { title: "Too far", members: ["sam"], day: 40 },
  ] } }) };
  const events = await demoEvents(env, HUB, 14, NOW);
  assert.deepEqual(events.map(e => [e.id, e.memberId, e.startAt, e.endAt, e.allDay]), [
    ["demo:0", "sam", "2027-06-21T15:20:00-07:00", "2027-06-21T16:30:00-07:00", false],
    ["demo:1", "alex", "2027-06-23T19:00:00-07:00", "2027-06-23T20:00:00-07:00", false],
    ["demo:1", "jordan", "2027-06-23T19:00:00-07:00", "2027-06-23T20:00:00-07:00", false],
    ["demo:2", "sam", "2027-06-24", "2027-06-25", true],
  ]);
  assert.equal(events[0].location, "Field 4");
  assert.equal(events[0].calendarId, "demo");
  assert.equal((await demoEvents({ HUB_DATA: memoryKV() }, HUB, 14, NOW)).length, 0, "nothing published, nothing shown");
});

test("a demo hub shows every visitor one member, even through Cloudflare's edge", async () => {
  const edge = new Request("https://hub.example.com/api/household", { headers: { "CF-Ray": "abc" } });
  const first = await identify(edge, {}, { ...HUB, demo: true });
  assert.deepEqual(first.viewer, { id: "alex", name: "Alex", role: "adult" });
  const chosen = await identify(edge, { DEMO_MEMBER: "sam" }, { ...HUB, demo: true });
  assert.equal(chosen.viewer.id, "sam");
  const real = await identify(edge, { DEMO_MEMBER: "sam" }, { ...HUB, demo: false });
  assert.equal(real.viewer, null, "a family hub ignores DEMO_MEMBER");
});

test("a demo hub refuses writes and says so, but still takes what the pipeline publishes", async () => {
  const hub = createHub({ ...HUB, guests: [], tripApps: [], demo: true });
  const env = { HUB_DATA: memoryKV(), PUBLISH_TOKEN: "t", API_TOKEN: "a" };
  const post = (path, body) => hub.fetch(new Request(`https://hub.example.com${path}`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Ray": "x" }, body: JSON.stringify(body) }), env);
  for (const path of ["/api/grocery", "/api/household/pets", "/api/household/chores/1/done", "/api/trip/beach/checkins", "/api/household/inbox"]) {
    const res = await post(path, {});
    assert.equal(res.status, 403, path);
    const body = await res.json();
    assert.equal(body.demo, true);
    assert.match(body.error, /demo/i);
  }
  const published = await hub.fetch(new Request("https://hub.example.com/api/data/events", {
    method: "PUT", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ events: [{ title: "Soccer", members: ["sam"], day: 0, time: "15:20" }] }),
  }), env);
  assert.equal(published.status, 200);
  const picks = await hub.fetch(new Request("https://hub.example.com/api/household/movies/picks", { method: "POST", headers: { "Content-Type": "application/json", "CF-Ray": "x" }, body: "{}" }), env);
  assert.notEqual(picks.status, 403, "the pipeline's movie picks route checks its own token");

  const events = await hub.fetch(new Request("https://hub.example.com/api/events?days=7", { headers: { "X-Api-Token": "a" } }), env);
  assert.equal(events.status, 200);
  const { events: list } = await events.json();
  assert.equal(list.length, 1);
  assert.equal(list[0].title, "Soccer");
  assert.match(list[0].startAt, /T15:20:00-0[78]:00$/);

  const config = await (await hub.fetch(new Request("https://hub.example.com/api/config.js"), env)).text();
  assert.match(config, /"demo":true/);
  const reads = await hub.fetch(new Request("https://hub.example.com/api/grocery"), env);
  assert.equal(reads.status, 200, "reads go through");
});

test("a family hub is untouched: writes reach their handlers and the calendar is Google's", async () => {
  const hub = createHub({ ...HUB, guests: [], tripApps: [] });
  const env = { HUB_DATA: memoryKV(), API_TOKEN: "a" };
  const res = await hub.fetch(new Request("https://hub.example.com/api/grocery", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), env);
  assert.notEqual(res.status, 403);
  const events = await hub.fetch(new Request("https://hub.example.com/api/events", { headers: { "X-Api-Token": "a" } }), env);
  assert.equal(events.status, 502, "no service account: the calendar fails, as before");
});
