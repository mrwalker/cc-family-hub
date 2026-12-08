/* Offline cache for this trip. The logic is in /trip-app/sw-core.js.
 * Bump the version after changing ANY file in this folder, or after upgrading past a
 * release that touches /trip-app/, so phones fetch fresh copies. */
self.TRIP_SW = {
  version: "rivera-trip-beach-v1",
  assets: [
    "./",
    "trip-data.js",
    "manifest.webmanifest",
    "img/hero.jpg",
    "../trip-app/app.js",
    "../trip-app/app.css",
  ],
};
importScripts("../trip-app/sw-core.js");
