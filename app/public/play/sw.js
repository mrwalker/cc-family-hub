/* The Games app's offline shell and its notifications. The shell is the trip apps'
 * service worker core (../trip-app/sw-core.js), scoped to /play/; app/build.mjs replaces
 * the version with one for each build, so phones pick up a new app after a deploy.
 * Games themselves are never cached: the page asks the hub for them.
 *
 * A push from the hub (app/worker/play.js) is { title, body, url, tag, badge }: shown as a
 * notification, and a tap opens that game. tag is the game's id, so a newer notice about a
 * game replaces the older one, and opening the game closes it. badge is how many games are
 * waiting on this phone's player, for the app's icon.
 */
self.TRIP_SW = {
  version: "hub-play-v0",
  assets: ["./", "games/index.js", "games/four-in-a-row.js", "games/dots-and-boxes.js",
    "games/checkers.js", "games/reversi.js", "games/chess.js", "games/go.js", "icon-180.png", "icon-192.png"],
};
importScripts("../trip-app/sw-core.js");

self.addEventListener("push", event => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch (e) { msg = { title: event.data ? event.data.text() : "Games" }; }
  const nav = self.navigator;
  const badge = typeof msg.badge !== "number" || !nav ? null
    : msg.badge > 0 ? (nav.setAppBadge ? nav.setAppBadge(msg.badge) : null) : (nav.clearAppBadge ? nav.clearAppBadge() : null);
  event.waitUntil(Promise.all([
    self.registration.showNotification(msg.title || "Games", {
      body: msg.body || "",
      tag: msg.tag || undefined,
      renotify: !!msg.tag,
      icon: "icon-192.png",
      badge: "icon-192.png",
      data: { url: msg.url || "./" },
    }),
    Promise.resolve(badge).catch(() => {}),
  ]));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
      if (new URL(c.url).pathname.startsWith(new URL("./", location.href).pathname) && "navigate" in c) {
        await c.focus();
        return c.navigate(url);
      }
    }
    return self.clients.openWindow(url);
  })());
});
