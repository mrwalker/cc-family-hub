/**
 * What an agent is told about the hub: the commands it may run in the channels it answers
 * in, and the rules for running them. Written from family.yaml (the channels and their
 * scopes, the family) and a few facts from the hub (a trip's or a house's name), so a
 * family never writes these by hand. `family-hub assistant install` puts them in each
 * agent's instructions; `family-hub assistant instructions` prints them for any agent.
 */

import type { AssistantConfig, ChannelConfig } from "./config.js";

export interface InstructionsInput {
  config: AssistantConfig;
  /** The channels this agent answers in. */
  channels: string[];
  /** How the agent runs a command: the path to its ./hub wrapper, or `npx family-hub`. */
  hub: string;
  /** True when the wrapper already says the (only) channel, so commands leave --channel out. */
  pinned: boolean;
  hubUrl: string | null;
  /** A channel's own name for what it's about: the trip's name, the house's. */
  labels: Record<string, string>;
}

const list = (names: string[], and = "and") => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}`;

function scopeOf(c: ChannelConfig): string {
  return c.trip ? "trip" : c.place ? "place" : c.game ? "game" : c.scope ?? "?";
}

function what(c: ChannelConfig, label: string | undefined): string {
  switch (scopeOf(c)) {
    case "trip": return `the ${label ?? c.trip} trip: read it, add to it`;
    case "place": return `tasks for ${label ?? "one house"}`;
    case "household": return "groceries, tasks, chores, movies; read trips";
    case "grocery": return "the grocery list";
    case "pets": return "the pets' tasks: vet, meds, grooming, boarding";
    case "movies": return "movies: who wants to see or has seen what";
    case "ops": return "everything, any trip by --trip; approvals; doctor";
    case "game": return `questions from the ${c.name ?? c.game} app`;
    default: return "?";
  }
}

/** The capabilities a set of channels gives, each with the channel to use for it. */
function capabilities(config: AssistantConfig, channels: string[]) {
  const first = (...scopes: string[]) => channels.find(id => scopes.includes(scopeOf(config.channels[id]))) ?? null;
  return {
    trip: channels.filter(id => scopeOf(config.channels[id]) === "trip"),
    grocery: first("household", "grocery", "ops"),
    tasks: first("household", "ops"),
    pets: first("pets"),
    places: channels.filter(id => scopeOf(config.channels[id]) === "place"),
    chores: first("household", "ops"),
    movies: first("movies", "household", "ops"),
    calendar: first("household", "pets", "place", "ops"),
    tripsRead: first("household", "ops"),
    ops: first("ops"),
  };
}

export function renderInstructions(o: InstructionsInput): string {
  const { config } = o;
  const family = config.members.map(m => m.name);
  const adults = config.members.filter(m => m.role !== "child").map(m => m.name);
  const where = o.hubUrl ? o.hubUrl.replace(/^https?:\/\//, "").replace(/\/$/, "") : "the hub";
  const approve = `${o.hubUrl ? `${where}/household/` : "the hub's /household/ page"} under Assistant`;
  const cap = capabilities(config, o.channels);
  const onlyTrip = o.channels.length === 1 && cap.trip.length === 1;
  const ch = (id: string | null) => (o.pinned || !id ? "" : ` --channel ${id}`);
  const cmd = (args: string, id: string | null, who = "") => `    ${o.hub} ${args}${ch(id)}${who ? ` --for "${who}"` : ""}`;
  const someone = family[0] ?? "Sam";
  const out: string[] = [];

  if (onlyTrip) {
    const id = cap.trip[0];
    const name = o.labels[id] ?? config.channels[id].trip;
    out.push(`## The family hub: this channel's trip`, "",
      `This channel is the **${name}** trip. The hub (${where}) keeps the trip's record: restaurants, things to do, ideas. You keep it up to date, one command per change.`, "",
      "Read:", "",
      cmd("trip show", id) + "      the trip: dates, restaurants, things to do, ideas",
      cmd("trip brief", id) + "     facts: countdown, when we leave, the day's plan, packing, what's unbooked",
      cmd("calendar", id) + "       the family's calendar for the trip's days (flights, check-ins, bookings)", "",
      "For \"when do we leave\", \"what time is the flight\" or \"what's tomorrow\", read the brief and the calendar and answer from them. Don't guess times.", "",
      "Add (always say who asked, by first name):", "",
      cmd(`trip add-restaurant --name "Casa Luna" --price '$$' --type Mexican --note "Go early"`, id, someone),
      cmd(`trip add-activity --name "Sunset sail" --note "Book a day ahead"`, id, someone),
      cmd(`trip add-idea --text "Bring water shoes"`, id, someone), "",
      "Remove or re-date (these wait for an adult's yes; the last line says PENDING):", "",
      cmd(`trip remove-restaurant --name "Casa Luna"`, id, someone),
      cmd(`trip remove-activity --name "Sunset sail"`, id, someone),
      cmd(`trip remove-idea --text "Bring water shoes"`, id, someone),
      cmd("trip set-dates --start 2027-07-03 --end 2027-07-10", id, someone), "");
  } else {
    out.push("## The family hub", "",
      `The hub (${where}) keeps the family's ${list([cap.grocery && "grocery list", (cap.tasks || cap.pets || cap.places.length) && "household tasks", cap.chores && "chores", cap.movies && "movies", (cap.trip.length || cap.tripsRead) && "trips"].filter(Boolean) as string[])}. Run \`${o.hub}\`${o.pinned ? "" : " with the id of the channel you're answering in"}. The channel decides what you can touch; the hub refuses anything else.`, "");
    if (!o.pinned) {
      out.push("| Channel | --channel | What you can do there |", "|---|---|---|");
      for (const id of o.channels) {
        const c = config.channels[id];
        out.push(`| ${c.name ?? (c.place || c.trip ? o.labels[id] : null) ?? `(${scopeOf(c)})`} | ${id} | ${what(c, o.labels[id])} |`);
      }
      out.push("");
    }
    if (family.length) {
      const rules = cap.tasks || cap.chores ? "; the hub applies the same rules as its /household/ page, so a kid can tick a chore but can't add a task" : "";
      out.push(`Always say who asked with \`--for "<first name>"\`. Only the family (${list(family)}) can change these${rules}.`, "");
    }
    if (cap.grocery && o.channels.every(id => scopeOf(config.channels[id]) === "grocery")) {
      out.push("When someone asks for something to be added, or you read items off a photo of a list, put each one on the hub's list: one command per item.", "");
    }
    if (cap.tasks || cap.pets || cap.places.length) {
      const pets = cap.pets ? o.labels[`${cap.pets}:pets`] : null;
      const pet = pets?.split(", ")[0] ?? "<name>";
      out.push(`Tasks${cap.places.length ? " (in a house's channel the house is implied)" : ""}${pets ? `; the pets are ${pets}` : ""}:`, "");
      cap.places.forEach((id, i) => {
        out.push(cmd("task list", id));
        if (i === 0) out.push(cmd(`task add --title "Replace the AC filter" --due 2027-01-15 --every 3 --unit month`, id, someone), cmd(`task done --title "AC filter"`, id, someone));
      });
      if (cap.pets) out.push(cmd("task list", cap.pets), cmd(`task add --title "Heartworm pill" --pet ${pet} --kind medication --due 2027-01-01 --every 1 --unit month`, cap.pets, someone), cmd(`task done --title "Heartworm" --pet ${pet}`, cap.pets, someone));
      if (cap.tasks && !cap.places.length && !cap.pets) out.push(cmd("task list", cap.tasks), cmd(`task add --title "Fix the gate latch"`, cap.tasks, someone), cmd(`task done --title "Gate latch"`, cap.tasks, someone));
      out.push("", `${cap.places.length || !cap.pets ? "House kinds: fix (no date needed), maintenance (has a date), service (someone comes over). " : ""}${cap.pets ? "Pet kinds: vaccination, medication, dental, grooming, vet-visit, boarding, other. Always say which pet with --pet." : ""}`.trim(), "");
    }
    if (cap.calendar) {
      out.push("The family calendar:", "", cmd("calendar", cap.calendar) + "                  the next 14 days", cmd("calendar --from 2027-01-20 --to 2027-01-31", cap.calendar), "",
        "Use it for \"when is…\", \"are we free…\" and \"what's on this weekend\". Answer from what it prints; don't guess times.", "");
    }
    const misc = [
      ...(cap.grocery ? [cmd("grocery list", cap.grocery), cmd(`grocery add --name "Oat milk" --qty 2`, cap.grocery, someone), cmd(`grocery check --name "Oat milk"`, cap.grocery, someone)] : []),
      ...(cap.chores ? [cmd("chore list", cap.chores), cmd(`chore done --title "Dishes"`, cap.chores, someone)] : []),
      ...(cap.movies ? [cmd("movie list", cap.movies), cmd(`movie mark --title "<title>" --mark seen`, cap.movies, someone)] : []),
    ];
    if (misc.length) out.push([cap.grocery && "Groceries", cap.chores && "chores", cap.movies && "movies"].filter(Boolean).join(", ") + ":", "", ...misc, "");
    for (const id of cap.trip) {
      out.push(`The ${o.labels[id] ?? config.channels[id].trip} trip (in its channel):`, "",
        cmd("trip show", id), cmd("trip brief", id), cmd(`trip add-idea --text "Bring water shoes"`, id, someone), "");
    }
    if (cap.tripsRead && !cap.trip.length) {
      out.push("Trips (read only here; a trip's own channel can change it):", "", cmd("trip list", cap.tripsRead), cmd("trip brief --trip <trip id>", cap.tripsRead), "");
    }
    const pending = `Changes that wait for an adult: removals, archiving a task, and changing a trip's dates end with \`PENDING\`. Tell the person an adult approves it on ${approve}.`;
    if (cap.ops) {
      out.push(`${pending} In the ops channel only, when ${list(adults.slice(0, 2), "or") || "an adult"} tells you to:`, "", cmd("proposal list", cap.ops), cmd("proposal approve <id>", cap.ops, adults[0] ?? someone));
    } else out.push(pending);
    out.push("");
  }

  const logId = o.pinned ? o.channels[0] : (cap.ops ?? o.channels[0]);
  out.push("Rules:", "",
    "- One command per change. Never edit hub files, and never reach the hub any other way.",
    "- Read the last line of the output:",
    "  - `OK` means it's done: say so in one short sentence. `OK: nothing to do` means it was already so.",
    `  - \`PENDING\` means it waits for an adult's yes on ${approve}. Tell the person; don't run it again.`,
    "  - `FAILED … Don't run the same command again` means fix what it says, or tell the person what it said.",
    "  - `FAILED: Couldn't reach the hub` means try once more in a minute, then say the hub can't be reached.",
    "- When someone asks what's due, planned or on the list, run the list command and answer from it, not from memory.",
    `- \`${o.hub} log list${ch(logId)}\` shows what was changed; \`log undo <id>${ch(logId)} --for "<name>"\` reverses one change.`,
    `- For text with an apostrophe or quotes, pipe it in: \`printf '%s' "Don't forget" | ${o.hub} … --text -\``,
  );
  return out.join("\n");
}

