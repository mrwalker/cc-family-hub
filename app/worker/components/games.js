/**
 * games: cards a family's games publish (PUT /api/data/games), one card per game card.
 * Each pass shows one game (the games take turns) and one card of each of its groups (each
 * group's cards take turns), up to the stream's `max`. A card can be limited to a date range
 * (`from`, `until`: an event that's on, news that's fresh). A game's own app (a page in
 * the family's public/ folder) reads the rest of what it published from GET /api/data/games.
 *
 *   published: { games: [{ id, name, emoji?, url?, app?,
 *                          cards: [{ id, group?, kicker?, headline, detail?, lines?, imageUrl?, art?, emoji?, from?, until? }] }] }
 *     group: what kind of card (events, news…); defaults to the kicker.
 *   data: { game: { id, name, url }, group, kicker, headline, detail, lines[], image, art }
 *     image: the card's picture served under the stream, or null. art: the picture is artwork
 *     on a clear background (a sprite), to draw whole rather than fill the card with.
 */

export const id = "games";
/** Cards a pass shows: one of each group, for a game with up to four kinds of card. */
export const max = 4;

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
          ...(image ? { image, ...(c.art ? { art: true } : {}) } : { emoji }),
        },
        data: {
          game: { id: g.id, name: g.name, url: gameUrl },
          group: c.group ?? c.kicker ?? "",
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

/** A game's cards by group, groups in the order they're first published. */
function groupsOf(list) {
  const groups = new Map();
  for (const c of list) {
    const k = c.data.group ?? "";
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  return [...groups.values()];
}

/**
 * The cards for one pass: one game, in turn, and the next card of each of its groups, up to
 * `max` (more groups than that take turns too). With no limit (?all=1), every card, games
 * one after another, each game's groups interleaved.
 */
export function pick(list, max, turn) {
  const games = [...new Set(list.map(c => c.data.game.id))];
  if (!games.length) return [];
  const of = id => groupsOf(list.filter(c => c.data.game.id === id));
  if (!Number.isFinite(max)) {
    return games.flatMap(id => {
      const groups = of(id), out = [];
      for (let r = 0; r < Math.max(...groups.map(g => g.length)); r++) for (const g of groups) if (g[r]) out.push(g[r]);
      return out;
    });
  }
  const round = Math.floor(turn / games.length);
  const one = of(games[turn % games.length]).map(g => g[round % g.length]);
  if (one.length <= max) return one;
  const start = (round * max) % one.length;
  return Array.from({ length: max }, (_, i) => one[(start + i) % one.length]);
}

/** The published picture for a games card id ("<game>:<card>"), or null. */
export async function gameImageUrl(data, id) {
  const [gameId, ...rest] = id.split(":");
  const cardId = rest.join(":");
  const g = (Array.isArray(data?.games) ? data.games : []).find(x => x?.id === gameId);
  const c = (Array.isArray(g?.cards) ? g.cards : []).find(x => x?.id === cardId);
  return c?.imageUrl ?? null;
}
