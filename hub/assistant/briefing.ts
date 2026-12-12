/**
 * A trip's briefing in its channel, when one is due. Run daily by the host's scheduler; the
 * agent is woken only on the days there's something to post.
 *
 *   family-hub assistant briefing --channel <trip channel> [--force] [--dry-run] [--to <channel>]
 *
 * How often: the first Monday of the month when the trip is more than 60 days out, every
 * Monday inside 60 days, Mondays and Thursdays inside 30, daily inside 7 and during the
 * trip, and once the day after it ends. --force posts regardless; --dry-run prints the
 * prompt and posts nothing; --to posts somewhere else (a test).
 *
 * The facts come from the hub (`family-hub trip brief`) and the forecast from Open-Meteo,
 * both fetched here; the agent only writes them up. (Left to look up the weather itself, an
 * agent got it wrong.)
 */

import { chatStyle, type AssistantConfig } from "./config.js";
import type { Runner } from "./runner.js";
import { familyHub, flagValue } from "./util.js";

interface Facts {
  name: string; destination: string | null; timezone: string; today: string; start: string; end: string;
  phase: "before" | "during" | "after"; daysUntil: number; day?: number; days: number; endedDaysAgo?: number;
}

export type BriefingKind = "during" | "wrap-up" | "final week" | "month out" | "far out";

/** Which briefing is due today, or null. */
export function briefingDue(f: Pick<Facts, "phase" | "daysUntil" | "endedDaysAgo" | "today">): BriefingKind | null {
  const weekday = new Date(`${f.today}T12:00:00Z`).getUTCDay();   // 1 = Monday
  if (f.phase === "during") return "during";
  if (f.phase === "after") return f.endedDaysAgo === 1 ? "wrap-up" : null;
  if (f.daysUntil <= 7) return "final week";
  if (f.daysUntil <= 30) return [1, 4].includes(weekday) ? "month out" : null;
  return weekday === 1 && (f.daysUntil <= 60 || Number(f.today.slice(8)) <= 7) ? "far out" : null;
}

const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** The forecast for the trip's place, one line; null when it can't be had. */
async function forecast(place: string, timezone: string, from: string, until: string): Promise<string | null> {
  try {
    const get = async (url: string) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(String(res.status));
      return res.json() as Promise<any>;
    };
    // "Sevierville & Pigeon Forge, TN" → "Sevierville": the geocoder wants one town.
    const town = String(place).split(/[,&]/)[0].trim();
    const hit = (await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(town)}`)).results?.[0];
    if (!hit) return null;
    const f = await get(`https://api.open-meteo.com/v1/forecast?latitude=${hit.latitude}&longitude=${hit.longitude}`
      + `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&temperature_unit=fahrenheit`
      + `&timezone=${encodeURIComponent(timezone)}&start_date=${from}&end_date=${until}`);
    const d = f.daily;
    if (!d?.time?.length) return null;
    const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    const days = d.time.map((t: string, i: number) => `${day(t)} high ${Math.round(d.temperature_2m_max[i])}°F, low ${Math.round(d.temperature_2m_min[i])}°F, rain ${d.precipitation_probability_max[i] ?? "?"}%`);
    return `forecast for ${[hit.name, hit.admin1, hit.country].filter(Boolean).join(", ")}: ${days.join("; ")}`;
  } catch { return null; }
}

