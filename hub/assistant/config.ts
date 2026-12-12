/**
 * The assistant's part of family.yaml (hub.agent), as its scheduled jobs need it.
 * app/build.mjs validates the same section; this only reads it.
 */

import { readFileSync, existsSync } from "fs";
import { join } from "path";
import yaml from "js-yaml";
import { WORKSPACE } from "../paths.js";

export interface ChannelConfig {
  scope?: string; trip?: string; place?: string; game?: string; name?: string;
  /** The agent that answers in this channel, if not the default one. */
  agent?: string;
  /** A trip channel's briefing check, as a cron expression in the family's timezone. */
  briefing?: string;
}

/** When the host runs each job (cron expressions in the family's timezone), or off. */
export interface JobSchedule { daily: string | null; inbox: string | null; doctor: string | null; movies: string | null }

export const DEFAULT_JOBS: JobSchedule = { daily: "0 6 * * *", inbox: "*/2 * * * *", doctor: "17 * * * *", movies: "0 7 1 * *" };

export interface AssistantConfig {
  name: string;
  runner: "openclaw" | "command";
  /** The chat app: slack, discord, whatsapp, telegram, … (how messages are addressed and formatted). */
  chat: string;
  defaultAgent: string | null;
  commands: { ask?: string[]; post?: string[] } | null;
  channels: Record<string, ChannelConfig>;
  timezone: string;
  /** The family, by the names the assistant knows them by. */
  members: { id: string; name: string; role: "adult" | "child" }[];
  jobs: JobSchedule;
}

export function loadAssistantConfig(): AssistantConfig {
  const path = join(WORKSPACE, "family.yaml");
  if (!existsSync(path)) throw new Error(`No family.yaml at ${path}. Run this in your hub repo, or set HUB_WORKSPACE.`);
  const family = (yaml.load(readFileSync(path, "utf8")) ?? {}) as Record<string, any>;
  const a = family.hub?.agent;
  if (!a || typeof a !== "object" || !a.channels || !Object.keys(a.channels).length) {
    throw new Error("family.yaml has no hub.agent.channels, so there's no assistant to run (docs/assistant.md)");
  }
  const argv = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.trim().split(/\s+/) : undefined);
  return {
    name: typeof a.name === "string" && a.name.trim() ? a.name.trim() : "Assistant",
    runner: a.runner === "command" ? "command" : "openclaw",
    chat: typeof a.chat === "string" && a.chat.trim() ? a.chat.trim().toLowerCase() : "slack",
    defaultAgent: typeof a.defaultAgent === "string" ? a.defaultAgent : null,
    commands: a.commands ? { ask: argv(a.commands.ask), post: argv(a.commands.post) } : null,
    channels: a.channels,
    timezone: String(family.family?.timezone ?? family.timezone ?? "UTC"),
    members: (Array.isArray(family.members) ? family.members : []).map((m: any) => ({
      id: String(m.id), name: String(m.shortName || m.name || m.id).split(" ")[0], role: m.role === "child" ? "child" : "adult",
    })),
    jobs: jobSchedule(a.jobs, a.channels),
  };
}

/**
 * hub.agent.jobs: each job's cron expression, `false` to turn it off, or left out for the
 * default. Movies are on by default only with a movies channel to post them in.
 */
function jobSchedule(jobs: Record<string, unknown> | undefined, channels: Record<string, ChannelConfig>): JobSchedule {
  const pick = (k: keyof JobSchedule) => {
    const v = jobs?.[k];
    if (v === false) return null;
    if (typeof v === "string" && v.trim()) return v.trim();
    if (k === "movies" && !Object.values(channels).some(c => c.scope === "movies")) return null;
    return DEFAULT_JOBS[k];
  };
  return { daily: pick("daily"), inbox: pick("inbox"), doctor: pick("doctor"), movies: pick("movies") };
}

/** The first channel with this scope, or null. */
export function channelWithScope(config: AssistantConfig, ...scopes: string[]): string | null {
  for (const scope of scopes) {
    const hit = Object.entries(config.channels).find(([, c]) => c.scope === scope);
    if (hit) return hit[0];
  }
  return null;
}

/** Where jobs report problems and where the assistant answers the hub's inbox: the ops channel. */
export function opsChannel(config: AssistantConfig): string {
  const ops = channelWithScope(config, "ops");
  if (!ops) throw new Error("hub.agent.channels has no { scope: ops } channel; the assistant's jobs need one (docs/assistant.md)");
  return ops;
}

/** How a message to a channel is addressed, for OpenClaw's --target and --reply-to. */
export function chatTarget(chat: string, channel: string): string {
  return ["slack", "discord", "mattermost"].includes(chat) && !channel.includes(":") ? `channel:${channel}` : channel;
}

/** One line telling the agent how to format a post for this chat app. */
export function chatStyle(chat: string): string {
  const plain = "short lines, no tables, no headings";
  switch (chat) {
    case "slack": return `Plain Slack text: *bold* with single asterisks, ${plain}.`;
    case "whatsapp": return `Plain WhatsApp text: *bold* with single asterisks, ${plain}.`;
    case "discord":
    case "mattermost":
    case "matrix": return `Plain ${chat[0].toUpperCase()}${chat.slice(1)} text: **bold** with double asterisks, ${plain}.`;
    default: return `Plain text: ${plain}, no markdown.`;
  }
}

/** "Slack", "Discord", … for prompts. */
export function chatName(chat: string): string {
  return chat === "whatsapp" ? "WhatsApp" : chat[0].toUpperCase() + chat.slice(1);
}

/** Bold text, as this chat app writes it. */
export function chatBold(chat: string, text: string): string {
  return ["discord", "mattermost", "matrix"].includes(chat) ? `**${text}**` : ["slack", "whatsapp"].includes(chat) ? `*${text}*` : text;
}
