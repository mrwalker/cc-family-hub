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

  const run = (...args) => {
    const extra = typeof args[0] === "object" ? args.shift().env : {};
    return new Promise(ok => execFile(process.execPath, [CLI, "assistant", ...args], {
    cwd: dir, env: { ...process.env, HUB_WORKSPACE: ws, HUB_SECRETS_DIR: secrets, FAKE_REPLIES: join(dir, "replies.json"), FAKE_LOG: join(dir, "log.jsonl"), ...extra },
    timeout: 120_000,
  }, (err, stdout, stderr) => ok({ code: err ? err.code ?? 1 : 0, stdout, stderr })));
  };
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

// ─── Installing on the host ───────────────────────────────────────────────────

const FAKE_OPENCLAW = `#!/usr/bin/env node
import fs from "node:fs";
const state = process.env.FAKE_CRON;
const jobs = JSON.parse(fs.readFileSync(state, "utf8"));
const [area, verb, ...rest] = process.argv.slice(2);
const get = n => rest.includes(n) ? rest[rest.indexOf(n) + 1] : null;
if (area !== "cron") process.exit(2);
if (verb === "list") { console.log("OpenClaw 1.0"); console.log(JSON.stringify({ jobs })); }
if (verb === "rm") fs.writeFileSync(state, JSON.stringify(jobs.filter(j => j.id !== rest[0])));
if (verb === "add") {
  jobs.push({ id: "job-" + (jobs.length + 1) + "-" + Math.random().toString(36).slice(2, 6), name: get("--name"), cron: get("--cron"), tz: get("--tz"), argv: JSON.parse(get("--command-argv")), to: get("--to"), channel: get("--channel"), agent: get("--agent") });
  fs.writeFileSync(state, JSON.stringify(jobs));
}
`;

/** An OpenClaw home with a main agent and a trip agent, and a stand-in openclaw command. */
function openclawHome(dir) {
  const oc = join(dir, "openclaw");
  for (const w of ["workspace", "workspace-lake-planner"]) mkdirSync(join(oc, w), { recursive: true });
  writeFileSync(join(oc, "openclaw.json"), JSON.stringify({
    agents: { defaults: { workspace: join(oc, "workspace") }, list: [{ id: "main" }, { id: "lake-planner", workspace: join(oc, "workspace-lake-planner") }] },
    bindings: [{ type: "route", agentId: "main", match: { channel: "slack", peer: { kind: "channel", id: LAKE } } }],
  }));
  writeFileSync(join(oc, "exec-approvals.json"), JSON.stringify({ agents: {} }));
  writeFileSync(join(oc, "workspace", "TOOLS.md"), "# Tools\n\nMy own notes.\n\n<!-- hub:start (old) -->\nold hub notes\n<!-- hub:end -->\n");
  writeFileSync(join(oc, "workspace-lake-planner", "BOOTSTRAP.md"), "Interview the user.");
  writeFileSync(join(oc, "workspace-lake-planner", "USER.md"), "Hand-written.");
  const bin = join(dir, "openclaw-bin");
  writeFileSync(bin, FAKE_OPENCLAW, { mode: 0o755 });
  writeFileSync(join(dir, "cron.json"), JSON.stringify([{ id: "old-1", name: "Homestream: trip briefing (beach-2026)" }, { id: "mine-1", name: "Someone else's job" }]));
  return { oc, env: { OPENCLAW_HOME: oc, OPENCLAW_BIN: bin, FAKE_CRON: join(dir, "cron.json") } };
}

const TRIP_ROUTES = {
  "GET /api/agent/trip": () => [200, { trip: { id: "lake-jul-2027", name: "Lake Week", startDate: "2027-07-01", endDate: "2027-07-05" } }],
};

