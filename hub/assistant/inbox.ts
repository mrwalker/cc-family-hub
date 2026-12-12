/**
 * Questions asked on the hub (its Ask button, a trip app's or a game's Ask panel) → the
 * chat → the agent → back to the hub. Run every few minutes by the host's scheduler; the
 * agent is woken only when someone has asked something.
 *
 *   family-hub assistant inbox [--to <channel>]     --to posts everything to one channel (a test)
 *
 * For each question: claim it (so two runs don't answer it twice), post it in the channel
 * its trip, home or game maps to, have that channel's agent answer, post the answer under
 * the question, and hand it to the hub. A question that fails stays claimed, and the hub
 * offers it again in 15 minutes.
 */

import { chatBold, chatStyle, opsChannel, type AssistantConfig } from "./config.js";
import type { Runner } from "./runner.js";
import { familyHub, flagValue, quote } from "./util.js";

export interface Question {
  id: string; thread: string; by: string; body: string; channel: string | null;
  scope: string; scopeLabel: string; via: "hub" | "trip-app" | "game-app";
  earlier: { by: string; body: string }[];
}

/** What the agent is asked for one question. */
export function questionPrompt(m: Question, chat: string, opsId: string): string {
  const where = m.via === "trip-app" ? "the trip app" : m.via === "game-app" ? `the ${m.scopeLabel} app` : "the hub";
  const game = String(m.scope).startsWith("game:");
  return [
    `${m.by} asked you this on ${where}'s Ask box${m.via === "game-app" ? "" : ` (${m.scopeLabel})`}. They'll read your answer there, and it's posted in this channel (id ${m.channel ?? opsId}) too.`,
    ...(m.earlier.length ? ["", "The conversation so far:", ...m.earlier.map(e => `${e.by}: ${e.body}`)] : []),
    "", `${m.by}: ${m.body}`, "",
    game
      ? "If they ask you to change something, do it with your usual tools and say what you did."
      : `If they ask you to add or change something, do it with your hub commands, saying who asked with --for "${m.by}", and say what you did.`,
    `Answer them directly in under 120 words. ${chatStyle(chat)} Your reply is the answer itself: no preamble.`,
  ].join("\n");
}

export async function inbox(argv: string[], config: AssistantConfig, runner: Runner): Promise<number> {
  const ops = opsChannel(config);
  const to = flagValue(argv, "--to");
  const hub = (args: string[], input?: string) => {
    const r = familyHub([...args, "--channel", ops], input);
    if (r.status !== 0) throw Object.assign(new Error(r.out.trim().split("\n").slice(-2).join(" ")), { out: r.out });
    return r.out;
  };

  let questions: Question[];
  try {
    questions = JSON.parse(hub(["inbox", "poll", "--json"]).split("\n").find(l => l.startsWith("[")) ?? "[]");
  } catch (err) {
    console.log(`:warning: Couldn't read the hub's questions.\n\`\`\`\n${String((err as { out?: string }).out ?? (err as Error).message).trim().slice(-500)}\n\`\`\``);
    return 1;
  }
  if (!questions.length) { console.log(runner.quiet); return 0; }

  const problems: string[] = [];
  for (const m of questions) {
    try {
      if (!hub(["inbox", "claim", m.id]).includes(m.id)) continue;   // another run has it
      const channel = to ?? m.channel ?? ops;
      const agent = runner.agentFor(m.channel ?? ops);
      const where = m.via === "trip-app" ? "the trip app" : m.via === "game-app" ? `the ${m.scopeLabel} app` : "the hub";
      const asked = runner.post(channel, `${chatBold(config.chat, m.by)} asked on ${where}:\n${quote(m.body)}`);
      const answer = runner.ask({ agent, session: `hub-ask-${m.thread}`, prompt: questionPrompt(m, config.chat, ops) });
      if (!answer) throw new Error("the agent gave no answer");
      runner.post(channel, answer, asked);
      hub(["inbox", "reply", m.id, "--text", "-"], answer);
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message: string };
      problems.push(`${m.id} (${m.by}: "${m.body.slice(0, 60)}"): ${String(e.stdout || e.stderr || e.message).trim().split("\n").slice(-2).join(" ").slice(0, 300)}`);
    }
  }
  if (problems.length) {
    console.log(`:warning: ${problems.length} hub question(s) weren't answered; they'll be tried again in 15 minutes.\n${problems.map(p => `• ${p}`).join("\n")}`);
    return 1;
  }
  console.log(runner.quiet);
  return 0;
}
