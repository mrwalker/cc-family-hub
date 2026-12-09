/**
 * Web Push from the Worker, with nothing for a family to set up: notifications for a phone
 * that asked for them (play.js sends "Your move"). Standard Web Push, as browsers expect it:
 *
 *   - The hub's VAPID key pair (RFC 8292) is made the first time it's needed and kept in the
 *     household database (household_meta "play_vapid"), so every isolate signs with the same key.
 *   - Each message is encrypted for the phone's subscription (RFC 8291, aes128gcm) with
 *     WebCrypto, and sent to the subscription's push service with a VAPID JWT.
 *
 * Subscriptions live in D1 (play_push): one row per phone, by its push endpoint.
 */

const enc = new TextEncoder();

export function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s) {
  const bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(String(s).length / 4) * 4, "="));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

async function hmac(key, data) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

/** The hub's VAPID keys: { publicKey (base64url, raw P-256 point), jwk (private) }. Made once. */
export async function vapidKeys(db) {
  const row = await db.prepare("SELECT v FROM household_meta WHERE k = 'play_vapid'").first();
  if (row) return JSON.parse(row.v);
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const fresh = {
    publicKey: b64url(await crypto.subtle.exportKey("raw", pair.publicKey)),
    jwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
  };
  // Two requests at once: the first one kept wins, and both use it.
  await db.prepare("INSERT OR IGNORE INTO household_meta (k, v) VALUES ('play_vapid', ?)").bind(JSON.stringify(fresh)).run();
  return JSON.parse((await db.prepare("SELECT v FROM household_meta WHERE k = 'play_vapid'").first()).v);
}

/** The VAPID Authorization header for a push service's endpoint. */
export async function vapidHeader(keys, endpoint, subject, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey("jwk", keys.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${keys.publicKey}`;
}

/**
 * The body for one message to one subscription (RFC 8291, aes128gcm): the payload
 * encrypted to the phone's p256dh key and auth secret.
 */
export async function encryptPayload(payload, p256dh, auth, { salt = crypto.getRandomValues(new Uint8Array(16)), sender = null } = {}) {
  const uaPublic = fromB64url(p256dh);
  const authSecret = fromB64url(auth);
  const as = sender ?? await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));

  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);

  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const plain = concat(enc.encode(typeof payload === "string" ? payload : JSON.stringify(payload)), new Uint8Array([2]));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plain));
  const rs = new Uint8Array([0, 0, 16, 0]);   // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, sealed);
}

/**
 * Sends `payload` to each subscription. Returns the endpoints the push service says are
 * gone (404, 410), for the caller to forget. Never throws: a failed push skips that phone.
 */
export async function sendPush(db, subscriptions, payload, { subject, fetchFn = fetch, now = Date.now() } = {}) {
  if (!subscriptions.length) return [];
  const keys = await vapidKeys(db);
  const gone = [];
  await Promise.all(subscriptions.map(async s => {
    try {
      const body = await encryptPayload(payload, s.p256dh, s.auth);
      const res = await fetchFn(s.endpoint, {
        method: "POST",
        headers: {
          Authorization: await vapidHeader(keys, s.endpoint, subject, now),
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: "86400",
          Urgency: "normal",
        },
        body,
      });
      if (res.status === 404 || res.status === 410) gone.push(s.endpoint);
      else if (!res.ok) console.log(`Push to ${new URL(s.endpoint).host} answered ${res.status}`);
    } catch (err) {
      console.log(`Push failed: ${err.message}`);
    }
  }));
  return gone;
}