test("install sets up each agent's wrapper, instructions and limits, and the scheduled jobs; --dry-run changes nothing", async () => {
  const h = await setup({ routes: TRIP_ROUTES, agent: { runner: "openclaw", channels: { [LAKE]: { trip: "lake-jul-2027", agent: "lake-planner", briefing: "35 7 * * *" }, [HOME]: { scope: "household", name: "#home" }, [OPS]: { scope: "ops" } } } });
  const { oc, env } = openclawHome(h.dir);
  try {
    const dry = await h.run({ env }, "install", "--dry-run");
    assert.equal(dry.code, 0, dry.stdout + dry.stderr);
    assert.match(dry.stdout, /would: wrapper: .*workspace-lake-planner\/hub/);
    assert.match(dry.stdout, /would: cron: "Homestream: trip briefing \(lake-jul-2027\)" \(35 7 \* \* \*\)/);
    assert.match(dry.stdout, /would: cron: remove "Homestream: trip briefing \(beach-2026\)"/);
    assert.match(dry.stdout, /INSTALL DRY RUN$/m);
    assert.equal(existsSync(join(oc, "workspace-lake-planner", "hub")), false, "a dry run writes nothing");

    const r = await h.run({ env }, "install");
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /INSTALL OK$/m);

    const tripHub = readFileSync(join(oc, "workspace-lake-planner", "hub"), "utf8");
    assert.match(tripHub, new RegExp(`HUB_PIN_CHANNEL=${LAKE}`), "the trip agent can only speak for its channel");
    assert.doesNotMatch(readFileSync(join(oc, "workspace", "hub"), "utf8"), /HUB_PIN_CHANNEL=/, "main answers in several");

    const tripTools = readFileSync(join(oc, "workspace-lake-planner", "TOOLS.md"), "utf8");
    assert.match(tripTools, /This channel is the \*\*Lake Week\*\* trip/);
    assert.doesNotMatch(tripTools, /--channel/, "pinned: no channel to name");
    const mainTools = readFileSync(join(oc, "workspace", "TOOLS.md"), "utf8");
    assert.match(mainTools, /^# Tools\n\nMy own notes\./, "the agent's own notes stay");
    assert.doesNotMatch(mainTools, /old hub notes/);
    assert.match(mainTools, new RegExp(`\\| #home \\| ${HOME} \\|`), "the channel's own name");
    assert.match(mainTools, new RegExp(`\\| \\(ops\\) \\| ${OPS} \\|`), "or its scope");
    assert.match(mainTools, /Only the family \(Alex, Jordan, Sam and Riley\)/);
    assert.equal((mainTools.match(/<!-- hub:start/g) ?? []).length, 1);

    assert.match(readFileSync(join(oc, "workspace-lake-planner", "USER.md"), "utf8"), /trip planner for \*\*Lake Week\*\*/);
    assert.equal(readFileSync(join(oc, "workspace-lake-planner", "USER.md.bak-pre-hub"), "utf8"), "Hand-written.");
    assert.equal(readFileSync(join(oc, "workspace-lake-planner", "BOOTSTRAP.md"), "utf8"), "");

    const config = JSON.parse(readFileSync(join(oc, "openclaw.json"), "utf8"));
    assert.deepEqual(config.agents.list[1].tools.allow, ["read", "exec", "web_search", "web_fetch", "image"]);
    assert.equal(config.agents.list[0].tools, undefined, "main isn't limited");
    assert.deepEqual(config.bindings.filter(b => b.match.peer.id === LAKE).map(b => b.agentId), ["lake-planner"], "the trip channel routes to its own agent, once");
    assert.ok(existsSync(join(oc, "openclaw.json.bak-homestream")));
    const approvals = JSON.parse(readFileSync(join(oc, "exec-approvals.json"), "utf8"));
    assert.deepEqual(approvals.agents["lake-planner"].allowlist.map(e => e.pattern), [join(oc, "workspace-lake-planner", "hub"), "/usr/bin/printf"]);

    const jobs = JSON.parse(readFileSync(env.FAKE_CRON, "utf8"));
    assert.deepEqual(jobs.map(j => j.name).sort(), ["Homestream: daily plan", "Homestream: doctor", "Homestream: questions from the hub", "Homestream: trip briefing (lake-jul-2027)", "Someone else's job"]);
    const daily = jobs.find(j => j.name === "Homestream: daily plan");
    assert.equal(daily.cron, "0 6 * * *");
    assert.equal(daily.tz, "America/Los_Angeles");
    assert.equal(daily.to, `channel:${OPS}`);
    assert.match(daily.argv[2], /assistant 'daily' '--pull'$/);
    assert.match(daily.argv[2], new RegExp(`^cd '(/private)?${h.dir}'`), "run from the hub repo");

    const again = await h.run({ env }, "install");
    assert.equal(again.code, 0, again.stdout + again.stderr);
    assert.doesNotMatch(again.stdout, /wrapper:|tools:|user:|routed|limited/, "nothing to rewrite the second time");
    assert.equal(JSON.parse(readFileSync(env.FAKE_CRON, "utf8")).filter(j => j.name.startsWith("Homestream: ")).length, 4, "jobs replaced, not doubled");
  } finally { h.close(); }
});

test("install with the command runner prints each agent's instructions and a crontab", async () => {
  const h = await setup({ routes: TRIP_ROUTES, agent: { jobs: { movies: false, doctor: "5 * * * *" } } });
  try {
    const r = await h.run("install");
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /── Instructions for lake-planner/);
    assert.match(r.stdout, /npx family-hub trip add-idea --text "Bring water shoes" --channel C0LAKE0001 --for "Alex"/);
    assert.match(r.stdout, /^5 \* \* \* \*  cd '.*' && exec '.*' assistant 'doctor'   # Homestream: doctor$/m);
    assert.match(r.stdout, /printf '%s' "Don't forget"/);
    assert.doesNotMatch(r.stdout, /movie picks/);
  } finally { h.close(); }
});

test("a briefing time and job schedules are checked in family.yaml", () => {
  const r = buildWith(family => {
    family.hub.agent = { runner: "openclaw", jobs: { daily: "6am", weekly: "0 9 * * 1" }, channels: { C0HOME0001: { scope: "household", briefing: "0 7 * * *" }, C0OPS00001: { scope: "ops" } } };
  });
  assert.equal(r.ok, false);
  assert.match(r.out, /hub\.agent\.jobs\.daily: expected a cron expression like "0 6 \* \* \*"/);
  assert.match(r.out, /hub\.agent\.jobs\.weekly: expected one of daily, inbox, doctor, movies/);
  assert.match(r.out, /hub\.agent\.channels\.C0HOME0001\.briefing: only a trip's channel has a briefing/);
});
