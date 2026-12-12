/** What the assistant's jobs share: running family-hub commands, and a quiet log. */

import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

export const BIN = fileURLToPath(new URL("../../bin/family-hub.mjs", import.meta.url));

export interface Ran { status: number; out: string }

/** Runs a family-hub command in this hub repo; stdout and stderr together. */
export function familyHub(args: string[], input?: string, timeoutSeconds = 600): Ran {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    encoding: "utf8", input, cwd: process.cwd(), env: process.env, timeout: timeoutSeconds * 1000, maxBuffer: 16 * 1024 * 1024,
  });
  return { status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? `\n${r.error.message}` : ""}` };
}

/**
 * A scheduled job's log. A scheduler such as OpenClaw's posts whatever a job prints, so
 * a job keeps its log to itself and prints it only when something went wrong (or with
 * --verbose, for a person at a terminal).
 */
export class JobLog {
  private lines: string[] = [];
  constructor(private verbose: boolean) {}
  add(text: string) {
    this.lines.push(text);
    if (this.verbose) console.error(text);
  }
  tail(chars = 1500): string {
    const all = this.lines.join("\n").trim();
    return all.length > chars ? `…${all.slice(-chars)}` : all;
  }
}

/**
 * The JSON object in an agent's reply: the whole reply, or the inside of a ``` block, or
 * from the first { to the last }. Null when there isn't one that parses.
 */
export function jsonInReply(reply: string): Record<string, unknown> | null {
  const tries = [reply.trim()];
  const fence = reply.match(/```(?:json|yaml)?\s*\n([\s\S]*?)```/);
  if (fence) tries.push(fence[1].trim());
  const a = reply.indexOf("{"), b = reply.lastIndexOf("}");
  if (a >= 0 && b > a) tries.push(reply.slice(a, b + 1));
  for (const t of tries) {
    try {
      const v = JSON.parse(t);
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch { /* next */ }
  }
  return null;
}

export const quote = (s: string) => s.split("\n").map(l => `> ${l}`).join("\n");

export const flagValue = (argv: string[], name: string): string | null =>
  argv.includes(name) ? (argv[argv.indexOf(name) + 1] ?? null) : null;

/** The lines a failed command printed that say what's wrong (✗ lines and the FAILED line). */
export function problemLines(out: string): string {
  const lines = out.split("\n").filter(l => /✗|FAILED|^\s+- /.test(l));
  return (lines.length ? lines : out.trim().split("\n").slice(-6)).join("\n").slice(0, 1500);
}
