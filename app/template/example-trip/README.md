# An example trip app

Beach Week for the Riveras, the made-up family your workspace starts with. It isn't
registered, so the hub doesn't serve it. It's here to copy:

1. `cp -r example-trip beach` (any folder name; the hub serves it at `/beach/`).
2. Edit `beach/trip-data.js` (everything about the trip), `beach/index.html` (title, colors),
   `beach/manifest.webmanifest`, and put your own hero photo in `beach/img/hero.jpg` (a JPG:
   the TVs can't draw an SVG). The example's beach is CC0, from the WordPress Photo Directory.
3. In `beach/sw.js`, set a version of your own, like `<family>-trip-beach-v1`.
4. Add the trip on `/household/` › Trips, then register the app under `hub.tripApps` in
   `workspace/family.yaml`. `npx family-hub check` tells you if anything doesn't line up.

`docs/trip-apps.md` (in `node_modules/cc-family-hub/docs/`) explains every field. Once you have
a trip of your own, delete this folder.
