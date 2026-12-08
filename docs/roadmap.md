# Roadmap

What's next for the hub, roughly in order. The other docs describe what's built.

## Next

### v3: the calendar is the plan

The weekly plan was a report: a summary, notes on each event, flags. It ran, landed on a
card, and nothing came of it. What a family wants is for **every event on everyone's
calendar to be complete and right, and for the right things to be on it at all.** In v3 the
assistant works in the calendars themselves, and asks the family only what it can't find out.

- **Complete events.** Each event has its title, time, location, and who's going, and its
  description carries the contacts, who's driving and what to bring. The assistant keeps a
  section of the description and a short tail on the title ("Soccer · Jordan drives") as its
  own, and rewrites them freely. It changes a location or an invitee itself, and every such
  change can be undone in a tap. It asks before moving an event's time.
- **Invited isn't going.** Families invite people to an event for reference. The hub reads
  required guests as going and optional ones as for reference, and helps a family get used to
  that: at first it asks, then it learns the family's habits ("adults are on the kids' events
  for reference").
- **Open questions replace the plan.** What the assistant can't fill becomes a question:
  "Who's driving Riley on Thursday? Alex is away." The `questions` card replaces `plan`, and an
  answer from the card, the chat or a voice assistant goes straight into the event.
- **Time scales.** A family lists what each horizon should hold, and the assistant checks
  each on its own rhythm: the year (school breaks, holidays, a summer trip, birthdays), the
  quarter and month (recitals, checkups, a weekend away), and the week (every event complete,
  every ride with a name on it).
- **Balance.** Every event gets a category, the past year's included. Each member's profile
  says what they need regularly (a play date every three weeks, a date night every two), and
  the assistant notices when one is overdue and suggests times that fit.

