# The Grocery App

A phone app for the family's shared grocery list, made for shopping with. It's served at
`/grocery/` on every hub. There's nothing to set up and no folder to add to your hub repo.

The hub page's grocery view is for seeing what the family needs and adding to it. It sits
on a screen that rotates, so it doesn't suit a store. The grocery app does. It's the same
list: what's added anywhere (the hub page, the app, the planner, the assistant) shows
everywhere.

## In the store

- **It stays put.** Nothing rotates. The screen stays on while the app is open (tap
  **Screen on** to let it sleep). Phones without the Wake Lock API don't show the button.
- **Items are grouped by section** (Produce, Bakery, Meat & seafood, Deli, Dairy & eggs,
  Frozen, Pantry, Snacks, Drinks, Household, Health & beauty, Baby, Pets, Other), in the
  order a store is usually walked. The app guesses each item's section from its name.
  To move an item, tap **⋯** and pick another section. The phone remembers that choice the
  next time the item is added.
- **Tap an item to check it off.** It stays where it is for a moment, so the rows under your
  thumb don't jump, then moves to **In the cart**. **Undo** brings it back. Tap an item in
  the cart to put it back on the list.
- **Done shopping** clears the cart from the list for everyone. **Undo** brings it all back.
- **Stores.** An item can name a store (tap **⋯**). Once any item does, chips at the top
  show one store's items plus those for any store. While a store chip is on, new items are
  for that store.
- **Adding.** Type `2 avocados` or `avocados x2` to set the quantity. An item already on
  the list gets the quantity added instead of a second line. With the box empty, **Buy
  again** offers what this phone has checked off most.

## No signal

Stores often have no signal. The app works anyway:

- Every change is saved on the phone first and sent a second later. If it can't be sent,
  the top bar shows **N waiting**. Changes go out when the phone is back online, even if
  the app was closed in between.
- The app itself is cached by a service worker, so it opens in airplane mode once it shows
  **Offline ready**.
- While it's open and online, it reads the list every 20 seconds, so something added at
  home shows up in the store.

Each item carries the time it last changed, and the hub keeps the newer change. If two
people edit the same item, the later edit wins.

## Installing on a phone

1. Open `https://<your hub>/grocery/` in Safari (or Chrome on Android) and sign in.
2. Tap Share, then **Add to Home Screen**. It installs as **Groceries**, with its own icon.
3. **Open it from the new icon** and sign in again. Home-screen apps keep their own cookies.
4. Wait for **Offline ready** in the top bar.

If the Access sign-in lapses, the top bar shows **Sign in**. Tap it to sign in again.
Changes made in the meantime wait on the phone.

## How it's built

| Where | What |
|-------|------|
| `app/public/grocery/` | The app: `index.html`, `app.js` (sections, offline sync), `app.css`, the icon |
| `app/public/grocery/sw.js` | The trip apps' service worker core, scoped to `/grocery/` |
| `app/build.mjs` | Writes the app's `manifest.webmanifest`, and names its cache for each build so phones pick up a new version after a deploy |
| `app/worker/grocery.js` | `/api/grocery`: the list, one KV value in `HUB_DATA` |

- The phone keeps its copy of the list, and its unsent changes, in `localStorage` under
  `hub-grocery`. Don't rename it.
- Reading the list is a single KV `get()`. A phone with the app open reads it three times a
  minute. Quick taps are sent together, so a shopping trip is a few dozen KV writes.
- An item's `section` is saved with it once the app files it. Items added elsewhere have no
  section until someone moves one, and the app guesses theirs.
- `/api/grocery` also returns `viewer`, the signed-in family member. The app sets `addedBy`
  from it.
- A family can override any file by putting its own copy in `public/grocery/` in its hub
  repo. That includes `manifest.webmanifest`, which `app/build.mjs` won't overwrite.
