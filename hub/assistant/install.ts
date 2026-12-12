/**
 * Sets up the host's side of the assistant from family.yaml. Safe to run again: it
 * rewrites only what it owns, and with --dry-run says what it would change.
 *
 *   family-hub assistant install [--dry-run]
 *   family-hub assistant instructions [--agent A | --channel C] [--hub <wrapper path>]
 *
 * With the openclaw runner, for each agent that answers in the family's channels:
 *   - a ./hub wrapper in its workspace that runs family-hub in this hub repo, pinned to its
 *     channel when it has only one, so it can never speak for another;
 *   - the hub's part of its TOOLS.md (between hub:start and hub:end), from renderInstructions;
 *   - for an agent that only answers in a trip's channel, where guests can talk to it: its
 *     USER.md, tools limited to reading its workspace, the shell (only ./hub and printf),
 *     web search and images, and no first-run interview;
 *   - a route in openclaw.json for each channel that names its agent;
 * and the scheduled jobs (`Homestream: …` in OpenClaw's cron), reporting to the ops channel.
 * openclaw.json and exec-approvals.json are backed up (….bak-homestream) before a change.
 *
 * With the command runner it prints each agent's instructions and a crontab to install.
 */

import { execFileSync } from "child_process";
import { copyFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { hubSecrets } from "../hub-client.js";
import { chatTarget, opsChannel, type AssistantConfig } from "./config.js";
import { renderInstructions, renderTripUser } from "./instructions.js";
import type { Runner } from "./runner.js";
import { BIN, familyHub, flagValue } from "./util.js";

const PATH = ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean).join(":");
const OC = () => process.env.OPENCLAW_HOME || join(homedir(), ".openclaw");
const OPENCLAW = () => process.env.OPENCLAW_BIN || "openclaw";
const JOB_PREFIX = "Homestream: ";
const BLOCK_RE = /<!-- hub:start[^]*?<!-- hub:end -->/;
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

interface Job { name: string; cron: string; args: string[]; timeout: number }

/** Each job the host should run, from hub.agent.jobs and each trip channel's briefing. */
export function scheduledJobs(config: AssistantConfig): Job[] {
  const jobs: Job[] = [];
  const { daily, inbox, doctor, movies } = config.jobs;
  if (daily) jobs.push({ name: "daily plan", cron: daily, args: ["daily", "--pull"], timeout: 1500 });
  if (inbox) jobs.push({ name: "questions from the hub", cron: inbox, args: ["inbox"], timeout: 420 });
  if (doctor) jobs.push({ name: "doctor", cron: doctor, args: ["doctor"], timeout: 120 });
  if (movies) jobs.push({ name: "movie picks", cron: movies, args: ["movies"], timeout: 1500 });
  for (const [id, c] of Object.entries(config.channels)) {
    if (c.trip && c.briefing) jobs.push({ name: `trip briefing (${c.trip})`, cron: c.briefing, args: ["briefing", "--channel", id], timeout: 420 });
  }
  return jobs.map(j => ({ ...j, name: `${JOB_PREFIX}${j.name}` }));
}

/** The command a job runs: this hub repo's family-hub, from this repo, with this Node. */
function jobCommand(args: string[]): string {
  return `cd ${sh(process.cwd())} && exec ${sh(stableNode())} ${sh(jobBin())} assistant ${args.map(sh).join(" ")}`;
}

/** Names the hub knows a channel by: a trip's name, a house's. Best effort. */
function channelLabels(config: AssistantConfig): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const [id, c] of Object.entries(config.channels)) {
    if (c.trip) {
      const r = familyHub(["trip", "show", "--json", "--channel", id], undefined, 60);
      try { labels[id] = JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1)).name; } catch { /* the id will do */ }
    } else if (c.place) {
      const r = familyHub(["task", "list", "--json", "--channel", id], undefined, 60);
      try { const p = JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1)).place; if (p) labels[id] = p; } catch { /* "one house" will do */ }
    } else if (c.scope === "pets") {
      // The pets' names, from their tasks, so the agent knows what --pet takes.
      const r = familyHub(["task", "list", "--json", "--days", "60", "--channel", id], undefined, 60);
      try {
        const pets = [...new Set((JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1)).tasks ?? []).map((t: { pet?: string }) => t.pet).filter(Boolean))];
        if (pets.length) labels[`${id}:pets`] = pets.join(", ");
      } catch { /* --pet <name> will do */ }
    }
  }
  return labels;
}

