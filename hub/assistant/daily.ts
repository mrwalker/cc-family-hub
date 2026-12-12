/**
 * The assistant's two writing jobs, with every other step done here in code:
 *
 *   family-hub assistant daily  [--post <channel> | --no-post] [--verbose]
 *       sync, render the planner prompt, have the agent write the week's plan, publish it
 *       (giving the agent the exact problems, at most twice, if it doesn't validate), then
 *       have the agent post a short summary. The summary goes to the household channel
 *       unless --post names another.
 *
 *   family-hub assistant movies [--post <channel> | --no-post] [--verbose]
 *       the month's movie picks: the history from the hub, the agent picks with web search,
 *       publish (with the same retries), and a summary to the movies channel (or household).
 *       Who the picks are for can be described in workspace/context/movies.md.
 *
 * The agent only writes: it never edits files or runs the pipeline. Pull and install
 * before these, in the scheduled command itself (docs/architecture.md#getting-your-repo-to-the-host).
 * They print nothing when all went well (the runner's quiet word), and the problem and
 * the end of their log when something didn't.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { STATE_DIR, ws } from "../paths.js";
import { channelWithScope, chatName, chatStyle, type AssistantConfig } from "./config.js";
import type { Runner } from "./runner.js";
import { familyHub, flagValue, JobLog, jsonInReply, problemLines } from "./util.js";

const RETRIES = 2;

interface WriteJob {
  what: string;                       // "plan", "movie picks"
  agent: string;
  session: string;
  prompt: string;
  file: string;
  publish: string[];                  // the family-hub command that checks and publishes `file`
  okWord: string;                     // "PUBLISH OK"
  log: JobLog;
  runner: Runner;
}

/** Ask, write, publish; on a failed check, ask again with the problems. The publish output, or null. */
function writeAndPublish(j: WriteJob): { ok: boolean; out: string } {
  let prompt = j.prompt;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    j.log.add(`Asking ${j.agent} for the ${j.what}${attempt ? ` (try ${attempt + 1})` : ""}…`);
    const reply = j.runner.ask({ agent: j.agent, session: j.session, prompt, timeoutSeconds: 600 });
    const json = jsonInReply(reply);
    if (!json) {
      j.log.add(`The reply had no JSON object:\n${reply.slice(0, 400)}`);
      prompt = `Your reply had no JSON object I could read. Reply again with only the ${j.what} as one JSON object, nothing before or after it.`;
      continue;
    }
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(j.file, JSON.stringify(json, null, 2));
    const r = familyHub(j.publish);
    j.log.add(r.out.trim());
    if (r.status === 0 && r.out.includes(j.okWord)) return { ok: true, out: r.out };
    // Only the agent's own mistakes are worth another try: the checks' ✗ lines.
    if (!/failed validation|not valid|^✗/m.test(r.out) || /Couldn't reach|sign-in page|No hub-api/.test(r.out)) return { ok: false, out: r.out };
    prompt = `Publishing the ${j.what} failed these checks:\n${problemLines(r.out)}\n\nReply again with the whole ${j.what} as one JSON object, with exactly those fields fixed, nothing before or after it.`;
  }
  return { ok: false, out: `The ${j.what} still didn't pass after ${RETRIES + 1} tries.` };
}

function postTarget(argv: string[], fallback: string | null): string | null {
  if (argv.includes("--no-post")) return null;
  return flagValue(argv, "--post") ?? fallback;
}

function finish(o: { ok: boolean; what: string; log: JobLog; runner: Runner }): number {
  if (o.ok) { console.log(o.runner.quiet); return 0; }
  console.log(`:warning: The ${o.what} didn't finish.\n\`\`\`\n${o.log.tail()}\n\`\`\``);
  return 1;
}

export async function daily(argv: string[], config: AssistantConfig, runner: Runner): Promise<number> {
  const log = new JobLog(argv.includes("--verbose"));
  const post = postTarget(argv, channelWithScope(config, "household", "ops"));
  const agent = runner.agentFor(post ?? channelWithScope(config, "ops") ?? "");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: config.timezone });

  const synced = familyHub(["sync"]);
  log.add(synced.out.trim());
  if (synced.status !== 0) log.add("Sync had errors (above). Planning with what was synced.");
  const rendered = familyHub(["render"]);
  log.add(rendered.out.trim());
  const promptFile = join(STATE_DIR, "pending-prompt.md");
  if (rendered.status !== 0 || !existsSync(promptFile)) return finish({ ok: false, what: "daily plan", log, runner });

  const prompt = `${readFileSync(promptFile, "utf8").trim()}\n\n---\n\nReply with only the plan: one JSON object in the Output Format above, nothing before or after it. Don't use any tools.`;
  let result: { ok: boolean; out: string };
  try {
    result = writeAndPublish({ what: "plan", agent, session: `daily-plan-${today}`, prompt, file: join(STATE_DIR, "last-plan.yaml"),
      publish: ["publish"], okWord: "PUBLISH OK", log, runner });
  } catch (err) {
    log.add(`The agent couldn't be reached: ${(err as Error).message}`);
    return finish({ ok: false, what: "daily plan", log, runner });
  }

  if (post) {
    const outcome = result.ok ? "PUBLISH OK" : `PUBLISH FAILED:\n${problemLines(result.out)}`;
    try {
      runner.ask({
        agent, session: `daily-plan-${today}`, deliver: post, prompt: [
          `Now write a short summary of that plan for the family's ${chatName(config.chat)} channel. Your whole reply is the post.`,
          "Include: the day's overall shape (busy or light), any high-priority action items or urgent or warning flags that need a person's attention (clashes, missing information, deadlines), and the result of publishing it to the hub:",
          outcome,
          `A few sentences. ${chatStyle(config.chat)} Leave out private details beyond what's needed to flag an issue. Don't use any tools.`,
        ].join("\n"),
      });
    } catch (err) {
      log.add(`The summary didn't post: ${(err as Error).message}`);
      return finish({ ok: false, what: "daily plan's summary", log, runner });
    }
  }
  return finish({ ok: result.ok, what: "daily plan", log, runner });
}

