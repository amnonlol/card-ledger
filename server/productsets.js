// Sets made from product lines that TCGplayer files under its promo groups: premium card
// collections, tins and double packs, anniversary and gift sets, illustration boxes, tournament
// and event packs, and promo sources such as the Treasure Cup.
//
// TCGplayer names a card after where it comes from: "Ain (Premium Card Collection -Best Selection
// Vol. 3-)". Each such tag is one set: the cards that carry it, plus the sealed products of that
// name (and their displays and cases). A tag no sealed product carries only becomes a set when it
// reads like a promo source ("Treasure Cup 2025", "Online Regional 2023"), is on at least two
// cards, and all of them are in promo groups; that leaves out character aliases and deck names.

import { CONTAINER, isVariantTag, nameTags, PERSON, productKey } from './names.js';
import { UNLISTED_GROUP_ID } from './normalize.js';

export const LINE_KINDS = [
  { kind: 'collection', label: 'Premium card collections', test: /premium card collection/i },
  { kind: 'tins', label: 'Tins, double packs & DON!! sets', test: /double pack|tin pack|don!! (card pack|set)/i },
  { kind: 'gift', label: 'Gift & anniversary sets', test: /anniversary set|gift collection|special set|binder|devil fruits|mini case|battle kit/i },
  { kind: 'illustration', label: 'Illustration boxes', test: /illustration box/i },
  {
    kind: 'tournament',
    label: 'Tournaments & events',
    test: /tournament|winner|regionals?\b|championship|\bcs ?\d|treasure cup|judge|celebration|top players?|participation|trophy|grand battle|\bcup\b|\bevent\b|battle pack|round 1|finalist|season|party|sealed battle|one piece day|coliseum|deck battle/i,
  },
  { kind: 'campaign', label: 'Promotions & campaigns', test: /./ },
];

const SOURCE = /\b(packs?|sets?|collection|cup|regionals?|championship|tournament|promo|edition|box|kit|event|anniversary|party|battle|day|film|campaign|binder|tin|trophy|convention|coliseum|united|demo|season|cs ?\d+|\d{4}|vol\.?)\b/i;
const PROMO_GROUP_KINDS = new Set(['promo', 'event', 'other']);
// Card names tagged after these are decks and boosters, which are TCGplayer groups already.
const OWN_GROUP_KINDS = new Set(['starter']);

const isCardNumber = tag => /^\d+$/.test(tag) || /^[A-Z]+\d*-\d+$/i.test(tag);

