// Which print of a card is the ordinary one: no parallel, alternate art, SP or other special print.
// Explore hides these on request, and a set's playset cost is worked out from them.
//
// playset.js answers a different question (the one base version of a card number across every set);
// here each set is looked at on its own, so a premium booster's "(Reprint)" is that set's base print.

import { hasVersionTag, isCardNumber } from './collecting.js';
import { nameTags } from './names.js';
import { UNLISTED_GROUP_ID } from './normalize.js';

/** Sets with ordinary and special prints side by side: every booster (OP, EB, PRB) and deck. */
export const SET_KINDS = new Set(['booster', 'extra', 'premium', 'starter']);

/**
 * SQL on `p`: the cards a playset is counted over. DON!! cards and anything else without a
 * Leader/Character/Event/Stage type are left out, and so are the cards TCGplayer does not list
 * (unlisted.js), which are mostly Japanese and Chinese prints.
 */
export const PLAYSET_CARD = `p.is_card = 1 AND p.number IS NOT NULL AND p.number <> '' AND p.card_type IN ('Leader', 'Character', 'Event', 'Stage')
  AND p.group_id <> ${UNLISTED_GROUP_ID}`;

export const playsetNeed = card => (card.card_type === 'Leader' ? 1 : 4);

// Prize and trophy printings of promos, on top of the version tags.
export const PROMO_PRIZE = /\b(trophy|champion(ship)? card|top \d+)\b/i;
// A reissue in a later product: "(Reprint)" is the same card again; "(Jolly Roger Foil)" and
// "(Pirate Foil)" are the same art in foil.
const REISSUE_TAG = /^(reprint|jolly roger foil|pirate foil)$/i;
const versionTags = name => nameTags(name).filter(t => !isCardNumber(t));
export const isPlainReprint = c =>
  versionTags(c.name).length > 0 && versionTags(c.name).every(t => /^reprint$/i.test(t)) && !hasVersionTag(c.name.replace(/\(reprint\)/gi, ''));
export const isReissue = c =>
  versionTags(c.name).some(t => REISSUE_TAG.test(t)) && !hasVersionTag(c.name.replace(/\((reprint|jolly roger foil|pirate foil)\)/gi, ''));

/** Any plain reprint, with a name to tell the card apart too: "Mr.3 (Galdino) (Reprint)". */
const isReprint = c => /\((promo )?reprint\)/i.test(c.name) && !hasVersionTag(c.name.replace(/\((promo )?reprint\)/gi, ''));

/** "(001)" and "(OP15-108)" only tell cards apart; a name with no other tag is the plainest. */
export const onlyNumberTags = name => nameTags(name).every(isCardNumber);
/** Release-event and pre-release groups ("ST-01 PRE", "OP13 ANN") hold the same numbers as the set. */
export const eventGroup = abbr => /\s/.test(String(abbr ?? '').trim());

// Treasure rares and SPs can come without a tag in their name ("Zoro-Juurou (ST18-004)" in OP09).
const SPECIAL_RARITY = new Set(['TR', 'SP']);

/**
 * The ordinary prints among the versions of one card number in one set. Where a set has a print
 * with no tag at all, one with a tag of its own ("Nami (CS26-27 Regionals Season 2 Top 64)") is not
 * ordinary. A promo's name always carries its product, so there (`tagged`) every plain one counts.
 */
export function ordinaryPrints(versions, { tagged = false } = {}) {
  const plain = versions.filter(
    c => !SPECIAL_RARITY.has(c.rarity) && !PROMO_PRIZE.test(c.name) && (!hasVersionTag(c.name) || isReprint(c)),
  );
  if (tagged) return plain;
  const bare = plain.filter(c => onlyNumberTags(c.name) || isReprint(c));
  return bare.length ? bare : plain;
}

// A card of a set not out yet may have no type (or number) on TCGplayer so far; it counts here all the same.
const CARDS = `
  SELECT p.product_id, p.group_id, p.name, p.number, p.rarity, p.card_type, g.kind, g.abbreviation AS set_abbr
  FROM products p JOIN groups g USING (group_id)
  WHERE p.is_card = 1 AND COALESCE(p.card_type, '') <> 'DON!!' AND COALESCE(p.rarity, '') <> 'DON!!'`;

function groupBy(rows, keyOf) {
  const out = new Map();
  for (const r of rows) (out.get(keyOf(r)) ?? out.set(keyOf(r), []).get(keyOf(r))).push(r);
  return out;
}

const cache = new WeakMap();

/**
 * Product ids of the ordinary prints in boosters and starter decks, as a JSON list for json_each().
 * Pre-release and release-event groups are not counted. Rebuilt when the catalog changes.
 */
export function basePrintIds(db) {
  const stamp = Object.values(
    db.prepare('SELECT COUNT(*) AS n, MAX(product_id) AS m, TOTAL(LENGTH(name)) AS l, TOTAL(LENGTH(rarity)) AS r, (SELECT COUNT(*) FROM groups) AS g FROM products').get(),
  ).join(':');
  const hit = cache.get(db);
  if (hit?.stamp === stamp) return hit.ids;
  const rows = db.prepare(CARDS).all().filter(c => SET_KINDS.has(c.kind) && !eventGroup(c.set_abbr));
  const ids = [];
  for (const versions of groupBy(rows, c => `${c.group_id}|${c.number || `#${c.product_id}`}`).values()) {
    for (const c of ordinaryPrints(versions)) ids.push(c.product_id);
  }
  const json = JSON.stringify(ids);
  cache.set(db, { stamp, ids: json });
  return json;
}

const PRICED = `
  SELECT p.product_id, p.group_id, p.name, p.number, p.rarity, p.card_type, g.kind,
    COALESCE(pp.market, pp.last_market) AS price
  FROM products p JOIN groups g USING (group_id) LEFT JOIN product_price pp USING (product_id)
  WHERE ${PLAYSET_CARD}`;

/** Cheapest playset over `rows`: per number, 4 copies (1 of a leader) of its cheapest ordinary print. */
function costOf(rows, opts) {
  let cost = 0;
  let cards = 0;
  for (const versions of groupBy(rows, c => c.number).values()) {
    const ordinary = ordinaryPrints(versions, opts);
    const prices = (ordinary.length ? ordinary : versions.filter(isReissue)).filter(c => c.price != null).map(c => c.price);
    if (!prices.length) continue;
    cost += Math.min(...prices) * playsetNeed(versions[0]);
    cards++;
  }
  return cards ? Math.round(cost * 100) / 100 : null;
}

/**
 * What a playset of each set costs at market: Map group id -> USD, and 'promos' for every P- number.
 * Numbers a set has only special prints of (an SP of an older card) are left out, as are cards
 * without a price. TCGplayer's promo set counts its P- numbers only: its other cards are promo
 * prints of booster cards. A foil reissue stands in where a premium booster has no plain reprint.
 */
export function playsetCosts(db) {
  const rows = db.prepare(PRICED).all();
  const promos = list => list.filter(c => c.number.startsWith('P-'));
  const out = new Map();
  for (const [groupId, cards] of groupBy(rows, c => c.group_id)) {
    const { kind } = cards[0];
    out.set(groupId, costOf(kind === 'promo' ? promos(cards) : cards, { tagged: !SET_KINDS.has(kind) }));
  }
  out.set('promos', costOf(promos(rows), { tagged: true }));
  return out;
}