Each person signs in to the hub with Google once, which lets it write to their calendar,
invite people and read their contacts. That's the change to setup that makes this a major
version. The design is in [architecture.md](architecture.md#the-calendar-assistant).

| Release | What it adds |
|---------|--------------|
| v3.0 | Google sign-in for each member; the assistant completes events (its own description section and title tail, location and invitees with undo, times on asking); the weekly check; `questions` replaces `plan` |
| v3.1 | **Voice assistants:** the open questions, the grocery list, chores and "what's tomorrow" by voice, then the stream's cards on smart displays, each kid's in their own view |
| v3.2 | The year, quarter and month checks, from the family's lists |
| v3.3 | Categories for every event, past ones included, and nudges from each member's rhythms |
| v3.4 | Contacts in events; diet restrictions in profiles, used wherever food comes up; a cook's night as a complete event whose ingredients reach the grocery list before the shop |

Open questions for the design:

- Kids' Google accounts under Family Link may not be allowed to sign in to a third-party app.
  A parent may need to grant access for a kid's calendar.
- Where the sign-in tokens live: encrypted in D1 so the Worker makes every calendar change
  (one data path, with the log and undo it already has), or on the pipeline's machine.
- Whether the voice assistant's display can hold a card for long, or only answers and returns
  to its home screen. A short spike decides how much of v3.1 is voice and how much is cards.

### Managing the household

So far the hub shows what the family already keeps elsewhere. Next it helps run the house,
which means writing as well as reading:

- **Pets:** vet visits, vaccinations, medications, grooming.
- **Kids:** chores, activities and their schedules.
- **The house:** services (lawn, cleaning, pest control), maintenance (filters, gutters,
  smoke detectors), and routine fixes.

Each is a component, so it shows on every screen as cards ("Rabies shot due in 9 days",
"Dishes: Sam, tonight", "HVAC filter overdue"), and the planner reads it when it plans
the week. What's new is a place to write: small edit views on the hub page and phones, and
storage that suits records several people edit. That's Cloudflare D1 (SQLite) rather than
KV, which suits data that's written rarely and read constantly.

The design is in [architecture.md](architecture.md#household-records). In short:

- **Tasks.** A task is something due on a date that waits until it's done. It may repeat,
  and it keeps a history. A vaccination and a filter change are tasks.
- **Chores are different.** A chore comes round on a schedule (every evening at 4:30, every
  other Tuesday) and doesn't pile up: a feed nobody did on Tuesday is missed, not owed twice
  on Wednesday. Who does it comes from a weekly rotation of jobs among the kids, as on a
  fridge whiteboard. So chores have their own small model, beside tasks.
- **Who can write.** Adults manage everything. Anyone in the family can tick a chore done,
  for anyone, which suits a shared wall tablet: the hub records whose chore it was and who
  ticked it. Guests and screens can't write. The Worker checks the Access sign-in itself
  before any write.
- **Where you write.** One small page, `/household/`, made for phones and safe for the wall
  tablet. Cards on the hub page link to it.
- **Nothing to turn off.** A hub without a D1 database gets no cards and no changes.

Built so far:

- **v2.0.0:** the base (D1, the write API, sign-in checks, the `/household/` page) and **pets**.
- **v2.1.0:** the planner reads household records.
- **v2.2.0:** **the house:** services, maintenance and fixes.
- **v2.3.0:** a family's **places** (more than one house), the same task for **several pets**
  at once, **booking** an appointment, and **stays** such as boarding.
- **v2.4.0:** booked appointments on a family **Google Calendar**, both ways.
- **v2.5.0:** a **photo** for each pet, added on `/household/`, and **pet portraits**: each pet
  full screen over its photo on the hub page, with what's next for it.
- **v2.5.2:** pet portraits full screen on the TV apps (Samsung and Roku) too.
- **v2.6.0:** **chores:** jobs that rotate weekly among the kids, each with its chores on a
  clear schedule, ticked off on `/household/` by anyone in the family and shown on every screen.
- **v2.6.1:** the **chore board** on the hub page: a column per kid, each chore a tile to tap,
  for the wall tablet.
- **v2.7.0:** **escape rooms** kept by the hub: added on `/household/` after a game, each with
  its room's picture, found on its link.
- **v2.8.0:** **movies** picked monthly by the family's assistant, in theaters and streaming,
  with posters; everyone marks what they want to see and what they've seen.
- **v2.9.0:** **trips** kept by the hub: added and changed on `/household/`, each with its map
  found from the destination, so a new trip no longer needs an edit to `trips.yaml`.
- **v2.9.2:** an escape room can name the **trip** it was played on; its tile links to that
  trip's card, and the hub page opens any trip from a `/#trip:<id>` link.
- **v2.10.0:** the hub works as a **phone app**: added to the home screen it opens full
  screen with its own icon and name (`hub.shortTitle`), and its clock fits a phone.
- **v2.10.1:** the home-screen icon is the house the TV apps use, and an album photo that
  iCloud keeps only as a small original (no medium or full JPEG) now shows.
- **v2.11.0:** **house portraits**: each house full screen over its photos (added on
  `/household/` like a pet's), with what's next there. A portrait's tasks carry what the
  task's own card says (booking, time, provider, a stay's end), so a family can show the
  portraits instead of the `pets` and `house` lists. Pet portraits are titled "Dogs".
- **v2.11.1:** a slow iCloud album never holds up the stream: album lists are kept in KV
  and loaded by a cron trigger (add `triggers` to `wrangler.jsonc`, as in the template).
- **v2.12.0:** **the assistant** ([assistant.md](assistant.md)): an agent in the family's
  chat adds to a trip's lists and the grocery list with `family-hub trip …` and
  `grocery …`. Each chat channel is mapped to what it may touch (`hub.agent.channels`),
  every change is logged and can be undone, `trip brief` gives the facts for a briefing,
  and `family-hub doctor` checks the live hub.
- **v2.12.1:** the assistant can say who asked by name when it doesn't have their chat id.
- **v2.13.0:** **the assistant, confirmed changes**: removing from a trip or the grocery
  list, re-dating a trip and archiving a task wait for an adult's yes on `/household/` ›
  Assistant (or from an ops channel), which also shows what the assistant did, with undo.
  Tasks, chores and movie marks from chat, by the household's own rules; channels for the
  pets, one house, or movies. Saving a trip on `/household/` no longer quietly undoes what
  the assistant added since the form was opened.
- **v2.14.0:** **ask the assistant from the hub**: an Ask button on the hub page and an
  Ask panel in every trip app (offline-first), whose questions reach the assistant in the
  family's chat and whose answers come back; notes from the assistant on those panels.
  Bump each trip's `sw.js`.
- **v2.15.0:** the assistant reads the family's **calendar** (`family-hub calendar`): any
  range from a household channel, only a trip's days from its channel. `trip brief`
  includes the trip app's departure note and quick facts.
- **v2.15.1:** a trip's channel sees only the calendar events about the trip, not family
  members' own appointments.
- **v2.15.2:** the trip apps' Ask panel is nearly solid, so it reads over the trip photo.
  Bump each trip's `sw.js`.
- **v2.15.3:** the hub page's pop-ups (a day's details, Ask) are solid in dark mode.
- **v2.15.4:** the hub page's tabs keep their order while a trip is on.
- **v2.16.0:** trip apps have a **Photos** tab once their trip has a shared album.
- **v2.17.0:** the **grocery app** at `/grocery/`: the shared list on a phone, for
  shopping. It doesn't rotate, keeps the screen on, groups items by store section, and
  works offline.
- **v2.18.0:** **games**: a family's games publish cards to the hub
  (`family-hub games publish`, [games.md](games.md)), which rotate like any component and
  have a Games tab on the hub page. A game's own app can live in the hub repo's `public/`.
- **v2.19.0:** a game's app can **ask the assistant**: game channels in `hub.agent.channels`
  (`{ game: "chess-club" }`) and the inbox API filtered to one game
  ([games.md](games.md#asking-about-a-game)).
- **v2.20.0:** games take turns by game, and each pass shows one card of each kind (`group`)
  instead of a run of one kind.
- **v2.21.0:** a game's app can **send screenshots** for its publisher to read
  (`family-hub games uploads`, [games.md](games.md#sending-screenshots)); its page API also says
  who's signed in, so an app can show that person's own account.
- **v2.21.1:** a card's `glance.art` says its picture is artwork, and the Roku draws it whole
  beside the text instead of cropping it to fill the screen.
- **v2.21.2:** the Samsung TV app draws `glance.art` artwork whole beside the text too.

Activities, the next step planned here (filling a practice's missing address, phone number
or link, and asking when the hub can't), is now part of v3.0: the assistant writes what it
finds into the event itself, so it shows in every calendar app and not only on the hub.

### Samsung TVs

The app is in `app/tizen/`. It runs on four Samsung TVs at two sites, and survives
restarts. Still to learn: whether SmartThings routines can open it on a schedule.

## Later

Ideas, not commitments:

- More inputs: weather, school and sports calendars by ICS link, Todoist, school email
  turned into events and tasks.
- Tasks for people as well as pets and houses: checkups, refills, and renewals (passports,
  registrations, insurance).
- A second house that's let out: a guidebook view for guests, and turnovers as house tasks.
- "One year ago" photos and past trips on the day.
- More outputs: a morning summary by email or text, an Apple TV screensaver, an e-ink frame.
- A family's own components, loaded from its hub repo the way its own inputs are.
- Photos from Google Photos or a folder, for families that aren't on iCloud.
- Trip check-ins in D1 or a Durable Object, so phones on a trip never contend over KV.
