// The assistant's scheduled jobs (hub/assistant/), run the way a host runs them: the real
// `family-hub assistant …` command, against a stand-in hub and a stand-in agent (the
// `command` runner), so every step but the model's writing is checked.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(repo, "bin", "family-hub.mjs");
const LAKE = "C0LAKE0001", HOME = "C0HOME0001", OPS = "C0OPS00001";

const FAKE_AGENT = `
import fs from "node:fs";
const [mode, ...args] = process.argv.slice(2);
const get = n => args.includes(n) ? args[args.indexOf(n) + 1] : null;
if (mode === "ask") {
  const queue = JSON.parse(fs.readFileSync(process.env.FAKE_REPLIES, "utf8"));
  const reply = queue.length ? queue.shift() : "ok";
  fs.writeFileSync(process.env.FAKE_REPLIES, JSON.stringify(queue));
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ mode, agent: get("--agent"), session: get("--session"), deliver: get("--deliver"), prompt: fs.readFileSync(get("--prompt-file"), "utf8") }) + "\\n");
  process.stdout.write(reply);
} else {
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ mode, channel: get("--channel"), replyTo: get("--reply-to"), text: fs.readFileSync(get("--text-file"), "utf8") }) + "\\n");
  process.stdout.write("msg-" + fs.readFileSync(process.env.FAKE_LOG, "utf8").split("\\n").length);
}
`;

const FACTS = {
  trip: "lake-jul-2027", name: "Lake Week", destination: null, timezone: "America/Los_Angeles", start: "2027-01-03", end: "2027-01-07",
  phase: "before", days: 5, departNote: null, quickFacts: [], datesMismatch: null, schedule: null,
  unbooked: [{ date: "2027-01-04", title: "Canoe rental", flag: "Book two canoes" }], empty: [], packing: [],
  leaderboard: [], questsDone: 0, questsTotal: 0, recentChanges: [], record: { ideas: ["Bring bug spray"], restaurants: [], activities: [] },
};

/** A hub repo with an assistant, a stand-in hub (`routes`) and a stand-in agent (`replies`). */
async function setup({ routes = {}, replies = [], agent = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hub-assistant-"));
  const ws = join(dir, "workspace");
  mkdirSync(join(ws, "members"), { recursive: true });
  const family = yaml.load(readFileSync(join(repo, "workspace.example", "family.yaml"), "utf8"));
  family.inputs = {};
  family.outputs = {};
  family.hub.agent = {
    name: "Pip", runner: "command", chat: "slack",
    commands: { ask: [process.execPath, join(dir, "agent.mjs"), "ask"], post: [process.execPath, join(dir, "agent.mjs"), "post"] },
    channels: { [LAKE]: { trip: "lake-jul-2027", agent: "lake-planner" }, [HOME]: { scope: "household" }, [OPS]: { scope: "ops" } },
    ...agent,
  };
  writeFileSync(join(ws, "family.yaml"), yaml.dump(family));
  for (const m of family.members) {
    const src = join(repo, "workspace.example", "members", `${m.id}.yaml`);
    if (existsSync(src)) writeFileSync(join(ws, "members", `${m.id}.yaml`), readFileSync(src));
  }
  writeFileSync(join(dir, "agent.mjs"), FAKE_AGENT);
  writeFileSync(join(dir, "replies.json"), JSON.stringify(replies));
  writeFileSync(join(dir, "log.jsonl"), "");

  const requests = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", d => body += d).on("end", () => {
      const url = new URL(req.url, "http://hub");
      const r = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: body ? JSON.parse(body) : null };
      requests.push(r);
      const handler = routes[`${req.method} ${url.pathname}`];
      const [status, data] = handler ? handler(r) : [404, { error: "not here" }];
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    });
  });
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  const secrets = join(dir, "secrets");
  mkdirSync(secrets);
  writeFileSync(join(secrets, "secrets.yaml"), yaml.dump({ "hub-api": { url: `http://127.0.0.1:${server.address().port}`, publishToken: "p", agentToken: "a" } }));

  const run = (...args) => new Promise(ok => execFile(process.execPath, [CLI, "assistant", ...args], {
    cwd: dir, env: { ...process.env, HUB_WORKSPACE: ws, HUB_SECRETS_DIR: secrets, FAKE_REPLIES: join(dir, "replies.json"), FAKE_LOG: join(dir, "log.jsonl") },
    timeout: 120_000,
  }, (err, stdout, stderr) => ok({ code: err ? err.code ?? 1 : 0, stdout, stderr })));
  const calls = () => readFileSync(join(dir, "log.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
  return { dir, ws, run, calls, requests, close: () => server.close() };
}

test("a briefing that's due is written by the trip's own agent and posted in its channel", async () => {
  // 2026-12-14 is a Monday, 20 days out: a "month out" briefing.
  const h = await setup({ routes: { "GET /api/agent/facts/trip": () => [200, { ...FACTS, today: "2026-12-14", daysUntil: 20 }] } });
  try {
    const r = await h.run("briefing", "--channel", LAKE);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.trim(), "", "the command runner's quiet word is nothing");
    const [ask, ...rest] = h.calls();
    assert.equal(rest.length, 0);
    assert.equal(ask.agent, "lake-planner");
    assert.equal(ask.deliver, LAKE);
    assert.match(ask.prompt, /20 days to go/);
    assert.match(ask.prompt, /Book two canoes/);
    assert.match(ask.prompt, /\*bold\* with single asterisks/, "formatted for Slack");
    assert.ok(h.requests.every(q => q.query.channel === LAKE), "every hub read is in the trip's channel");
  } finally { h.close(); }
});

