// catalog.yaml lists what Homestream can do. It must match the code and the docs, and the
// diagram drawn from it must be current.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COMPONENT_IDS } from "../app/worker/components/index.js";
import { loadCatalog, render, OUT } from "../scripts/diagram.mjs";

const ROOT = join(import.meta.dirname, "..");
const catalog = loadCatalog();
const ids = list => list.map(x => x.id).sort();
const tableIds = file => [...readFileSync(join(ROOT, file), "utf8").matchAll(/^\| \[`([a-z0-9-]+)`\]/gm)].map(m => m[1]).sort();

test("catalog: every component in the Worker, and no others", () => {
  assert.deepEqual(ids(catalog.components), [...COMPONENT_IDS].sort());
});

test("catalog: every input and output in the docs' tables, and no others", () => {
  assert.deepEqual(ids(catalog.inputs), tableIds("docs/inputs.md"));
  assert.deepEqual(ids(catalog.outputs), tableIds("docs/outputs.md"));
});

test("catalog: entries are complete and their links resolve", () => {
  const inputIds = new Set(ids(catalog.inputs));
  for (const c of catalog.components) {
    assert.ok(c.name && c.summary, `components.${c.id}: needs a name and a summary`);
    assert.ok(c.sample?.headline && c.sample?.detail, `components.${c.id}: needs a sample with a headline and detail`);
    for (const from of c.from) assert.ok(inputIds.has(from), `components.${c.id}.from: no input "${from}"`);
  }
  for (const [section, list] of [["inputs", catalog.inputs], ["outputs", catalog.outputs]]) {
    for (const e of list) {
      assert.ok(e.name && e.summary && e.status, `${section}.${e.id}: needs a name, summary and status`);
      assert.ok(existsSync(join(ROOT, e.docs.split("#")[0])), `${section}.${e.id}.docs: ${e.docs} doesn't exist`);
    }
  }
  for (const o of catalog.outputs) assert.ok(["screen", "app", "push"].includes(o.kind), `outputs.${o.id}.kind: "${o.kind}"`);
});

test("catalog: the diagram is current (run `npm run diagram`)", () => {
  for (const [layout, path] of Object.entries(OUT)) {
    assert.equal(readFileSync(path, "utf8"), render(catalog, layout), `${path}: out of date`);
  }
});
