// A hub repo installs Homestream from GitHub, and npm packs it by .gitignore. Everything the
// pipeline loads at run time must be in that pack, or a family's publish fails after an upgrade.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");

test("npm pack ships every input and output integration", () => {
  const packed = new Set(JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0].files.map(f => f.path));
  const tracked = execFileSync("git", ["ls-files", "integrations", "hub", "app", "bin"], { cwd: ROOT, encoding: "utf8" })
    .trim().split("\n").filter(f => /\.(ts|js|mjs)$/.test(f));
  const missing = tracked.filter(f => !packed.has(f));
  assert.deepEqual(missing, [], `left out of the package: ${missing.join(", ")}. Check .gitignore`);
  assert.ok(packed.has("integrations/outputs/hub-api/index.ts"));
});
