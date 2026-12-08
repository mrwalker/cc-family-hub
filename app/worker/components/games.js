/**
 * games: cards a family's games publish (PUT /api/data/games), one card per game card.
 * Every card of every game takes its turn: the games alternate, and each game's groups
 * alternate within it, so a game with twenty featured cards and two events doesn't show a
 * run of featured ones. Each pass shows the next card (the stream's `max`, 1 by default). A card can be limited to a date range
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
/** Cards a pass shows: the next one. The hub page's Games tab goes through them all. */
export const max = 1;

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

/** A game's cards in its own order: the first of each group, then the second of each, and so on. */
function sequenceOf(cards) {
  const groups = groupsOf(cards), out = [];
  for (let r = 0; r < Math.max(0, ...groups.map(g => g.length)); r++) for (const g of groups) if (g[r]) out.push(g[r]);
  return out;
}

/** Every card, in the order they take turns: the games alternating, each in its own order. */
export function order(list) {
  const games = [...new Set(list.map(c => c.data.game.id))];
  const seqs = games.map(id => sequenceOf(list.filter(c => c.data.game.id === id)));
  const out = [];
  for (let r = 0; r < Math.max(0, ...seqs.map(s => s.length)); r++) for (const s of seqs) if (s[r]) out.push(s[r]);
  return out;
}

/**
 * The cards for one pass: the next `max` of order(), from where the last pass left off.
 * With no limit (?all=1), every card.
 */
export function pick(list, max, turn) {
  const all = order(list);
  if (!Number.isFinite(max) || all.length <= max) return all;
  const start = (turn * max) % all.length;
  return Array.from({ length: max }, (_, i) => all[(start + i) % all.length]);
}

/** The published picture for a games card id ("<game>:<card>"), or null. */
export async function gameImageUrl(data, id) {
  const [gameId, ...rest] = id.split(":");
  const cardId = rest.join(":");
  const g = (Array.isArray(data?.games) ? data.games : []).find(x => x?.id === gameId);
  const c = (Array.isArray(g?.cards) ? g.cards : []).find(x => x?.id === cardId);
  return c?.imageUrl ?? null;
}
