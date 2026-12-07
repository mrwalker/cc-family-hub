import { test } from "node:test";
import assert from "node:assert/strict";
import { handleHousehold } from "../app/worker/household.js";
import { handleDataApi } from "../app/worker/data-api.js";
import { memoryD1, memoryKV, HUB, NO_SQLITE } from "./helpers.js";

const D1 = { skip: NO_SQLITE };
const NOW = { now: Date.parse("2027-06-21T19:00:00Z") };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

function setup() {
  const db = memoryD1();
  const kv = memoryKV({ "data:games": { games: [{ id: "chess", name: "Chess", cards: [] }] } });
  const env = member => ({ HUB_DB: db, HUB_DATA: kv, PUBLISH_TOKEN: "t", ...(member ? { DEV_MEMBER: member } : {}) });
  const page = async (member, game = "chess", { body, headers } = {}) => {
    const path = `/games/${game}/uploads`;
    const res = await handleHousehold(new Request(`https://hub.example.com/api/household${path}`, body
      ? { method: "POST", headers: { "Content-Type": "image/png", "X-Hub-Upload": "1", "X-File-Name": "IMG_1.PNG", ...headers }, body } : {}),
      env(member), HUB, path, NOW);
    return { status: res.status, body: await res.json() };
  };
  const pub = (path, { method = "GET", token = "t" } = {}) => handleDataApi(new Request(`https://hub.example.com/api/data/uploads${path}`,
    { method, headers: token ? { Authorization: `Bearer ${token}` } : {} }), env());
  return { db, kv, page, pub };
}

test("a family member sends a picture from a game's app; the publisher takes it", D1, async () => {
  const { kv, page, pub } = setup();
  const empty = await page("sam");
  assert.deepEqual(empty.body, { viewer: { id: "sam", name: "Sam", role: "child" }, uploads: [] }, "the app learns who's signed in");

  const sent = await page("sam", "chess", { body: PNG });
  assert.equal(sent.status, 200);
  const [u] = sent.body.uploads;
  assert.deepEqual([u.game, u.member, u.name, u.type, u.size, u.status], ["chess", "sam", "IMG_1.PNG", "image/png", 8, "waiting"]);
  assert.equal((await page("alex")).body.uploads.length, 0, "each member sees their own");

  assert.equal((await pub("", { token: null })).status, 401, "the publisher's token");
  assert.equal((await pub("", { token: "wrong" })).status, 401);
  const waiting = await (await pub("?game=chess")).json();
  assert.deepEqual(waiting.uploads.map(x => x.id), [u.id]);
  assert.equal((await (await pub("?game=other")).json()).uploads.length, 0);
  const file = await pub(`/${u.id}`);
  assert.equal(file.headers.get("Content-Type"), "image/png");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), PNG);

  assert.equal((await pub(`/${u.id}/taken`, { method: "POST" })).status, 200);
  assert.equal(await kv.get(`upload:${u.id}`), null, "taking it deletes the picture");
  assert.equal((await (await pub("")).json()).uploads.length, 0);
  assert.equal((await pub(`/${u.id}`)).status, 410);
  assert.equal((await page("sam")).body.uploads[0].status, "taken", "the app shows it was read");
  assert.equal((await pub("/u-nosuchupload1")).status, 404);
});

test("pictures are checked: a real game, a picture, the header, the family", D1, async () => {
  const { page } = setup();
  assert.equal((await page("sam", "checkers")).status, 404, "no such game");
  assert.equal((await page("sam", "chess", { body: PNG, headers: { "X-Hub-Upload": "" } })).status, 400, "another site's form can't send one");
  assert.equal((await page("sam", "chess", { body: PNG, headers: { "Content-Type": "text/plain" } })).status, 415);
  assert.equal((await page("sam", "chess", { body: new Uint8Array(0) })).status, 400);
  assert.notEqual((await page(null)).status, 200, "signed in only");
});