/** The channels each agent answers in (game channels answer with the agent's own tools, not the hub's). */
function agentsAndChannels(config: AssistantConfig, runner: Runner): Map<string, string[]> {
  const byAgent = new Map<string, string[]>();
  for (const [id, c] of Object.entries(config.channels)) {
    if (c.game) continue;
    const agent = runner.agentFor(id);
    byAgent.set(agent, [...(byAgent.get(agent) ?? []), id]);
  }
  return byAgent;
}

export async function instructions(argv: string[], config: AssistantConfig, runner: Runner): Promise<number> {
  const byAgent = agentsAndChannels(config, runner);
  const channel = flagValue(argv, "--channel");
  const agent = flagValue(argv, "--agent") ?? (channel ? runner.agentFor(channel) : [...byAgent.keys()][0]);
  const channels = byAgent.get(agent);
  if (!channels) { console.log(`No channel in hub.agent.channels is answered by "${agent}". Agents: ${[...byAgent.keys()].join(", ")}`); return 2; }
  const hub = flagValue(argv, "--hub");
  console.log(renderInstructions({ config, channels, hub: hub ?? "npx family-hub", pinned: !!hub && channels.length === 1, hubUrl: hubSecrets()?.url ?? null, labels: channelLabels(config) }));
  return 0;
}

