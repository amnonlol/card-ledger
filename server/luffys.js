// The Luffy binder (the Luffys tab): one pocket per product, set or event, with the Luffy on its
// cover or the one that stands for it. The pockets and picks come from luffy-slots.js; what the owner
// changes (another Luffy, a pocket removed or added) is kept in the table luffy_slots and wins over it.
//
// A pocket holds one card, or a question mark when the card is not in the catalog, and other versions
// of it ("alts"). Some cards are not a Luffy but have him in the art, so any card can go in a pocket.
//
// Nothing here uses Node.js: the web copy runs this file in the browser too.

import { BadRequest, NotFound } from './catalog.js';
import { characterOf, isDon, isSpecialVersion, luffyProductOf } from './collecting.js';
import { nowIso } from './dbutil.js';
import { LUFFY_IN_ART, LUFFY_SLOTS } from './luffy-slots.js';
import { plainName, productKey } from './names.js';
import { UNLISTED_GROUP_ID } from './normalize.js';

const SEED = new Map(LUFFY_SLOTS.map(s => [s.key, s]));
const OWN_KEY = /^c:([1-9]\d*)(-\d+)?$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/;
export const NOTE_MAX = 160;
const LABEL_MAX = 120;
const ALTS_MAX = 12;

const CARD_SQL = `
  SELECT p.product_id, p.name, p.number, p.rarity, p.card_type, p.is_card, p.image_url,
    g.group_id, g.name AS set_name, g.abbreviation AS set_abbr, g.kind, g.published_on, g.group_id = ${UNLISTED_GROUP_ID} AS unlisted,
    pp.market, pp.last_market, pp.last_market_date, COALESCE(o.owned, 0) AS owned
  FROM products p JOIN groups g USING (group_id)
  LEFT JOIN product_price pp USING (product_id)
  LEFT JOIN (SELECT product_id, SUM(quantity) AS owned FROM items GROUP BY product_id) o USING (product_id)`;

const fromRow = ({ market, last_market, last_market_date, ...c }) => ({
  ...c,
  is_card: !!c.is_card,
  price: market ?? last_market ?? null,
  price_as_of: market == null && last_market != null ? last_market_date : null,
});

