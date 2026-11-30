/* The grocery app's offline cache: the trip apps' service worker core
 * (../trip-app/sw-core.js), scoped to /grocery/. app/build.mjs replaces the
 * version with one for each build, so phones pick up a new app after a deploy.
 * The list itself is never cached here: app.js keeps it in localStorage.
 */
self.TRIP_SW = {
  version: "hub-grocery-v0",
  assets: ["./", "app.js", "app.css", "icon-180.png", "icon-192.png"],
};
importScripts("../trip-app/sw-core.js");
