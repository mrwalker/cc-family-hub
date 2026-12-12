/**
 * How the assistant's scheduled jobs reach the family's agent and chat (docs/assistant.md).
 *
 * The jobs (hub/assistant/*.ts) do every step in code and wake the agent only to write: a
 * briefing, an answer, the week's plan. They talk to the agent through a Runner, chosen by
 * `hub.agent.runner` in family.yaml:
 *
 *   openclaw   OpenClaw on the host: `openclaw agent` for a turn, `openclaw message send`
 *              to post. Which chat app it posts to is `hub.agent.chat`.
 *   command    Any agent: two programs you name in `hub.agent.commands`.
 *                ask:  <program> --agent A --session S --prompt-file F [--deliver CHANNEL]
 *                      prints the agent's reply; with --deliver it also posts it there.
 *                post: <program> --channel C --text-file F [--reply-to ID]
 *                      posts the text and prints the message's id (or nothing).
 */

import { execFileSync } from "child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { chatTarget, type AssistantConfig } from "./config.js";

export interface AskOptions {
  agent: string;
  /** Turns with the same session continue one conversation. */
  session: string;
  prompt: string;
  /** Also post the reply in this channel, as the agent. */
  deliver?: string;
  timeoutSeconds?: number;
}

export interface Runner {
  /** One agent turn. Returns the reply ("" if the runner couldn't read it back). */
  ask(o: AskOptions): string;
  /** Posts text in a channel. Returns the message's id when the chat gives one, for replies. */
  post(channel: string, text: string, replyTo?: string | null): string | null;
  /** Which agent answers in a channel. */
  agentFor(channel: string): string;
  /** What a scheduled job prints when it has nothing to report, so nothing is posted. */
  quiet: string;
}

const PATH = ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean).join(":");
// Where OpenClaw is: its command, and its home (openclaw.json). Set them to try another.
const OPENCLAW = () => process.env.OPENCLAW_BIN || "openclaw";
const OPENCLAW_HOME = () => process.env.OPENCLAW_HOME || join(homedir(), ".openclaw");

function exec(cmd: string, args: string[], timeoutSeconds = 360): string {
  return execFileSync(cmd, args, {
    encoding: "utf8", env: { ...process.env, PATH }, stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutSeconds * 1000, maxBuffer: 16 * 1024 * 1024,
  });
}

function tempFile(name: string, text: string): string {
  const file = join(mkdtempSync(join(tmpdir(), "hub-assistant-")), name);
  writeFileSync(file, text);
  return file;
}

/** The first JSON object in a program's output (CLIs often print a banner first). */
function jsonIn(out: string): Record<string, any> | null {
  const at = out.indexOf("{");
  if (at < 0) return null;
  try { return JSON.parse(out.slice(at)); } catch { return null; }
}

export function openclawRunner(config: AssistantConfig): Runner {
  const chat = config.chat;
  /** Agents bound to channels in openclaw.json, when the channel doesn't name one. */
  let bindings: { agentId?: string; match?: { channel?: string; peer?: { id?: string } } }[] | null = null;
  const bound = (channel: string) => {
    if (!bindings) {
      try {
        const c = JSON.parse(readFileSync(join(OPENCLAW_HOME(), "openclaw.json"), "utf8"));
        bindings = Array.isArray(c.bindings) ? c.bindings : [];
      } catch { bindings = []; }
    }
    return bindings!.find(b => b.match?.channel === chat && b.match?.peer?.id === channel)?.agentId ?? null;
  };
  return {
    quiet: "NO_REPLY",
    agentFor: channel => config.channels[channel]?.agent ?? bound(channel) ?? config.defaultAgent ?? "main",
    ask({ agent, session, prompt, deliver, timeoutSeconds = 300 }) {
      const args = ["agent", "--agent", agent, "--session-key", session, "--message-file", tempFile("prompt.md", prompt),
        "--json", "--timeout", String(timeoutSeconds)];
      if (deliver) args.push("--deliver", "--reply-channel", chat, "--reply-to", chatTarget(chat, deliver));
      const j = jsonIn(exec(OPENCLAW(), args, timeoutSeconds + 60));
      return String(j?.result?.meta?.finalAssistantVisibleText ?? j?.result?.text ?? "").trim();
    },
    post(channel, text, replyTo = null) {
      const out = exec(OPENCLAW(), ["message", "send", "--channel", chat, "--target", chatTarget(chat, channel),
        "--message", text, "--json", ...(replyTo ? ["--reply-to", replyTo] : [])], 120);
      const j = jsonIn(out);
      return j ? (j.messageId ?? j.result?.messageId ?? j.payload?.messageId ?? j.ts ?? j.result?.ts ?? null) : null;
    },
  };
}

export function commandRunner(config: AssistantConfig): Runner {
  const { ask, post } = config.commands ?? {};
  if (!ask?.length || !post?.length) throw new Error("hub.agent.runner is command, so family.yaml needs hub.agent.commands.ask and .post (docs/assistant.md)");
  return {
    quiet: "",
    agentFor: channel => config.channels[channel]?.agent ?? config.defaultAgent ?? "assistant",
    ask({ agent, session, prompt, deliver, timeoutSeconds = 300 }) {
      const args = [...ask.slice(1), "--agent", agent, "--session", session, "--prompt-file", tempFile("prompt.md", prompt),
        ...(deliver ? ["--deliver", deliver] : [])];
      return exec(ask[0], args, timeoutSeconds + 60).trim();
    },
    post(channel, text, replyTo = null) {
      const out = exec(post[0], [...post.slice(1), "--channel", channel, "--text-file", tempFile("text.md", text),
        ...(replyTo ? ["--reply-to", replyTo] : [])], 120).trim();
      return out || null;
    },
  };
}

export function runnerFor(config: AssistantConfig): Runner {
  return config.runner === "command" ? commandRunner(config) : openclawRunner(config);
}