export async function install(argv: string[], config: AssistantConfig, runner: Runner): Promise<number> {
  const dry = argv.includes("--dry-run");
  const ops = opsChannel(config);
  const hubUrl = hubSecrets()?.url ?? null;
  const labels = channelLabels(config);
  const byAgent = agentsAndChannels(config, runner);
  const jobs = scheduledJobs(config);

  if (config.runner === "command") {
    for (const [agent, channels] of byAgent) {
      console.log(`── Instructions for ${agent} ${"─".repeat(Math.max(0, 50 - agent.length))}\n`);
      console.log(`${renderInstructions({ config, channels, hub: "npx family-hub", pinned: false, hubUrl, labels })}\n`);
    }
    console.log(`── Crontab (in ${config.timezone}; set CRON_TZ or your machine's timezone to match) ──\n`);
    for (const j of jobs) console.log(`${j.cron}  ${jobCommand(j.args)}   # ${j.name}`);
    console.log("\nINSTALL OK: put each agent's instructions where it reads them, and the lines above in crontab -e");
    return 0;
  }

  const oc = OC();
  const configPath = join(oc, "openclaw.json");
  if (!existsSync(configPath)) { console.log(`✗ No ${configPath}: is OpenClaw installed on this machine? (hub.agent.runner is openclaw)`); return 1; }
  const ocConfig = JSON.parse(readFileSync(configPath, "utf8"));
  const changes: string[] = [];
  const note = (line: string) => changes.push(`${dry ? "would: " : ""}${line}`);
  const write = (file: string, text: string, label: string) => {
    if (existsSync(file) && readFileSync(file, "utf8") === text) return;
    note(`${label}: ${file}`);
    if (!dry) writeFileSync(file, text, { mode: label === "wrapper" ? 0o755 : 0o644 });
  };

  const workspaceOf = (agent: string): string | null => {
    const entry = (ocConfig.agents?.list ?? []).find((a: { id: string }) => a.id === agent);
    if (entry?.workspace) return entry.workspace;
    if (agent === "main" || !entry) return ocConfig.agents?.defaults?.workspace ?? join(oc, "workspace");
    return null;
  };
  const restricted: { agent: string; wrapper: string }[] = [];

  for (const [agent, channels] of byAgent) {
    const ws = workspaceOf(agent);
    if (!ws || !existsSync(ws)) {
      changes.push(`✗ ${agent}: no workspace${ws ? ` at ${ws}` : ""}. Create the agent: openclaw agents add ${agent} --non-interactive --workspace ${join(oc, `workspace-${agent}`)}`);
      continue;
    }
    const pinned = channels.length === 1;
    const wrapper = join(ws, "hub");
    write(wrapper, [
      "#!/bin/sh",
      "# Written by family-hub assistant install; edit family.yaml, not this.",
      ...(pinned ? [`HUB_PIN_CHANNEL=${channels[0]}; export HUB_PIN_CHANNEL`] : []),
      `cd ${sh(process.cwd())} || { echo "HUB FAILED: no hub repo at ${process.cwd()}"; exit 3; }`,
      `PATH=${sh(PATH)}; export PATH`,
      `if [ -n "$HUB_PIN_CHANNEL" ]; then set -- "$@" --channel "$HUB_PIN_CHANNEL"; fi`,
      `exec ${sh(stableNode())} ${sh(jobBin())} "$@"`,
      "",
    ].join("\n"), "wrapper");

    const body = renderInstructions({ config, channels, hub: wrapper, pinned, hubUrl, labels });
    const block = `<!-- hub:start (from family-hub assistant install; edit family.yaml, not here) -->\n${body}\n<!-- hub:end -->`;
    const toolsFile = join(ws, "TOOLS.md");
    const tools = existsSync(toolsFile) ? readFileSync(toolsFile, "utf8") : "";
    write(toolsFile, BLOCK_RE.test(tools) ? tools.replace(BLOCK_RE, () => block) : `${tools.trimEnd()}${tools.trim() ? "\n\n" : ""}${block}\n`, "tools");

    const onlyTrips = channels.every(id => config.channels[id].trip);
    if (onlyTrips && agent !== (config.defaultAgent ?? "main")) {
      restricted.push({ agent, wrapper });
      if (pinned) {
        const userFile = join(ws, "USER.md");
        const user = `<!-- from family-hub assistant install; edit family.yaml, not here -->\n${renderTripUser({ config, tripName: labels[channels[0]] ?? config.channels[channels[0]].trip!, hubUrl })}\n`;
        if (existsSync(userFile) && !readFileSync(userFile, "utf8").includes("assistant install") && !readFileSync(userFile, "utf8").includes("from ops/openclaw") && !dry) copyFileSync(userFile, `${userFile}.bak-pre-hub`);
        write(userFile, user, "user");
      }
      const boot = join(ws, "BOOTSTRAP.md");
      if (existsSync(boot) && readFileSync(boot, "utf8").trim()) {
        note(`${agent}: first-run interview off`);
        if (!dry) { copyFileSync(boot, `${boot}.done`); writeFileSync(boot, ""); }
      }
    }
  }

  // openclaw.json: routes for channels that name their agent, and the trip agents' limits.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const TOOLS = { allow: ["read", "exec", "web_search", "web_fetch", "image"], fs: { workspaceOnly: true }, exec: { mode: "allowlist", strictInlineEval: true } };
  const before = JSON.stringify(ocConfig);
  ocConfig.bindings ??= [];
  for (const [id, c] of Object.entries(config.channels)) {
    if (!c.agent) continue;
    const route = { type: "route", agentId: c.agent, match: { channel: config.chat, peer: { kind: "channel", id } } };
    const others = ocConfig.bindings.filter((b: any) => b.match?.channel === config.chat && b.match?.peer?.id === id && !same(b, route));
    if (others.length) { ocConfig.bindings = ocConfig.bindings.filter((b: any) => !others.includes(b)); note(`${id}: removed ${others.length} other route(s)`); }
    if (!ocConfig.bindings.some((b: any) => same(b, route))) { ocConfig.bindings.push(route); note(`${id}: routed to ${c.agent}`); }
  }
  for (const { agent } of restricted) {
    const entry = (ocConfig.agents?.list ?? []).find((a: { id: string }) => a.id === agent);
    if (entry && !same(entry.tools, TOOLS)) { entry.tools = TOOLS; note(`${agent}: tools limited (guests can talk to it)`); }
  }
  if (JSON.stringify(ocConfig) !== before && !dry) {
    copyFileSync(configPath, `${configPath}.bak-homestream`);
    writeFileSync(configPath, JSON.stringify(ocConfig, null, 2) + "\n", { mode: 0o600 });
  }
  const approvalsPath = join(oc, "exec-approvals.json");
  if (restricted.length && existsSync(approvalsPath)) {
    const approvals = JSON.parse(readFileSync(approvalsPath, "utf8"));
    const was = JSON.stringify(approvals);
    approvals.agents ??= {};
    for (const { agent, wrapper } of restricted) {
      const allowed = [wrapper, "/usr/bin/printf"];
      const cur = approvals.agents[agent] ?? {};
      Object.assign(cur, { security: "allowlist", ask: "off", askFallback: "deny", autoAllowSkills: false });
      const list = (cur.allowlist ?? []).filter((e: { pattern: string }) => allowed.includes(e.pattern));
      for (const pattern of allowed) if (!list.some((e: { pattern: string }) => e.pattern === pattern)) list.push({ id: crypto.randomUUID(), pattern, source: "family-hub assistant install" });
      cur.allowlist = list;
      approvals.agents[agent] = cur;
    }
    if (JSON.stringify(approvals) !== was) {
      note(`exec: ${restricted.map(r => r.agent).join(", ")} may run only ./hub and printf`);
      if (!dry) { copyFileSync(approvalsPath, `${approvalsPath}.bak-homestream`); writeFileSync(approvalsPath, JSON.stringify(approvals, null, 2) + "\n", { mode: 0o600 }); }
    }
  }

  // The scheduled jobs: ours are replaced each time, so a change in family.yaml reaches the host.
  const openclaw = (args: string[]) => execFileSync(OPENCLAW(), args, { encoding: "utf8", env: { ...process.env, PATH }, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
  let existing: { id: string; name: string }[] = [];
  try {
    const out = openclaw(["cron", "list", "--json"]);
    const at = Math.min(...["{", "["].map(c => out.indexOf(c)).filter(i => i >= 0));
    const j = JSON.parse(out.slice(at));
    existing = (Array.isArray(j) ? j : j.jobs ?? []).filter((x: { name?: string }) => x.name?.startsWith(JOB_PREFIX));
  } catch (err) {
    console.log(`✗ Couldn't list OpenClaw's scheduled jobs: ${String((err as { stderr?: string }).stderr || (err as Error).message).trim().slice(-300)}`);
    return 1;
  }
  for (const x of existing) if (!jobs.some(j => j.name === x.name)) { note(`cron: remove "${x.name}"`); if (!dry) openclaw(["cron", "rm", x.id]); }
  for (const j of jobs) {
    for (const x of existing.filter(x => x.name === j.name)) if (!dry) openclaw(["cron", "rm", x.id]);
    note(`cron: "${j.name}" (${j.cron})`);
    if (!dry) {
      openclaw(["cron", "add", "--name", j.name, "--cron", j.cron, "--tz", config.timezone, "--session", "isolated",
        "--agent", config.defaultAgent ?? "main", "--command-argv", JSON.stringify(["/bin/sh", "-c", jobCommand(j.args)]),
        "--timeout-seconds", String(j.timeout), "--announce", "--channel", config.chat, "--to", chatTarget(config.chat, ops)]);
    }
  }

  console.log(changes.length ? changes.join("\n") : "nothing to change");
  const failed = changes.some(c => c.startsWith("✗"));
  console.log(dry ? "INSTALL DRY RUN" : failed ? "INSTALL FAILED: fix the ✗ lines, then run it again" : "INSTALL OK");
  return failed ? 1 : 0;
}

function jobBin(): string {
  const local = join(process.cwd(), "node_modules", ".bin", "family-hub");
  return existsSync(local) ? local : BIN;
}

/**
 * Node, by a path that survives an upgrade. process.execPath is where this Node really is,
 * which for Homebrew or nvm names the version (…/Cellar/node/26.7.0/bin/node), so a job
 * written with it breaks at the next upgrade. Use the stable link to the same Node instead.
 */
export function stableNode(): string {
  const real = (p: string) => { try { return realpathSync(p); } catch { return null; } };
  const here = real(process.execPath);
  let onPath: string | null = null;
  try { onPath = execFileSync("/bin/sh", ["-c", "command -v node"], { encoding: "utf8", env: { ...process.env, PATH } }).trim() || null; } catch { /* none */ }
  for (const p of ["/opt/homebrew/bin/node", "/usr/local/bin/node", onPath]) {
    if (p && p.startsWith("/") && real(p) === here) return p;
  }
  return process.execPath;
}
