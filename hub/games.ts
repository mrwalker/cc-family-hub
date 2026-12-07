/**
 * Hands the hub what a family's games show (the games stream component, docs/games.md).
 *
 *   family-hub games publish <file>   publishes the file as the hub's games data
 *   family-hub games uploads <game> --to <dir>
 *                                     saves the pictures the family sent from that game's app
 *                                     (docs/games.md#sending-screenshots) under <dir>/<member>/<date>/,
 *                                     then marks them taken (which deletes them from the hub)
 *
 * The file is { games: [{ id, name, emoji?, url?, app?, cards: [...] }] }; the hub checks it
 * and says what's wrong, line by line. Publishing replaces every game's cards, so a script
 * that owns one game should publish them all (there's one file for every game).
 *
 * Uses the hub-api secrets the pipeline publishes with. The last line is GAMES OK or
 * GAMES FAILED, and the exit code matches, so an assistant can tell.
 */

import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { hubApiSecrets } from "./context/household.js";

const TIMEOUT_MS = 60_000;

interface Upload { id: string; game: string; member: string; name: string; type: string; size: number; at: string }

function hubRequest(): { url: string; headers: Record<string, string> } {
  const secrets = hubApiSecrets();
  if (!secrets?.url || !secrets.publishToken) throw new Error("No hub-api secrets (url and publishToken). See docs/outputs.md");
  const headers: Record<string, string> = { Authorization: `Bearer ${secrets.publishToken}` };
  if (secrets.accessClientId && secrets.accessClientSecret) {
    headers["CF-Access-Client-Id"] = secrets.accessClientId;
    headers["CF-Access-Client-Secret"] = secrets.accessClientSecret;
  }
  return { url: secrets.url, headers };
}

async function call(path: string, method = "GET"): Promise<Response> {
  const { url, headers } = hubRequest();
  const res = await fetch(new URL(path, url), { method, headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status >= 300 && res.status < 400) throw new Error(`redirected (${res.status}); check the hub-api service token`);
  if (!res.ok) {
    const r = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(`${path}: ${res.status} ${r.error ?? ""}`.trim() + (res.status === 404 ? ". Uploads need cc-family-hub v2.21 or newer" : ""));
  }
  return res;
}

/** Saves each waiting picture, then marks it taken. Returns what it saved. */
async function uploads(game: string, dir: string): Promise<{ ok: boolean; lines: string[] }> {
  const list = ((await (await call(`/api/data/uploads?game=${encodeURIComponent(game)}`)).json()) as { uploads: Upload[] }).uploads;
  if (!list.length) return { ok: true, lines: ["No new pictures."] };
  const by: Record<string, number> = {};
  const lines: string[] = [];
  let ok = true;
  for (const u of list) {
    try {
      const bytes = Buffer.from(await (await call(`/api/data/uploads/${u.id}`)).arrayBuffer());
      const day = u.at.slice(0, 10), time = u.at.slice(11, 19).replace(/:/g, "");
      const folder = join(dir, u.member, day);
      mkdirSync(folder, { recursive: true });
      const file = join(folder, `${time}-${u.id.slice(2, 8)}-${u.name.replace(/[^\w .()-]/g, "_")}`);
      writeFileSync(file, bytes);
      await call(`/api/data/uploads/${u.id}/taken`, "POST");
      by[u.member] = (by[u.member] ?? 0) + 1;
      lines.push(`Saved ${file}`);
    } catch (err) {
      ok = false;
      lines.push(`${u.id} from ${u.member}: ${(err as Error).message}`);
    }
  }
  lines.unshift(`New pictures: ${Object.entries(by).map(([m, n]) => `${m} ${n}`).join(", ") || "none saved"}.`);
  return { ok, lines };
}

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
  const [what, file, ...rest] = process.argv.slice(2);
  if (what === "uploads" && file) {
    const to = rest[rest.indexOf("--to") + 1];
    if (!rest.includes("--to") || !to) { console.error("Usage: family-hub games uploads <game> --to <dir>"); return 1; }
    const r = await uploads(file, resolve(process.cwd(), to));
    for (const l of r.lines) console.log(r.ok || l.startsWith("Saved") || l.startsWith("New") ? l : `✗ ${l}`);
    console.log(r.ok ? "\nGAMES OK" : "\nGAMES FAILED");
    return r.ok ? 0 : 1;
  }
  if (what !== "publish" || !file) {
    console.error("Usage: family-hub games publish <games.json> | family-hub games uploads <game> --to <dir>");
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
