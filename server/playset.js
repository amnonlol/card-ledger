// Playsets for buying: which version of each card number is its base version, and which numbers
// you are short of a playset of. The owner's rules (2026-12-15):
// - a playset is 4 copies of the base version, 1 of a leader. Other versions don't count toward it:
//   2 base prints and 2 alternate arts are not a playset;
// - the base version is the print from the booster set or starter deck whose code the number
//   carries (OP01-016 from OP01, ST01-012 from ST-01), without a version tag;
// - promos (P- numbers) are "more complicated, usually the cheapest one". Read here as: of the
//   plain printings (no prize or special tag; reissues such as "(Reprint)" and "(Pirate Foil)"
//   included), the one you own the most copies of, so a playset you already hold of one printing
//   counts; when you own none, the cheapest.
// Copies of a plain "(Reprint)" of the base card (same card, same art) count toward its playset.
// Only Leader, Character, Event and Stage cards count (no DON!! cards). Sets not out yet count too,
// card by card as TCGplayer lists them (the owner, 2026-12-15: ST-37 and ST-38 belong on the list).
//
// This differs from the Sets page's "Playset" bar, which counts every version of a number, and from
// its "Playset" cost, which looks at each set on its own (prints.js).

import { hasVersionTag, setCodes } from './collecting.js';
import { eventGroup, isPlainReprint, isReissue, onlyNumberTags, PLAYSET_CARD, playsetNeed, PROMO_PRIZE, SET_KINDS } from './prints.js';

export const PROMOS_SECTION = { key: 'promos', name: 'Promos (P-XXX)', abbr: 'P', published_on: null };

const price = c => c.market ?? c.last_market ?? null;
const byPrice = (a, b) => (price(a) ?? Infinity) - (price(b) ?? Infinity) || a.product_id - b.product_id;

/** The base version among every version of one card number, and which rule picked it. */
export function pickBase(number, versions) {
  const prefix = String(number).split('-')[0].toUpperCase();
  if (prefix === 'P') {
    const plain = versions.filter(c => (!hasVersionTag(c.name) || isReissue(c)) && !PROMO_PRIZE.test(c.name));
    const pool = plain.length ? plain : versions;
    const owned = pool.filter(c => c.owned > 0).sort((a, b) => b.owned - a.owned || byPrice(a, b));
    if (owned.length) return { base: owned[0], rule: 'the promo printing you own most of' };
    return { base: [...pool].sort(byPrice)[0], rule: 'the cheapest promo printing' };
  }
  const native = versions
    .filter(c => SET_KINDS.has(c.kind) && setCodes(c.set_abbr).includes(prefix) && !hasVersionTag(c.name))
    .sort(
      (a, b) =>
        eventGroup(a.set_abbr) - eventGroup(b.set_abbr) ||
        onlyNumberTags(b.name) - onlyNumberTags(a.name) ||
        byPrice(a, b),
    );
  if (native.length) return { base: native[0], rule: `the ${native[0].set_abbr} print` };
  const plain = versions.filter(c => !hasVersionTag(c.name));
  const base = [...(plain.length ? plain : versions)].sort(byPrice)[0];
  return { base, rule: 'no print from its own set: the cheapest plain one' };
}

const CARDS = `
  SELECT p.product_id, p.name, p.number, p.rarity, p.card_type, p.image_url, p.url,
    g.group_id, g.name AS set_name, g.abbreviation AS set_abbr, g.kind, g.published_on,
    pp.sub_type, pp.market, pp.last_market, pp.last_market_date, COALESCE(o.owned, 0) AS owned
  FROM products p JOIN groups g USING (group_id)
  LEFT JOIN product_price pp USING (product_id)
  LEFT JOIN (SELECT product_id, SUM(quantity) AS owned FROM items GROUP BY product_id) o USING (product_id)
  WHERE ${PLAYSET_CARD}`;

/**
 * Every card number (or just `number`) with its base version: Map number -> {
 *   number, base (card row with owned copies and price), rule, need, have (copies of the base),
 *   short, other_owned (copies of the number's other versions), wanted (short of a playset),
 *   section ({ key, name, abbr, published_on }: the set it is listed under) }.
 */
export function playsetBases(db, { number = null } = {}) {
  const rows = db.prepare(number == null ? CARDS : `${CARDS} AND p.number = ?`).all(...(number == null ? [] : [number]));
  const byNumber = new Map();
  for (const r of rows) (byNumber.get(r.number) ?? byNumber.set(r.number, []).get(r.number)).push(r);
  const out = new Map();
  for (const [num, versions] of byNumber) {
    const { base, rule } = pickBase(num, versions);
    const need = playsetNeed(base);
    // Plain "(Reprint)" printings are the base card again, so their copies count too.
    const counted = versions.filter(c => c === base || (!num.startsWith('P-') && isPlainReprint(c)));
    const have = counted.reduce((s, c) => s + c.owned, 0);
    const short = Math.max(0, need - have);
    out.set(num, {
      number: num,
      base,
      rule,
      need,
      have,
      short,
      other_owned: versions.reduce((s, c) => s + (counted.includes(c) ? 0 : c.owned), 0),
      wanted: short > 0,
      section: num.startsWith('P-')
        ? PROMOS_SECTION
        : { key: String(base.group_id), name: base.set_name, abbr: base.set_abbr, published_on: base.published_on },
    });
  }
  return out;
}

/** The playset entry of a product when it is the base version of its number, else null. */
export function playsetOf(db, productId) {
  const row = db.prepare('SELECT number FROM products WHERE product_id = ?').get(productId);
  if (!row?.number) return null;
  const entry = playsetBases(db, { number: row.number }).get(row.number);
  return entry?.base.product_id === productId ? entry : null;
}