export function slugify(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function build(db) {
  const cards = db
    .prepare(`SELECT p.product_id, p.name, g.kind FROM products p JOIN groups g USING (group_id)
      WHERE p.is_card = 1 AND p.name LIKE '%(%' AND p.group_id <> ${UNLISTED_GROUP_ID}`)
    .all();
  const sealed = db
    .prepare('SELECT p.product_id, p.name, g.kind FROM products p JOIN groups g USING (group_id) WHERE p.is_card = 0 ORDER BY p.product_id')
    .all();

  // Sealed products by the tag their cards carry. "X Display" and "X Case" go with X;
  // "Tin Pack Set Vol. 2 -Sabo-" is also found under "Tin Pack Set Vol. 2".
  const exact = new Map();
  const general = new Map();
  const file = (map, key, product) => (map.get(key) ?? map.set(key, []).get(key)).push(product);
  for (const s of sealed) {
    const container = CONTAINER.exec(s.name);
    const base = container ? `${container[1]}${container[3] || ''}` : s.name;
    file(exact, productKey(base), { ...s, container: !!container });
    const who = PERSON.exec(base);
    if (who) file(general, productKey(base.replace(who[0], '')), { ...s, container: !!container });
  }

  const tags = new Map();
  for (const c of cards) {
    for (const tag of nameTags(c.name)) {
      if (!tag || isCardNumber(tag) || isVariantTag(tag)) continue;
      const key = productKey(tag);
      if (!key) continue;
      const entry = tags.get(key) ?? tags.set(key, { spellings: new Map(), cards: new Set(), promoOnly: true }).get(key);
      entry.spellings.set(tag, (entry.spellings.get(tag) || 0) + 1);
      entry.cards.add(c.product_id);
      if (!PROMO_GROUP_KINDS.has(c.kind)) entry.promoOnly = false;
    }
  }

  const list = [];
  const byId = new Map();
  for (const [key, entry] of tags) {
    const products = [...new Map([...(exact.get(key) ?? []), ...(general.get(key) ?? [])].map(p => [p.product_id, p])).values()];
    if (products.some(p => OWN_GROUP_KINDS.has(p.kind))) continue;
    const spelling = [...entry.spellings].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const name = spelling.replace(/^one piece card game:?\s*/i, '');
    if (!products.length && !(entry.cards.size >= 2 && entry.promoOnly && SOURCE.test(name))) continue;
    let id = slugify(name);
    for (let n = 2; byId.has(id); n++) id = `${slugify(name)}-${n}`;
    const card_ids = [...entry.cards].sort((a, b) => a - b);
    const sealed_ids = products.sort((a, b) => a.container - b.container || a.product_id - b.product_id).map(p => p.product_id);
    const set = {
      id,
      key,
      name,
      kind: LINE_KINDS.find(k => k.test.test(name)).kind,
      card_ids,
      sealed_ids,
      // TCGplayer product ids grow over time: the first one stands in for a release date.
      first_id: Math.min(...card_ids, ...sealed_ids),
    };
    list.push(set);
    byId.set(id, set);
  }
  list.sort((a, b) => b.first_id - a.first_id);
  return { list, byId };
}

const cache = new WeakMap();

/** The product-line sets, rebuilt when the catalog changes. */
export function productSets(db) {
  const stamp = Object.values(
    db.prepare('SELECT COUNT(*) AS n, MAX(product_id) AS m, TOTAL(LENGTH(name)) AS l, (SELECT COUNT(*) FROM groups) AS g FROM products').get(),
  ).join(':');
  const hit = cache.get(db);
  if (hit?.stamp === stamp) return hit.index;
  const index = build(db);
  cache.set(db, { stamp, index });
  return index;
}

/** SQL condition on `p` for one product-line set. */
export function productSetScope(set) {
  return `p.product_id IN (${[...set.card_ids, ...set.sealed_ids].map(Number).join(', ')})`;
}

/**
 * The same summary listSets gives a TCGplayer group: card_count, sealed_count, set_value (all
 * cards at market), owned_unique, owned_value, cover_image; plus the sealed products with their
 * market price. playset_cost is null: a product line has no playset.
 */
export function productSetSummaries(db, sets, { portfolioId = null } = {}) {
  const ids = [...new Set(sets.flatMap(s => [...s.card_ids, ...s.sealed_ids]))].map(Number);
  if (!ids.length) return [];
  const inList = ids.join(', ');
  const info = new Map(
    db
      .prepare(`
        SELECT p.product_id, p.name, p.image_url, COALESCE(pp.market, pp.last_market) AS price
        FROM products p LEFT JOIN product_price pp USING (product_id) WHERE p.product_id IN (${inList})`)
      .all()
      .map(r => [r.product_id, r]),
  );
  // Product id -> value of the copies owned (0 when they have no price).
  const owned = new Map(
    db
      .prepare(`
        SELECT i.product_id, TOTAL(i.quantity * COALESCE(i.price_override, pr.market, pr.last_market)) AS value
        FROM items i LEFT JOIN prices pr ON pr.product_id = i.product_id AND pr.sub_type = i.sub_type
        WHERE i.product_id IN (${inList}) ${portfolioId ? 'AND i.portfolio_id = :portfolio_id' : ''} GROUP BY i.product_id`)
      .all(portfolioId ? { portfolio_id: portfolioId } : {})
      .map(r => [r.product_id, r.value]),
  );
  return sets.map(s => {
    const cards = s.card_ids.map(id => info.get(id)).filter(Boolean);
    const sealed = s.sealed_ids.map(id => info.get(id)).filter(Boolean);
    const priced = cards.filter(c => c.price != null);
    const topCard = [...cards].filter(c => c.image_url).sort((a, b) => (b.price ?? -1) - (a.price ?? -1))[0];
    return {
      group_id: s.id,
      name: s.name,
      abbreviation: null,
      kind: s.kind,
      published_on: null,
      line: true,
      first_id: s.first_id,
      card_count: cards.length,
      sealed_count: sealed.length,
      set_value: priced.length ? Math.round(priced.reduce((sum, c) => sum + c.price, 0) * 100) / 100 : null,
      owned_unique: cards.filter(c => owned.has(c.product_id)).length,
      owned_value: Math.round(cards.reduce((sum, c) => sum + (owned.get(c.product_id) ?? 0), 0) * 100) / 100,
      playset_cost: null,
      playset_cards: 0,
      playset_target: 0,
      playset_owned: 0,
      playset_complete: 0,
      cover_image: sealed.find(p => p.image_url)?.image_url ?? topCard?.image_url ?? null,
      sealed: sealed.map(p => ({ product_id: p.product_id, name: p.name, price: p.price })),
    };
  });
}
