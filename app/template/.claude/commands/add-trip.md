# /add-trip

Help add a trip, or change one.

The hub keeps the family's trips (since v2.9). An adult adds or changes one at
`<hub>/household/#trips`: the name, where, the dates, who's going, an emoji, a description,
the trip's photo album, and the lists shown under it (highlights, things to do,
restaurants, tips). Offer to draft those: a description, highlights, things to do,
restaurants and tips for the destination, ready to paste into the form.

If `workspace/trips.yaml` is still here, the hub hasn't brought it in yet: an adult opens the
Trips tab and chooses **Bring them in**. After that, delete `trips.yaml`.

For a trip app (quests, a leaderboard, packing lists), see Homestream's docs/trip-apps.md (`node_modules/homestream/docs/`).
Its `trip` in `family.yaml` is the trip's id, shown in the trip's edit form.