/** The briefing's prompt: the facts as they are, and how to write them up. */
export function briefingPrompt(o: { kind: BriefingKind; facts: Facts; text: string; weather: string | null; calendar: string[]; chat: string }): string {
  const { kind, facts, weather } = o;
  return [
    "Write today's trip briefing for this trip's channel. Your whole reply is the post: no preamble, and nothing about what you did.",
    "",
    "Facts from the hub, true right now. Use them as they are; don't add plans that aren't listed:",
    "",
    o.text,
    ...(weather ? [weather] : []),
    ...(o.calendar.length ? ["on the family calendar:", ...o.calendar] : []),
    "",
    "Write it like this:",
    kind === "during" ? `- First line: "Day ${facts.day} of ${facts.days}" with one fitting emoji.`
      : kind === "wrap-up" ? "- First line: a warm welcome home, with one fitting emoji."
      : `- First line: the countdown (${facts.daysUntil} days to go) with one fitting emoji.`,
    ...(weather ? ["- One line of weather from the forecast above: the range of highs and lows in °F, and which days rain is 40% or more likely. Use only those numbers; don't look anything up."] : []),
    ...(kind === "during" ? ["- Today's plan, as a short list with times. Then tomorrow's in one line, if listed.", "- The quest scores: the top three, in one line, if anyone has points."] : []),
    ...(kind === "final week" ? ["- When we leave, from the departure line and the calendar (flights, check-in), in one line.", "- Tomorrow's plan in one line, if listed.", "- Packing: one line. Kindly name anyone who hasn't started (0 packed)."] : []),
    ...(kind === "wrap-up" ? ["- The final quest scores: the top three.", "- Ask everyone to add their photos to the shared album."] : ["- \"Still to book or ask\": a short list, if there are any."]),
    ...(kind === "month out" || kind === "far out" ? ["- One line on what's on the hub so far (restaurants, things to do, ideas), and an invitation to add more."] : []),
    "- Last line: \"Mention me here to add a restaurant, something to do, or an idea.\"",
    "",
    `Keep it under 130 words. ${chatStyle(o.chat)} Don't use any tools.`,
  ].join("\n");
}

export async function briefing(argv: string[], config: AssistantConfig, runner: Runner): Promise<number> {
  const channel = flagValue(argv, "--channel");
  if (!channel) { console.log("Usage: family-hub assistant briefing --channel <trip channel id> [--force] [--dry-run] [--to <channel id>]"); return 2; }
  const to = flagValue(argv, "--to") ?? channel;
  const agent = runner.agentFor(channel);
  const hub = (...args: string[]) => {
    const r = familyHub([...args, "--channel", channel]);
    if (r.status !== 0) throw new Error(r.out.trim().slice(-600));
    return r.out;
  };

  let facts: Facts, text: string;
  try {
    facts = JSON.parse(hub("trip", "brief", "--json").split(/\nTRIP OK/)[0]);
  } catch (err) {
    console.log(`:warning: The ${agent} briefing couldn't read the hub.\n\`\`\`\n${(err as Error).message}\n\`\`\``);
    return 1;
  }
  const due = briefingDue(facts);
  if (!due && !argv.includes("--force")) { console.log(runner.quiet); return 0; }
  const kind = due ?? "far out";
  text = hub("trip", "brief").split(/\nTRIP OK/)[0].trim();

  const horizon = addDays(facts.today, 15);
  const place = facts.destination ?? facts.name;
  const weather = kind === "during" ? await forecast(place, facts.timezone, facts.today, addDays(facts.today, 1) > facts.end ? facts.end : addDays(facts.today, 1))
    : kind === "final week" && facts.start <= horizon ? await forecast(place, facts.timezone, facts.start, facts.end < horizon ? facts.end : horizon)
    : null;
  const days = kind === "during" ? [facts.today, addDays(facts.today, 1)] : kind === "final week" ? [addDays(facts.start, -1), facts.start] : [];
  let calendar: string[] = [];
  if (days.length) {
    try {
      const out = hub("calendar", "--json");
      const { events } = JSON.parse(out.split("\n").find(l => l.startsWith("{")) ?? "{}");
      calendar = (events ?? []).filter((e: any) => days.includes(e.day))
        .map((e: any) => `- ${e.day} ${e.allDay ? "all day" : `${e.start}${e.end ? `–${e.end}` : ""}`}: ${e.title}${e.location ? ` @ ${e.location}` : ""}`);
    } catch { /* the briefing goes without it */ }
  }
  const prompt = briefingPrompt({ kind, facts, text, weather, calendar, chat: config.chat });

  if (argv.includes("--dry-run")) {
    console.log(`[${kind}] would post to ${to} as ${agent}:\n\n${prompt}`);
    return 0;
  }
  try {
    runner.ask({ agent, session: "briefings", prompt, deliver: to });
    console.log(runner.quiet);
    return 0;
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message: string };
    console.log(`:warning: The ${agent} briefing didn't post.\n\`\`\`\n${String(e.stderr || e.stdout || e.message).trim().slice(-600)}\n\`\`\``);
    return 1;
  }
}
