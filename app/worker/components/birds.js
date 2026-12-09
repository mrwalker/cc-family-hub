/**
 * birds: one card per species at the family's Bird Buddy feeder this week, newest visit
 * first, over its newest photo (a different one each turn when there are several).
 * Fed by the bird-buddy input (birds.js). No account set up, or no visits this week:
 * no cards.
 *
 *   data: { bird: { id, name, visits, lastVisit, seen, newSpecies },
 *           photo: { url } | null, next: [] }
 *
 * `seen` is when it last visited, for people: "Today, 2:14 PM", "Yesterday", "Mon, Dec 7".
 * `visits` counts its postcards this week, or null.
 */

import { ymd, addDays, dateLabel, timeLabel } from "../util.js";

export const id = "birds";

/** A week's visitors can be a dozen species; show up to six a pass, taking turns. */
export const max = 6;

/** "Today, 2:14 PM", "Yesterday, 7:02 AM", "Mon, Dec 7". */
export function seenLabel(iso, ctx) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const day = ymd(at, ctx.tz);
  const time = timeLabel(at, ctx.tz, ctx.locale);
  if (day === ctx.today) return `Today, ${time}`;
  if (day === addDays(ctx.today, -1)) return `Yesterday, ${time}`;
  return dateLabel(day, ctx.locale, { weekday: "short", month: "short", day: "numeric" });
}

export async function cards(ctx) {
  const list = await ctx.birds();
  const birds = (list?.birds ?? []).filter(b => b?.id && b.name);
  return birds.map(b => {
    const cardId = `birds:${b.id}`;
    const photo = b.photos?.length ? b.photos[ctx.turn % b.photos.length] : null;
    const url = photo ? `${ctx.image(cardId)}?v=${encodeURIComponent(photo.id)}` : null;
    const seen = b.lastVisit ? seenLabel(b.lastVisit, ctx) : "";
    const visits = Number.isFinite(b.visits) ? b.visits : null;
    const detail = b.newSpecies ? `New to the feeder · ${seen}`
      : [seen, visits > 1 ? `${visits} visits this week` : null].filter(Boolean).join(" · ");
    return {
      id: cardId,
      title: "At the feeder",
      url: `${ctx.hubUrl}#birds`,
      glance: {
        headline: b.name,
        detail,
        emoji: "🐦",
        ...(url ? { image: url } : {}),
      },
      data: {
        bird: { id: b.id, name: b.name, visits, lastVisit: b.lastVisit ?? null, seen, newSpecies: b.newSpecies === true },
        photo: url ? { url } : null,
        next: [],
      },
    };
  });
}