/** The movie picks prompt. `audience` is workspace/context/movies.md, if the family wrote one. */
export function moviesPrompt(o: { today: string; history: string; audience: string | null }): string {
  return [
    `Pick this month's movies and shows for the family's hub. Today is ${o.today}.`,
    "",
    ...(o.audience ? ["Who they're for:", o.audience.trim(), ""] : [
      "Who they're for: the whole family. Flag the few really worth a trip to the theater, family-friendly ones everyone could see together, and notable new movies and series on the big streaming services.", ""]),
    "What was picked before, who wanted or saw each, and seen counts. Use it to judge tastes, and don't pick something everyone has already seen:",
    "```json", o.history.trim(), "```",
    "",
    "With web search, pick 10 to 15:",
    "- About 8 to 11 theatrical releases with a US wide-release date from today through about 2 months from now. Include anything still worth seeing that opened in the last 2 weeks.",
    "- About 3 to 5 notable new streaming movies or series premiering in the same window.",
    "Prefer reliable, current sources for dates. If a date isn't confirmed, use the best announced date and say \"expected\" in the blurb.",
    "",
    "Reply with only one JSON object, nothing before or after it, in exactly this shape:",
    `{"batch": "${o.today.slice(0, 7)}", "picks": [{"title": "...", "kind": "movie" or "show", "releaseDate": "YYYY-MM-DD" or null, "where": "theaters" or the streaming service's name, "format": "IMAX" / "IMAX 70mm" / "Dolby Cinema" or null, "blurb": "one line on why it's fun, no spoilers", "forWhom": "who it's likely for", "url": "its Wikipedia page, or else its official site", "imageUrl": "a direct link to its poster image, or null"}]}`,
    "- url: Wikipedia, or the official site. NOT IMDb or TMDB pages, which block the hub.",
    "- imageUrl: a direct poster image, such as https://image.tmdb.org/t/p/w500/... or https://upload.wikimedia.org/..., when you can find one. Otherwise null, and the hub looks for a poster on url.",
  ].join("\n");
}

export async function movies(argv: string[], config: AssistantConfig, runner: Runner): Promise<number> {
  const log = new JobLog(argv.includes("--verbose"));
  const post = postTarget(argv, channelWithScope(config, "movies", "household", "ops"));
  const agent = runner.agentFor(post ?? channelWithScope(config, "ops") ?? "");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: config.timezone });

  const history = familyHub(["movies", "history"]);
  if (history.status !== 0) { log.add(history.out.trim()); return finish({ ok: false, what: "movie picks", log, runner }); }
  const audienceFile = ws("context", "movies.md");
  const audience = existsSync(audienceFile) ? readFileSync(audienceFile, "utf8") : null;
  const file = join(STATE_DIR, "movie-picks.json");

  let result: { ok: boolean; out: string };
  try {
    result = writeAndPublish({ what: "movie picks", agent, session: `movies-${today.slice(0, 7)}`,
      prompt: moviesPrompt({ today, history: history.out, audience }), file,
      publish: ["movies", "publish", file], okWord: "MOVIES OK", log, runner });
  } catch (err) {
    log.add(`The agent couldn't be reached: ${(err as Error).message}`);
    return finish({ ok: false, what: "movie picks", log, runner });
  }

  if (post) {
    const outcome = result.ok ? result.out.trim().split("\n").filter(Boolean).slice(-2).join("\n") : `MOVIES FAILED:\n${problemLines(result.out)}`;
    try {
      runner.ask({
        agent, session: `movies-${today.slice(0, 7)}`, deliver: post, prompt: [
          `Now write a short post about those picks for the family's ${chatName(config.chat)} channel. Your whole reply is the post.`,
          "Include the 3 to 5 most exciting theater picks with dates (and IMAX or 70mm where it applies), 2 or 3 streaming highlights, and the result of publishing them to the hub:",
          outcome,
          `Mention that everyone can tap their dot on the hub's Movies tab to mark what they want to see. A few lines. ${chatStyle(config.chat)} Don't use any tools.`,
        ].join("\n"),
      });
    } catch (err) {
      log.add(`The post didn't go out: ${(err as Error).message}`);
      return finish({ ok: false, what: "movie picks' post", log, runner });
    }
  }
  return finish({ ok: result.ok, what: "movie picks", log, runner });
}
