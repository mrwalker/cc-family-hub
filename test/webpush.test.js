import { test } from "node:test";
import assert from "node:assert/strict";
import { encryptPayload, vapidHeader, vapidKeys, b64url, fromB64url } from "../app/worker/webpush.js";
import { memoryD1, NO_SQLITE } from "./helpers.js";
import { ensureSchema } from "../app/worker/db/migrations.js";

const enc = new TextEncoder();
const hmac = async (key, data) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), data));
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let a = 0; for (const x of p) { o.set(x, a); a += x.length; } return o; };

/** What a phone does with a message (RFC 8291, the user agent's side). */
async function decrypt(body, ua, auth) {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const sealed = body.slice(21 + idlen);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, ua.privateKey, 256));
  const ikm = await hmac(await hmac(auth, shared), cat(enc.encode("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, sealed));
  assert.equal(plain[plain.length - 1], 2, "the last record ends with its delimiter");
  return new TextDecoder().decode(plain.slice(0, -1));
}

test("a message is encrypted so only the phone it's for can read it", async () => {
  const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const p256dh = b64url(await crypto.subtle.exportKey("raw", ua.publicKey));
  const body = await encryptPayload({ title: "Your move", body: "Four in a row" }, p256dh, b64url(auth));
  assert.deepEqual([...body.slice(16, 20)], [0, 0, 16, 0], "record size 4096");
  assert.equal(body[20], 65, "the sender's key follows");
  assert.deepEqual(JSON.parse(await decrypt(body, ua, auth)), { title: "Your move", body: "Four in a row" });

  const other = crypto.getRandomValues(new Uint8Array(16));
  await assert.rejects(decrypt(body, ua, other), "another auth secret can't read it");
});

test("the hub's VAPID key is made once and signs a JWT for the push service", { skip: NO_SQLITE }, async () => {
  const db = memoryD1();
  await ensureSchema(db);
  const keys = await vapidKeys(db);
  assert.deepEqual(await vapidKeys(db), keys, "the same key every time");
  assert.equal(fromB64url(keys.publicKey).length, 65);

  const now = Date.parse("2027-06-21T19:00:00Z");
  const header = await vapidHeader(keys, "https://push.example.net/send/abc", "https://hub.example.com", now);
  const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, c, s] = jwt.split(".");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(fromB64url(c))), { aud: "https://push.example.net", exp: now / 1000 + 43200, sub: "https://hub.example.com" });
  const pub = await crypto.subtle.importKey("raw", fromB64url(keys.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, fromB64url(s), enc.encode(`${h}.${c}`)), "signed by the hub's key");
});
