/* Beach Week: an example trip for the Riveras, the made-up family in workspace/.
 *
 * This file is all of a trip's content. The engine (/trip-app/app.js) reads window.TRIP.
 * To make your own trip: copy this folder to <trip>/, change everything below, register it
 * under hub.tripApps in workspace/family.yaml, and bump the version in sw.js after every
 * edit. docs/trip-apps.md (in node_modules/cc-family-hub/docs/) has the details.
 *
 * Ids are forever: once anyone has logged a quest or ticked a packing item, keep its id.
 */
window.TRIP = {
  id: "beach-2027",                 // = hub.tripApps[].appId
  storagePrefix: "rivera-trip",     // localStorage key prefix. Never change it once in use.
  title: "Beach",
  titleAccent: "Week",
  resort: "Outer Banks, NC",
  tz: "America/New_York",
  start: "2027-07-03",
  end: "2027-07-09",
  departNote: "wheels up at 7 AM",
  packBy: "July 1",
  text: {
    countdown: "until the beach",
    questPitch: "Swim, climb, taste, and spot your way up the leaderboard. Scoring starts when we cross the bridge.",
    conditions: "Beach conditions",
    team: "Team Rivera",
  },
  photo: {
    src: "img/hero.jpg",
    credit: "WordPress Photo Directory",
    license: "CC0",
    url: "https://wordpress.org/photos/photo/5606b16660/",
  },

  // Who's on the trip: the family, plus guests from hub.guests in family.yaml.
  members: [
    { id: "alex",    name: "Alex",    color: "#2563eb" },
    { id: "jordan",  name: "Jordan",  color: "#7c3aed" },
    { id: "sam",     name: "Sam",     color: "#db2777" },
    { id: "riley",   name: "Riley",   color: "#16a34a" },
    { id: "grandma", name: "Grandma", color: "#f59e0b" },
  ],
  groups: [
    { id: "kids", name: "Kids", members: ["sam", "riley"] },
  ],

  scoring: { firstBonus: 5, varietyBonus: 20 },

  categories: [
    { id: "water",   name: "Water",    badge: "Fish",       badgeAt: 4, blurb: "The ocean, the sound, and everything you can float on." },
    { id: "explore", name: "Explore",  badge: "Navigator",  badgeAt: 3, blurb: "Lighthouses, dunes, and the far ends of the island." },
    { id: "spot",    name: "Spot It",  badge: "Ranger",     badgeAt: 4, blurb: "Wildlife bingo: log each creature the first time you see it." },
    { id: "food",    name: "Taste",    badge: "Foodie",     badgeAt: 3, blurb: "Hush puppies, shrimp, and the ice cream stand." },
    { id: "brain",   name: "Challenge", badge: "Mastermind", badgeAt: 2, blurb: "Puzzles, games, and bragging rights." },
  ],

  quickFacts: [
    { label: "Beach",      value: "Lifeguard on duty 9:30–5:30. Red flag means stay out." },
    { label: "Sunrise",    value: "About 5:55 AM, straight off the deck." },
    { label: "Tides",      value: "Low tide mid-morning this week: the best shelling." },
    { label: "Groceries",  value: "Food Lion on the bypass, 6 minutes. Farm stand by the bridge." },
  ],

  tips: [
    "Reapply sunscreen when you come out of the water. Every time.",
    "The sound side is calm and warm: the best swim for little kids.",
    "Dunes are protected. Walk on the boardwalks, not over the top.",
    "Rinse the bikes after the beach road, or they'll be orange by Friday.",
  ],

  overview: [
    { title: "The house",   text: "Sound-side, two decks, the kayak rack under the stairs. Grandma has the ground floor." },
    { title: "Getting around", text: "Bikes for the beach road, the car for the lighthouse and the pier." },
    { title: "Phones",      text: "Signal is fine in town and gone on the sound. This app works offline once you've opened it." },
  ],

  days: [
    { date: "2027-07-03", title: "Drive down", summary: "Six hours, one stop, feet in the water before dinner.", items: [
      { time: "07:00", title: "Wheels up", tags: ["Snacks packed", "!Confirm house code"] },
      { time: "10:30", title: "Stop: the big rest area", who: ["alex", "jordan", "kids"] },
      { time: "14:00", title: "Pick up Grandma at the airport", who: ["jordan"] },
      { time: "15:30", title: "Keys, bags, and straight to the beach" },
      { time: "18:30", title: "Dinner: the fish shack by the bridge", links: [{ label: "Menu", url: "https://example.com/fish-shack" }] },
    ]},
    { date: "2027-07-04", title: "Beach day", summary: "The whole day on the sand, fireworks after dark.", items: [
      { time: "09:00", title: "Set up the umbrella and the tent" },
      { time: "11:00", title: "Boogie boards", who: ["kids"] },
      { time: "12:30", title: "Lunch on the deck" },
      { time: "17:00", title: "Grill" },
      { time: "21:00", title: "Fireworks from the pier" },
    ]},
    { date: "2027-07-05", title: "Lighthouse", summary: "Climb the lighthouse, then the long beach beyond it.", items: [
      { time: "08:30", title: "Drive south", tags: ["Water bottles", "Hats"] },
      { time: "10:00", title: "Climb the lighthouse", links: [{ label: "Tickets", url: "https://example.com/lighthouse" }] },
      { when: "Afternoon", title: "Shelling at the point" },
      { time: "18:00", title: "Shrimp night at home", who: ["grandma", "alex"] },
    ]},
    { date: "2027-07-06", title: "Sound side", summary: "Kayaks in the morning, a slow afternoon.", items: [
      { time: "08:00", title: "Kayaks from the dock", who: ["alex", "sam"] },
      { time: "08:00", title: "Crabbing off the dock", who: ["grandma", "riley"] },
      { when: "Afternoon", title: "Nap, books, cards" },
      { time: "19:30", title: "Mini golf", links: [{ label: "Call", url: "tel:+15555550100" }] },
    ]},
    { date: "2027-07-07", title: "Dunes", summary: "Sand sledding at sunset.", items: [
      { time: "10:00", title: "Beach" },
      { time: "16:30", title: "Dunes: bring the sleds" },
      { time: "19:00", title: "Sunset from the top" },
      { time: "20:00", title: "Ice cream stand" },
    ]},
    { date: "2027-07-08", title: "Pier day", summary: "Fishing, then the aquarium if it rains.", items: [
      { time: "07:00", title: "Fishing off the pier", who: ["alex", "kids"], links: [{ label: "Pier", url: "https://example.com/pier" }] },
      { time: "07:00", title: "Coffee and the farm stand", who: ["jordan", "grandma"] },
      { when: "Rain plan", title: "The aquarium" },
      { time: "18:00", title: "Last-night dinner out", tags: ["!Book a table"] },
    ]},
    { date: "2027-07-09", title: "Home", summary: "One more swim, then the road.", items: [
      { time: "07:00", title: "Sunrise swim" },
      { time: "09:00", title: "Pack the car, sweep the sand" },
      { time: "10:00", title: "Checkout" },
      { time: "11:30", title: "Grandma's flight", who: ["jordan", "grandma"] },
    ]},
  ],

  quests: [
    { id: "swim-ocean",    cat: "water",   pts: 10, title: "Swim in the ocean",        desc: "Past the breakers, with a grown-up." },
    { id: "swim-sound",    cat: "water",   pts: 5,  title: "Swim in the sound",        desc: "The warm side." },
    { id: "boogie",        cat: "water",   pts: 10, title: "Ride a wave to the sand",  desc: "On a boogie board, all the way in." },
    { id: "kayak",         cat: "water",   pts: 15, title: "Kayak to the marsh",       desc: "Out and back. Watch for the herons.", where: "The dock" },
    { id: "sunrise",       cat: "water",   pts: 10, title: "Sunrise swim",             desc: "In the water before 6:30 AM." },
    { id: "lighthouse",    cat: "explore", pts: 15, title: "Climb the lighthouse",     desc: "All 214 steps.", where: "The lighthouse" },
    { id: "dunes",         cat: "explore", pts: 10, title: "Top of the big dune",      desc: "Sunset counts double in your heart, not on the board." },
    { id: "pier-end",      cat: "explore", pts: 5,  title: "Walk to the end of the pier", desc: "Look back at the house." },
    { id: "far-beach",     cat: "explore", pts: 10, title: "The empty beach",          desc: "Walk until you can't see anyone." },
    { id: "pelican",       cat: "spot",    pts: 5,  title: "Pelican dive",             desc: "See one hit the water." },
    { id: "dolphin",       cat: "spot",    pts: 15, title: "Dolphins",                 desc: "A fin is enough. A jump is a story." },
    { id: "crab",          cat: "spot",    pts: 5,  title: "Ghost crab",               desc: "Flashlights on the beach after dark." },
    { id: "heron",         cat: "spot",    pts: 5,  title: "Heron or egret",           desc: "Standing in the marsh." },
    { id: "turtle",        cat: "spot",    pts: 20, title: "Sea turtle tracks",        desc: "Tell a ranger. Don't touch the nest." },
    { id: "hushpuppies",   cat: "food",    pts: 5,  title: "Hush puppies",             desc: "The real test of a fish shack." },
    { id: "shrimp",        cat: "food",    pts: 5,  title: "Peel your own shrimp",     desc: "A whole plate." },
    { id: "icecream",      cat: "food",    pts: 5,  title: "The ice cream stand",      desc: "Any flavor. Twice counts once." },
    { id: "farmstand",     cat: "food",    pts: 5,  title: "A peach from the farm stand", desc: "Eaten over the sink." },
    { id: "minigolf",      cat: "brain",   pts: 10, title: "Win at mini golf",         desc: "Lowest score of the night." },
    { id: "puzzle",        cat: "brain",   pts: 10, title: "Finish the beach-house puzzle", desc: "Every piece. Check under the couch." },
    { id: "sandcastle",    cat: "brain",   pts: 10, title: "A sandcastle with a moat that fills", desc: "Engineering counts." },
  ],

  packing: [
    { id: "must", name: "Must-haves", items: [
      { id: "phone",    text: "Phone and charger" },
      { id: "app",      text: "This app on your Home Screen", note: "Open it once on Wi-Fi so it works offline." },
      { id: "meds",     text: "Your medicines, glasses, contacts" },
      { id: "id",       text: "Photo ID", who: ["alex", "jordan", "grandma"] },
    ]},
    { id: "beach", name: "Beach", items: [
      { id: "suits",    text: "Two swimsuits" },
      { id: "rash",     text: "Rash guard", who: ["sam", "riley"] },
      { id: "sunscreen", text: "Sunscreen (reef-safe)" },
      { id: "hat",      text: "Hat" },
      { id: "sandals",  text: "Sandals and water shoes" },
      { id: "towel",    text: "Beach towel", note: "The house has bath towels only." },
      { id: "goggles",  text: "Goggles", who: ["sam", "riley"] },
    ]},
    { id: "evening", name: "Evenings", items: [
      { id: "hoodie",   text: "Hoodie for the deck" },
      { id: "flashlight", text: "Flashlight for ghost crabs", who: ["sam", "riley"] },
      { id: "book",     text: "A book" },
      { id: "cards",    text: "Cards and the travel puzzle", who: ["jordan"] },
    ]},
  ],
};
