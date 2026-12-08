// bin/family-hub.mjs init scaffolds a family's hub repo: the Worker template, the example
// family, and nothing a new family shouldn't start with. The result has to build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(repo, "bin", "family-hub.mjs");
const BUILD = join(repo, "app", "build.mjs");
const VERSION = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version;

function init() {
  const dest = join(mkdtempSync(join(tmpdir(), "hub-init-")), "our-hub");
  const out = execFileSync(process.execPath, [CLI, "init", dest], { stdio: "pipe" }).toString();
  return { dest, out };
}

test("init scaffolds a hub repo pinned to this version", () => {
  const { dest, out } = init();
  assert.match(out, /Created .*our-hub/);
  for (const f of ["worker.js", "wrangler.jsonc", "CLAUDE.md", ".gitignore", ".env.example", "secrets.example.yaml",
                   join(".claude", "commands", "daily-plan.md"), join("workspace", "family.yaml"), join("workspace", "members", "alex.yaml")]) {
    assert.ok(existsSync(join(dest, f)), `${f} should exist`);
  }
  const pkg = JSON.parse(readFileSync(join(dest, "package.json"), "utf8"));
  assert.equal(pkg.name, "our-hub");
  assert.equal(pkg.dependencies["cc-family-hub"], `github:mrwalker/cc-family-hub#v${VERSION}`);
  assert.match(readFileSync(join(dest, "wrangler.jsonc"), "utf8"), /"name": "our-hub"/);
});

test("init leaves out runtime state and the legacy YAML lists", () => {
  const { dest } = init();
  for (const f of [join("workspace", "state"), join("workspace", "trips.yaml"), join("workspace", "escape-rooms.yaml"), join("workspace", "movies.yaml")]) {
    assert.ok(!existsSync(join(dest, f)), `${f} should not be copied`);
  }
});

test("a fresh hub repo builds, and names no one but the Riveras", () => {
  const { dest } = init();
  execFileSync(process.execPath, [BUILD], { cwd: dest, stdio: "pipe" });
  const config = JSON.parse(readFileSync(join(dest, ".generated", "hub-config.json"), "utf8"));
  assert.equal(config.title, "Rivera Family Hub");
  assert.deepEqual(config.members.map(m => m.id), ["alex", "jordan", "sam", "riley"]);
  for (const m of config.members) for (const e of m.emails) assert.match(e, /@(example\.com|group\.calendar\.google\.com)$/, e);
});

test("the example trip registers and builds, so a family has something to copy", () => {
  const { dest } = init();
  assert.ok(existsSync(join(dest, "example-trip", "trip-data.js")));
  const fy = join(dest, "workspace", "family.yaml");
  writeFileSync(fy, readFileSync(fy, "utf8").replace("  tripApps: []", `  tripApps:
    - { trip: "beach-jul-2027", path: "/example-trip/", appId: "beach-2027", guests: [grandma] }`));
  execFileSync(process.execPath, [BUILD], { cwd: dest, stdio: "pipe" });
  const config = JSON.parse(readFileSync(join(dest, ".generated", "hub-config.json"), "utf8"));
  const app = config.tripApps[0];
  assert.equal(app.appId, "beach-2027");
  assert.equal(app.summary.title, "Beach");
  assert.equal(app.summary.hero, "/example-trip/img/hero.jpg");
  assert.deepEqual(app.players, ["alex", "jordan", "sam", "riley", "grandma"]);
  assert.ok(existsSync(join(dest, ".generated", "site", "example-trip", "index.html")));
});

test("init refuses a folder that isn't empty", () => {
  const { dest } = init();
  assert.throws(() => execFileSync(process.execPath, [CLI, "init", dest], { stdio: "pipe" }), /isn't empty/);
});
