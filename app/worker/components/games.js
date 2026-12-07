/**
 * games: cards a family's games publish (PUT /api/data/games), one card per game card.
 * The stream's `max` makes them take turns. A card can be limited to a date range
 * (`from`, `until`: an event that's on, news that's fresh). A game's own app (a page in
 * the family's public/ folder) reads the rest of what it published from GET /api/data/games.
 *
 *   published: { games: [{ id, name, emoji?, url?, app?,
 *                          cards: [{ id, kicker?, headline, detail?, lines?, imageUrl?, art?, emoji?, from?, until? }] }] }
 *   data: { game: { id, name, url }, kicker, headline, detail, lines[], image, art }
 *     image: the card's picture served under the stream, or null. art: the picture is artwork
 *     on a clear background (a sprite), to draw whole rather than fill the card with.
 */

export const id = "games";

/** A short, stable hash, so a changed picture gets a new image URL (screens cache by URL). */
export function imageVersion(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export async function cards(ctx) {
  const published = await ctx.data("games");
  const out = [];
  for (const g of Array.isArray(published?.games) ? published.games : []) {
    if (!g?.id || !g.name) continue;
    const gameUrl = g.url ? new URL(g.url, ctx.hubUrl).href : null;
    for (const c of Array.isArray(g.cards) ? g.cards : []) {
      if (!c?.id || !c.headline) continue;
      if (c.from && c.from > ctx.today) continue;
      if (c.until && c.until < ctx.today) continue;
      const cardId = `games:${g.id}:${c.id}`;
      const image = c.imageUrl ? `${ctx.image(cardId)}?v=${imageVersion(c.imageUrl)}` : null;
      const emoji = c.emoji ?? g.emoji ?? "🎮";
      out.push({
        id: cardId,
        title: c.kicker ? `${g.name} · ${c.kicker}` : g.name,
        url: gameUrl ?? `${ctx.hubUrl}#games`,
        glance: {
          headline: c.headline,
          detail: c.detail ?? "",
          ...(image ? { image } : { emoji }),
        },
        data: {
          game: { id: g.id, name: g.name, url: gameUrl },
          kicker: c.kicker ?? null,
          headline: c.headline,
          detail: c.detail ?? null,
          lines: Array.isArray(c.lines) ? c.lines : [],
          image,
          art: !!c.art,
          emoji,
        },
      });
    }
  }
  return out;
}

/** The published picture for a games card id ("<game>:<card>"), or null. */
export async function gameImageUrl(data, id) {
  const [gameId, ...rest] = id.split(":");
  const cardId = rest.join(":");
  const g = (Array.isArray(data?.games) ? data.games : []).find(x => x?.id === gameId);
  const c = (Array.isArray(g?.cards) ? g.cards : []).find(x => x?.id === cardId);
  return c?.imageUrl ?? null;
}