/** Map product id -> card, for the ids the catalog has. */
function cardsById(db, ids) {
  const list = [...new Set(ids)].filter(id => id != null);
  const rows = db.prepare(`${CARD_SQL} WHERE p.product_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(list));
  return new Map(rows.map(r => [r.product_id, fromRow(r)]));
}

/** What the page needs of a card. */
const shown = c => ({
  product_id: c.product_id,
  name: c.name,
  number: c.number,
  rarity: c.rarity,
  set_name: c.set_name,
  image_url: c.image_url,
  owned: c.owned,
  price: c.price,
  price_as_of: c.price_as_of,
  unlisted: !!c.unlisted,
});

// ---------- pockets ----------

/** The stored changes: Map key -> { removed, card, alts, note, label, date }. */
export function luffyRows(db) {
  const rows = db.prepare('SELECT slot, removed, card, alts, note, label, date FROM luffy_slots ORDER BY slot').all();
  return new Map(rows.map(({ slot, ...r }) => [slot, { ...r, removed: !!r.removed, alts: JSON.parse(r.alts) }]));
}

/** A pocket as it stands: the one of luffy-slots.js with the owner's row over it. */
function merged(key, row) {
  const seed = SEED.get(key);
  if (!row) return seed && { ...seed, removed: false, own: false, changed: false };
  return {
    key,
    date: row.date ?? seed?.date ?? '',
    label: row.label ?? seed?.label ?? '',
    card: row.card,
    number: row.card == null ? seed?.number ?? null : null,
    alts: row.alts,
    note: row.note ?? seed?.note ?? '',
    removed: row.removed,
    own: !seed,
    changed: !!seed,
  };
}

/** Every pocket in binder order, removed ones included: luffy-slots.js's order, the owner's own by date. */
function allSlots(db) {
  const rows = luffyRows(db);
  const slots = LUFFY_SLOTS.map(s => merged(s.key, rows.get(s.key)));
  const own = [...rows].filter(([key]) => !SEED.has(key)).map(([key, row]) => merged(key, row));
  // Without a date a pocket goes last.
  own.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.label.localeCompare(b.label));
  for (const s of own) {
    const at = s.date ? slots.findIndex(x => (x.date || '9999') > s.date) : -1;
    if (at < 0) slots.push(s);
    else slots.splice(at, 0, s);
  }
  return slots;
}

const find = (db, key) => {
  const slot = merged(key, luffyRows(db).get(key));
  if (!slot) throw new NotFound(`No such Luffy pocket: ${key}`);
  return slot;
};

/** A pocket with its cards in full. A card the catalog lost shows as a question mark. */
function filled(slot, cards) {
  const card = cards.get(slot.card);
  return {
    key: slot.key,
    date: slot.date,
    label: slot.label,
    note: slot.note,
    number: slot.number ?? null,
    card: card ? shown(card) : null,
    alts: slot.alts.map(id => cards.get(id)).filter(Boolean).map(shown),
    own: slot.own,
    changed: slot.changed,
  };
}

/**
 * The binder: { slots: pockets in order, owned: how many have their card in the collection, other: how
 * many only have another version of it there, unknown: question marks }.
 */
export function luffyBinder(db) {
  const live = allSlots(db).filter(s => !s.removed);
  const cards = cardsById(db, live.flatMap(s => [s.card, ...s.alts]));
  const slots = live.map(s => filled(s, cards));
  const owned = slots.filter(s => s.card?.owned > 0).length;
  const other = slots.filter(s => s.card?.owned === 0 && s.alts.some(a => a.owned > 0)).length;
  return { slots, owned, other, unknown: slots.filter(s => !s.card).length };
}

// ---------- suggestions ----------

/** Every card that could be a Luffy pick: named after him, one of his attacks, or known to show him. */
function candidates(db) {
  return db
    .prepare(`${CARD_SQL} WHERE p.is_card = 1 AND (p.name LIKE '%Luffy%' OR p.name LIKE '%Gum-Gum%' OR p.product_id IN (SELECT value FROM json_each(?)))`)
    .all(JSON.stringify([...LUFFY_IN_ART]))
    .map(fromRow);
}

/** The product a card is from, as luffyProductOf has it; null for a promo that names no product. */
const productOf = card => {
  const { key } = luffyProductOf(card);
  return key.startsWith('p') ? null : key;
};

/** Cards to change a pocket to: the other Luffys of its product first, then other versions of its cards. */
export function luffySuggestions(db, key) {
  const slot = find(db, key);
  const now = [...cardsById(db, [slot.card, ...slot.alts, ...(SEED.get(key) ? [SEED.get(key).card, ...SEED.get(key).alts] : [])]).values()];
  // By its name too, for a question mark TCGplayer lists later: "(Treasure Cup December 2026)".
  const products = new Set([...now.map(productOf), `t:${productKey(slot.label)}`]);
  const numbers = new Set([...now.map(c => c.number), slot.number].filter(Boolean));
  const don = now.some(isDon);
  const score = c =>
    (products.has(productOf(c)) ? 8 : 0) + (isDon(c) === don ? 4 : 0) + (characterOf(c) === 'luffy' ? 2 : 0) + (isSpecialVersion(c.name) ? 1 : 0);
  const items = candidates(db)
    .filter(c => products.has(productOf(c)) || numbers.has(c.number))
    .sort((a, b) => score(b) - score(a) || (b.price ?? -1) - (a.price ?? -1) || a.product_id - b.product_id)
    .slice(0, 60)
    .map(c => ({ ...shown(c), why: products.has(productOf(c)) ? 'Same product' : `Another ${c.number}` }));
  const seed = SEED.get(key);
  return { slot: filled(slot, cardsById(db, [slot.card, ...slot.alts])), original: seed && slot.changed ? { card: seed.card, alts: seed.alts, note: seed.note } : null, items };
}

// ---------- the card page ----------

/** First day TCGplayer had a price for the product, when that is after the history starts. */
function firstPriced(db, productId) {
  const start = db.prepare('SELECT MIN(date) AS d FROM price_history').get().d;
  const first = db.prepare('SELECT MIN(date) AS d FROM price_history WHERE product_id = ?').get(productId).d;
  return first && first > start ? first : '';
}

/**
 * Where a card is in the binder and where it could go: { in: [{ key, label, main }], removed: the same for
 * pockets taken out, match: key of the pocket of its product or null, own: { key, label, date } for a
 * pocket of its own, pockets: [{ key, label, date, empty, removed }] }.
 */
export function luffyPlaces(db, productId) {
  const card = cardsById(db, [productId]).get(productId);
  if (!card) throw new NotFound(`Unknown product ${productId}`);
  const slots = allSlots(db);
  const holds = slots
    .filter(s => s.card === productId || s.alts.includes(productId))
    .map(s => ({ key: s.key, label: s.label, main: s.card === productId, removed: s.removed }));
  const product = productOf(card);
  const cards = cardsById(db, slots.flatMap(s => [s.card, ...s.alts]));
  const fits = product ? slots.filter(s => [s.card, ...s.alts].some(id => cards.has(id) && productOf(cards.get(id)) === product)) : [];
  // DON!! cards of a double pack are listed under its booster set: a DON!! goes with the DON!! pocket.
  const sameKind = s => cards.has(s.card) && isDon(cards.get(s.card)) === isDon(card);
  const match = fits.find(s => !s.removed && sameKind(s)) ?? fits.find(s => !s.removed) ?? fits[0];
  const fromSet = !['promo', 'other', 'unlisted'].includes(card.kind);
  const label = fromSet || product ? luffyProductOf(card).label : plainName(card.name);
  // A pocket made for this card can hold another by now: then the next one gets a name of its own.
  const keys = new Set(slots.map(s => s.key));
  let ownKey = `c:${productId}`;
  for (let n = 2; keys.has(ownKey); n++) ownKey = `c:${productId}-${n}`;
  return {
    in: holds.filter(h => !h.removed),
    removed: holds.filter(h => h.removed),
    match: match?.key ?? null,
    own: { key: ownKey, label, date: fromSet ? card.published_on?.slice(0, 10) ?? '' : firstPriced(db, productId) },
    pockets: slots.map(s => ({ key: s.key, label: s.label, date: s.date, empty: !cards.has(s.card), removed: s.removed })),
  };
}

// ---------- changes ----------

const text = (v, max, what) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (s.length > max) throw new BadRequest(`The ${what} is too long (${max} characters at most)`);
  return s;
};

/** A row for the table, checked; null when it says the same as luffy-slots.js. Throws BadRequest. */
function cleanRow(db, key, row) {
  const seed = SEED.get(key);
  if (!seed && !OWN_KEY.test(key)) throw new BadRequest(`No such Luffy pocket: ${key}`);
  const card = row.card == null ? null : Number(row.card);
  if (!Array.isArray(row.alts ?? [])) throw new BadRequest('alts must be a list of product ids');
  const alts = [...new Set((row.alts ?? []).map(Number))].filter(id => id !== card);
  if (alts.length > ALTS_MAX) throw new BadRequest(`A pocket holds at most ${ALTS_MAX} other versions`);
  const known = cardsById(db, [card, ...alts]);
  // A card already in the pocket may stay when the catalog lost it; it just does not show.
  const now = luffyRows(db).get(key);
  const had = new Set([seed, now].flatMap(s => (s ? [s.card, ...s.alts] : [])));
  for (const id of [card, ...alts]) {
    if (id === null || known.get(id)?.is_card || (had.has(id) && !known.has(id))) continue;
    throw new BadRequest(known.has(id) ? 'Only cards go in the binder, not sealed products' : 'There is no such card in the catalog');
  }
  if (card === null && alts.length) throw new BadRequest('A pocket with other versions needs a card');
  const note = row.note == null ? null : text(row.note, NOTE_MAX, 'sentence');
  const out = { removed: !!row.removed, card, alts, note: seed && note === seed.note ? null : note, label: null, date: null };
  if (!seed) {
    out.label = text(row.label, LABEL_MAX, 'name');
    if (!out.label) throw new BadRequest('A pocket needs a name: the product, set or event');
    out.date = String(row.date ?? '');
    if (out.date && !DATE.test(out.date)) throw new BadRequest('The date must be YYYY-MM-DD');
    out.note ??= '';
    // An own pocket that is removed is gone; the card page adds it again.
    return out.removed ? null : out;
  }
  const asSeed = !out.removed && card === seed.card && out.note === null && JSON.stringify(alts) === JSON.stringify(seed.alts);
  return asSeed ? null : out;
}

/** Store a pocket's row as it is given (null: none). Used here and for changes from the phone (changelist.js). */
export function storeLuffyRow(db, key, row) {
  const clean = row && cleanRow(db, key, row);
  if (!clean) {
    db.prepare('DELETE FROM luffy_slots WHERE slot = ?').run(key);
    return;
  }
  db.prepare(`
    INSERT INTO luffy_slots (slot, removed, card, alts, note, label, date, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (slot) DO UPDATE SET removed = excluded.removed, card = excluded.card, alts = excluded.alts, note = excluded.note,
      label = excluded.label, date = excluded.date, updated_at = excluded.updated_at`).run(
    key, clean.removed ? 1 : 0, clean.card, JSON.stringify(clean.alts), clean.note, clean.label, clean.date, nowIso());
}

/**
 * Change a pocket: any of { card (product id or null), alts, note, removed }, or `add_alt`, one more
 * version (the pocket's card, when it has none), and { label, date } for one
 * of the owner's own ("c:<product id>", made by this when new; "-2" and so on for another). What is left out stays as it is.
 * `reset` goes back to the pick of luffy-slots.js. Returns { before, after } : rows to give back to undo it.
 */
export function setLuffySlot(db, { key, reset = false, add_alt = null, ...patch } = {}) {
  const id = String(key ?? '');
  const row = luffyRows(db).get(id) ?? null;
  const seed = SEED.get(id);
  if (!seed && !OWN_KEY.test(id)) throw new NotFound(`No such Luffy pocket: ${id}`);
  const base = row ?? (seed ? { removed: false, card: seed.card, alts: seed.alts, note: null } : { removed: false, card: Number(OWN_KEY.exec(id)[1]), alts: [], note: '' });
  if (reset) storeLuffyRow(db, id, null);
  else {
    const given = Object.fromEntries(['card', 'alts', 'note', 'removed', 'label', 'date'].filter(f => patch[f] !== undefined).map(f => [f, patch[f]]));
    const next = { ...base, ...given };
    if (add_alt != null) {
      if (next.card == null) next.card = add_alt;
      else if (Number(add_alt) !== next.card) next.alts = [...next.alts, add_alt];
    }
    storeLuffyRow(db, id, next);
  }
  return { key: id, before: row, after: luffyRows(db).get(id) ?? null };
}

/** Undo a change: put back the row `setLuffySlot` gave as `before`. */
export function restoreLuffySlot(db, { key, row = null } = {}) {
  const id = String(key ?? '');
  if (!SEED.has(id) && !OWN_KEY.test(id)) throw new NotFound(`No such Luffy pocket: ${id}`);
  storeLuffyRow(db, id, row);
  return { key: id, after: luffyRows(db).get(id) ?? null };
}

/** One line for the changelist; `b` and `a` are rows or null, `nameOf(productId)` a card's name. */
export function describeLuffyChange(key, b, a, nameOf) {
  const seed = SEED.get(key);
  const label = a?.label ?? b?.label ?? seed?.label ?? key;
  const cardOf = row => (row ? row.card : seed?.card ?? null);
  if (!seed && !b) return `Luffys: added ${nameOf(a.card)} (${label})`;
  if (!seed && !a) return `Luffys: removed ${label}`;
  if (a?.removed && !b?.removed) return `Luffys: removed ${label}`;
  if (b?.removed && !a?.removed) return `Luffys: put back ${label}`;
  if (cardOf(a) !== cardOf(b)) return `Luffys: ${label} is now ${cardOf(a) == null ? 'a question mark' : nameOf(cardOf(a))}`;
  return `Luffys: changed ${label}`;
}
