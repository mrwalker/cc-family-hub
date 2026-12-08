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

What's built, release by release, is in the [changelog](../CHANGELOG.md): the base and
pets (v2.0), the house (v2.2), chores (v2.6), escape rooms and movies (v2.7, v2.8), trips
kept by the hub (v2.9), the phone app (v2.10), portraits (v2.11), the assistant (v2.12 to
v2.15), the grocery app (v2.17) and games (v2.18 to v2.21).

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