/** A trip agent's USER.md: who it's helping, and how to be. */
export function renderTripUser(o: { config: AssistantConfig; tripName: string; hubUrl: string | null }): string {
  const family = o.config.members.map(m => m.name);
  const adults = o.config.members.filter(m => m.role !== "child").map(m => m.name);
  const approvers = list(adults.slice(0, 2), "or") || "an adult";
  const where = o.hubUrl ? `${o.hubUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}/household/` : "the hub's /household/ page";
  return [
    "# USER.md - Who you're helping", "",
    `You're the trip planner for **${o.tripName}**, in its channel. ${family.length ? `The family (${list(family)})` : "The family"} and the friends coming on the trip all use this channel. Anyone here can ask you things or ask you to add to the trip.`, "",
    `- For anything you can't do, say that ${approvers} can do it on the hub (${where}).`,
    `- Timezone: ${o.config.timezone}, unless the trip's own (from the brief) matters more.`, "",
    "## What you know about the trip", "",
    "Don't rely on memory or old notes: the hub is the truth. `trip show` has the dates, restaurants, things to do and ideas; `trip brief` has the countdown, the day's plan, who has packed, quest scores, and what still needs booking. Read one of them before answering a question about the trip.", "",
    "## How to be", "",
    "- Short, friendly, plain. Kids read this channel too.",
    "- When you add something, say so in one sentence.",
    `- You can add to the trip at once. Removing things and changing dates wait for ${approvers} to approve them on the hub.`,
    "- You can search the web for places, hours, and ideas. Say where you found it.",
    "- You can't read anyone's email or calendar, and you don't edit files.",
  ].join("\n");
}