test("no briefing is due on an ordinary day, and the agent isn't woken", async () => {
  const h = await setup({ routes: { "GET /api/agent/facts/trip": () => [200, { ...FACTS, today: "2026-12-15", daysUntil: 19 }] } });
  try {
    const r = await h.run("briefing", "--channel", LAKE);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(h.calls().length, 0);
  } finally { h.close(); }
});

test("a briefing for Discord is formatted for Discord", async () => {
  const h = await setup({
    agent: { chat: "discord", channels: { "1180000000000000001": { trip: "lake-jul-2027" }, "1180000000000000002": { scope: "ops" } } },
    routes: { "GET /api/agent/facts/trip": () => [200, { ...FACTS, today: "2026-12-14", daysUntil: 20 }] },
  });
  try {
    const r = await h.run("briefing", "--channel", "1180000000000000001");
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(h.calls()[0].prompt, /\*\*bold\*\* with double asterisks/);
  } finally { h.close(); }
});

test("a question from the hub is posted in its channel, answered there, and handed back", async () => {
  const question = { id: "q1", thread: "t1", by: "Sam", body: "Can we add tacos to the list?", channel: HOME, scope: "household", scopeLabel: "home", via: "hub", earlier: [] };
  const h = await setup({
    replies: ["Added tacos to the grocery list."],
    routes: {
      "GET /api/agent/inbox": () => [200, { messages: [question] }],
      "POST /api/agent/inbox/claim": r => [200, { claimed: r.body.ids }],
      "POST /api/agent/inbox/q1/reply": () => [200, { ok: true }],
    },
  });
  try {
    const r = await h.run("inbox");
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const [asked, ask, answered] = h.calls();
    assert.equal(asked.mode, "post");
    assert.equal(asked.channel, HOME);
    assert.match(asked.text, /^\*Sam\* asked on the hub:\n> Can we add tacos/);
    assert.equal(ask.session, "hub-ask-t1");
    assert.match(ask.prompt, /--for "Sam"/);
    assert.equal(answered.channel, HOME);
    assert.equal(answered.replyTo, "msg-2", "the answer goes under the question");
    const reply = h.requests.find(q => q.path === "/api/agent/inbox/q1/reply");
    assert.equal(reply.body.body, "Added tacos to the grocery list.");
    assert.equal(reply.body.channel, OPS, "the inbox is worked from the ops channel");
  } finally { h.close(); }
});

