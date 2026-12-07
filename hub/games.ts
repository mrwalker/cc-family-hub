/**
 * Hands the hub what a family's games show (the games stream component, docs/games.md).
 *
 *   family-hub games publish <file>   publishes the file as the hub's games data
 *
 * The file is { games: [{ id, name, emoji?, url?, app?, cards: [...] }] }; the hub checks it
 * and says what's wrong, line by line. Publishing replaces every game's cards, so a script
 * that owns one game should publish them all (there's one file for every game).
 *
 * Uses the hub-api secrets the pipeline publishes with. The last line is GAMES OK or
 * GAMES FAILED, and the exit code matches, so an assistant can tell.
 */

import { readFileSync } from "fs";
import { resolve } from "path";
import { hubApiSecrets } from "./context/household.js";

const TIMEOUT_MS = 60_000;

async function publish(body: string): Promise<{ ok: boolean; lines: string[] }> {
  const secrets = hubApiSecrets();
  if (!secrets?.url || !secrets.publishToken) throw new Error("No hub-api secrets (url and publishToken). See docs/outputs.md");
  const headers: Record<string, string> = { Authorization: `Bearer ${secrets.publishToken}`, "Content-Type": "application/json" };
  if (secrets.accessClientId && secrets.accessClientSecret) {
    headers["CF-Access-Client-Id"] = secrets.accessClientId;
    headers["CF-Access-Client-Secret"] = secrets.accessClientSecret;
  }
  const res = await fetch(new URL("/api/data/games", secrets.url), { method: "PUT", headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status >= 300 && res.status < 400) throw new Error(`redirected (${res.status}); check the hub-api service token`);
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("json")) throw new Error(`The hub answered ${res.status} without JSON`);
  const r = (await res.json()) as { error?: string; errors?: string[]; bytes?: number };
  if (res.status === 404) return { ok: false, lines: [`${r.error ?? "Not found"}. Games need cc-family-hub v2.18 or newer`] };
  if (!res.ok) return { ok: false, lines: r.errors?.length ? r.errors : [`${res.status}: ${r.error ?? "no reason given"}`] };
  return { ok: true, lines: [`Published ${r.bytes ?? body.length} bytes.`] };
}

async function main(): Promise<number> {
  const [what, file] = process.argv.slice(2);
  if (what !== "publish" || !file) {
    console.error("Usage: family-hub games publish <games.json>");
    return 1;
  }
  let body: string;
  try {
    body = readFileSync(resolve(process.cwd(), file), "utf8");
    JSON.parse(body);
  } catch (err) {
    console.log(`✗ Couldn't read ${file} as JSON: ${(err as Error).message}`);
    console.log("\nGAMES FAILED");
    return 1;
  }
  const r = await publish(body);
  for (const l of r.lines) console.log(r.ok ? l : `✗ ${l}`);
  console.log(r.ok ? "\nGAMES OK" : "\nGAMES FAILED");
  return r.ok ? 0 : 1;
}

main().then(code => process.exit(code), err => {
  console.log(`✗ ${(err as Error).message}`);
  console.log("\nGAMES FAILED");
  process.exit(1);
});
