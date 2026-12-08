// A trip app's plan can say whom an item is for: `who` names members or groups
// (window.TRIP.groups). The build checks the names and hands member ids to the hub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUILD = join(repo, "app", "build.mjs");

function build(item, groups = [{ id: "kids", name: "Kids", members: ["sam", "riley"] }]) {
  const root = mkdtempSync(join(tmpdir(), "hub-plan-"));
  cpSync(join(repo, "workspace.example"), join(root, "workspace"), { recursive: true });
  const fy = join(root, "workspace", "family.yaml");
  writeFileSync(fy, readFileSync(fy, "utf8").replace("  tripApps: []",
    '  tripApps:\n    - { trip: "ski-dec-2026", path: "/ski/", appId: "ski-2026" }'));
  mkdirSync(join(root, "ski"));
  writeFileSync(join(root, "ski", "index.html"), "<!DOCTYPE html>");
  const TRIP = {
    id: "ski-2026", title: "Ski", start: "2026-12-26", end: "2026-12-28",
    members: ["alex", "jordan", "sam", "riley"].map(id => ({ id, name: id, color: "#000" })),
    groups, categories: [], quests: [], packing: [],
    days: [{ date: "2026-12-27", title: "Day", items: [item] }],
  };
  writeFileSync(join(root, "ski", "trip-data.js"), `window.TRIP = ${JSON.stringify(TRIP)};`);
  execFileSync(process.execPath, [BUILD], { cwd: root, stdio: "pipe" });
  const config = JSON.parse(readFileSync(join(root, ".generated", "hub-config.json"), "utf8"));
  return config.tripApps[0].summary;
}

test("who names members and groups; the summary gets member ids", () => {
  const s = build({ time: "09:00", title: "Lesson", who: ["kids", "alex", "sam"], tags: ["!Book"] });
  assert.deepEqual(s.days[0].items[0].who, ["sam", "riley", "alex"]);
  assert.deepEqual(s.flags, [{ date: "2026-12-27", title: "Lesson", flag: "Book", who: ["sam", "riley", "alex"] }]);
});

test("an item without who is for everyone", () => {
  const s = build({ time: "09:00", title: "Breakfast" });
  assert.equal("who" in s.days[0].items[0], false);
});

test("a who that names nobody fails the build", () => {
  assert.throws(() => build({ title: "Lesson", who: ["kidz"] }),
    e => /who: "kidz" is neither a member nor a group/.test(e.stderr));
});

test("a group with a stranger in it fails the build", () => {
  assert.throws(() => build({ title: "x" }, [{ id: "kids", name: "Kids", members: ["pat"] }]),
    e => /groups\.kids: "pat" is not one of its members/.test(e.stderr));
});