test("an unanswered question is reported, so the scheduler posts it", async () => {
  const question = { id: "q2", thread: "t2", by: "Riley", body: "When do we leave?", channel: LAKE, scope: "trip:lake-jul-2027", scopeLabel: "Lake Week", via: "trip-app", earlier: [] };
  const h = await setup({
    replies: [""],
    routes: { "GET /api/agent/inbox": () => [200, { messages: [question] }], "POST /api/agent/inbox/claim": r => [200, { claimed: r.body.ids }] },
  });
  try {
    const r = await h.run("inbox");
    assert.equal(r.code, 1);
    assert.match(r.stdout, /1 hub question\(s\) weren't answered/);
    assert.match(r.stdout, /the agent gave no answer/);
  } finally { h.close(); }
});

const PLAN = {
  weekStarting: "2026-12-14", summary: "A light week.", days: [{ date: "2026-12-14", notes: "Quiet.", logistics: "" }],
  enrichedEvents: [], actionItems: [{ description: "Book the canoes", priority: "high" }], flags: [], shoppingList: [],
};

test("the daily plan: a bad plan goes back to the agent with the problems, then publishes, then a summary posts", async () => {
  const { weekStarting, ...missing } = PLAN;
  const h = await setup({
    replies: [`Here's the plan:\n\`\`\`json\n${JSON.stringify(missing)}\n\`\`\``, JSON.stringify(PLAN), "A light week. PUBLISH OK."],
    routes: { "PUT /api/data/plan": () => [200, { ok: true }], "PUT /api/data/family": () => [200, { ok: true }] },
  });
  try {
    const r = await h.run("daily");
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const [first, second, summary] = h.calls();
    assert.match(first.prompt, /Output Format/);
    assert.match(first.prompt, /Reply with only the plan/);
    assert.match(second.prompt, /weekStarting/, "the second ask names the field that failed");
    assert.equal(second.session, first.session, "one conversation");
    assert.equal(summary.deliver, HOME, "the summary goes to the household channel");
    assert.match(summary.prompt, /PUBLISH OK/);
    assert.equal(h.requests.find(q => q.path === "/api/data/plan").body.weekStarting, "2026-12-14");
  } finally { h.close(); }
});

test("the daily plan reports a hub it can't publish to, without asking the agent again", async () => {
  const h = await setup({ replies: [JSON.stringify(PLAN), "summary"], routes: {} });
  try {
    const r = await h.run("daily", "--no-post");
    assert.equal(r.code, 1);
    assert.match(r.stdout, /The daily plan didn't finish/);
    assert.equal(h.calls().length, 1);
  } finally { h.close(); }
});

test("the movie picks are published and announced in the movies channel", async () => {
  const picks = { batch: "2026-12", picks: [{ title: "A Film", kind: "movie", releaseDate: "2026-12-20", where: "theaters", url: "https://en.wikipedia.org/wiki/A_Film", imageUrl: null }] };
  const h = await setup({
    agent: { channels: { [HOME]: { scope: "household" }, C0FILMS001: { scope: "movies" }, [OPS]: { scope: "ops" } } },
    replies: [JSON.stringify(picks), "This month: A Film."],
    routes: {
      "GET /api/household/movies/history": () => [200, { picks: [] }],
      "POST /api/household/movies/picks": () => [200, { added: 1, updated: 0, archived: 0, pictured: 1 }],
    },
  });
  try {
    mkdirSync(join(h.ws, "context"), { recursive: true });
    writeFileSync(join(h.ws, "context", "movies.md"), "Sam has a theater pass and sees everything big.");
    const r = await h.run("movies");
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const [pick, post] = h.calls();
    assert.match(pick.prompt, /Sam has a theater pass/);
    assert.match(pick.prompt, /"batch": "\d{4}-\d{2}"/);
    assert.equal(post.deliver, "C0FILMS001");
    assert.match(post.prompt, /1 new, 0 updated/);
  } finally { h.close(); }
});

// ─── family.yaml ──────────────────────────────────────────────────────────────

function buildWith(edit) {
  const dest = join(mkdtempSync(join(tmpdir(), "hub-agent-build-")), "hub");
  execFileSync(process.execPath, [CLI, "init", dest], { stdio: "pipe" });
  const file = join(dest, "workspace", "family.yaml");
  const family = yaml.load(readFileSync(file, "utf8"));
  edit(family, dest);
  writeFileSync(file, yaml.dump(family));
  try {
    execFileSync(process.execPath, [join(repo, "app", "build.mjs")], { cwd: dest, stdio: "pipe" });
    return { ok: true, config: JSON.parse(readFileSync(join(dest, ".generated", "hub-config.json"), "utf8")) };
  } catch (err) {
    return { ok: false, out: `${err.stdout}${err.stderr}` };
  }
}

test("a Discord family's channel and member ids are accepted, and chat: names a member", () => {
  const r = buildWith((family, dest) => {
    family.hub.agent = { chat: "discord", runner: "openclaw", channels: { "1180000000000000001": { scope: "household" }, "1180000000000000002": { scope: "ops", agent: "main" } } };
    const m = join(dest, "workspace", "members", "alex.yaml");
    writeFileSync(m, `${readFileSync(m, "utf8")}\nchat: "998877665544332211"\n`);
  });
  assert.ok(r.ok, r.out);
  assert.deepEqual(r.config.agent.people["998877665544332211"], { id: "alex", role: "adult", name: "Alex" });
  assert.deepEqual(r.config.agent.channels["1180000000000000002"], { scope: "ops" }, "agent: is the host's business, not the Worker's");
});

test("Slack ids are still checked as Slack writes them", () => {
  const r = buildWith(family => { family.hub.agent = { channels: { "rivera-family": { scope: "household" } } }; });
  assert.equal(r.ok, false);
  assert.match(r.out, /hub\.agent\.channels\.rivera-family: expected a channel id \(C0123ABCD\), not the channel's name/);
});

test("a runner's mistakes fail the build: an unknown runner, a command runner without commands, no ops channel", () => {
  const r = buildWith(family => { family.hub.agent = { runner: "cron", channels: { C0HOME0001: { scope: "household" } } }; });
  assert.equal(r.ok, false);
  assert.match(r.out, /hub\.agent\.runner: expected one of openclaw, command/);
  assert.match(r.out, /needs a \{ scope: ops \} channel/);
  const c = buildWith(family => { family.hub.agent = { runner: "command", channels: { C0OPS00001: { scope: "ops" } } }; });
  assert.equal(c.ok, false);
  assert.match(c.out, /hub\.agent\.commands\.ask: expected the program to run/);
});
