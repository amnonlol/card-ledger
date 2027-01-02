// What comes in a sealed product, as card lines to add to a collection.
//
// TCGplayer does not publish decklists or box contents, so contents are worked out from the catalog:
// - booster box: 4 of each common of the set (the base print, not box toppers or alternate arts);
// - starter deck (also ultra decks, EX decks and deck sets): every card TCGplayer lists in the
//   deck's set, 1 of each leader and 4 of everything else, leaving out parallels, full arts and
//   other alternate versions, and DON!! cards;
// - collections (premium card collections, anniversary sets, binders, tins, illustration boxes...):
//   1 of each card TCGplayer names after the product, e.g. "Ain (Premium Card Collection -Best
//   Selection Vol. 3-)";
// - bundles: "Starter Decks 1-4 [Set of 4]" is the four decks; other "[Set of N]" bundles use the
//   cards named after the bundle's series;
// - displays and cases: a number of the product inside (6 decks in a starter deck display, 12
//   boxes in a booster box case, 6 illustration boxes in a case; otherwise the owner says how many);
// - packs (booster, tournament, event, winner packs...) are random: nothing fixed to add.

import { BadRequest, NotFound } from './catalog.js';
import { CONTAINER, isAlternateVersion, nameTags, PERSON, productKey } from './names.js';
import { UNLISTED_GROUP_ID } from './normalize.js';

export { isAlternateVersion, nameTags, productKey };

const BOOSTER_KINDS = new Set(['booster', 'extra', 'premium']);
const BOXES_PER_CASE = 12;
const DECKS_PER_DISPLAY = 6;
const ILLUSTRATION_BOXES_PER_CASE = 6;

const isDon = p => p.card_type === 'DON!!' || p.rarity === 'DON!!';
const byNumber = (a, b) => String(a.number ?? '~').localeCompare(String(b.number ?? '~')) || a.name.localeCompare(b.name);

function loadProduct(db, productId) {
  const p = db
    .prepare(`
      SELECT p.product_id, p.group_id, p.name, p.is_card, g.abbreviation AS set_abbr, g.name AS set_name, g.kind AS set_kind
      FROM products p JOIN groups g USING (group_id) WHERE p.product_id = ?`)
    .get(productId);
  if (!p) throw new NotFound(`Product ${productId} not found`);
  return { ...p, is_card: !!p.is_card };
}

function sealedByName(db, groupId, name) {
  return db
    .prepare('SELECT product_id FROM products WHERE group_id = ? AND is_card = 0 AND lower(name) = lower(?) ORDER BY product_id LIMIT 1')
    .get(groupId, name)?.product_id;
}

/** Cards whose name carries a tag equal to `key`; `filter` narrows them further. */
function taggedCards(db, key, filter = () => true) {
  const cards = db
    .prepare(`SELECT product_id, name, number, rarity, card_type FROM products WHERE is_card = 1 AND name LIKE '%(%' AND group_id <> ${UNLISTED_GROUP_ID}`)
    .all();
  return cards.filter(c => nameTags(c.name).some(t => productKey(t) === key) && filter(c));
}

/** Card lines with the variant to add (Normal when TCGplayer prices it) and that variant's price. */
function toLines(db, entries) {
  const info = db.prepare(`
    SELECT p.product_id, p.name, p.number, p.rarity, p.card_type, p.image_url,
      (SELECT sub_type FROM prices WHERE product_id = p.product_id AND sub_type = 'Normal') AS normal,
      pp.sub_type AS shown
    FROM products p LEFT JOIN product_price pp USING (product_id) WHERE p.product_id = ?`);
  const price = db.prepare('SELECT COALESCE(market, last_market) AS price FROM prices WHERE product_id = ? AND sub_type = ?');
  const merged = new Map();
  for (const { product_id, quantity } of entries) merged.set(product_id, (merged.get(product_id) || 0) + quantity);
  return [...merged]
    .map(([id, quantity]) => {
      const { normal, shown, ...card } = info.get(id);
      const sub_type = normal || shown || 'Normal';
      return { ...card, sub_type, quantity, price: price.get(id, sub_type)?.price ?? null };
    })
    .sort(byNumber);
}

// ---------- the kinds of product ----------

function boosterBox(db, product) {
  // "OP14-EB04" boxes hold OP14 and EB04 cards; reprints listed in a set keep their old number.
  const codes = new Set(String(product.set_abbr || '').toUpperCase().split(/[-\s]+/).filter(Boolean));
  const commons = db
    .prepare("SELECT product_id, name, number, rarity, card_type FROM products WHERE group_id = ? AND is_card = 1 AND rarity = 'C'")
    .all(product.group_id)
    .filter(c => c.number && codes.has(c.number.split('-')[0].toUpperCase()) && !isAlternateVersion(c.name) && !isDon(c));
  return {
    kind: 'booster-box',
    rule: `4 of each common in ${product.set_abbr || product.set_name}. The rest of a box is random: add your pulls one at a time.`,
    lines: toLines(db, commons.map(c => ({ product_id: c.product_id, quantity: 4 }))),
    empty: `TCGplayer lists no ordinary commons for ${product.set_abbr || product.set_name}.`,
  };
}

function deckCards(db, deck) {
  const key = productKey(deck.name);
  const inSet = db.prepare('SELECT product_id, name, number, rarity, card_type FROM products WHERE group_id = ? AND is_card = 1').all(deck.group_id);
  // Reprints that come in the deck but are listed elsewhere: "Nami - OP01-016 (Ultra Deck: The Three Captains)".
  const named = taggedCards(db, key, c => !inSet.some(s => s.product_id === c.product_id));
  return [...inSet, ...named]
    .filter(c => !isDon(c) && !isAlternateVersion(c.name))
    .map(c => ({ product_id: c.product_id, quantity: c.card_type === 'Leader' ? 1 : 4 }));
}

function deck(db, product) {
  return {
    kind: 'deck',
    rule: '1 of each leader and 4 of every other card TCGplayer lists for this deck. Parallels, full arts and DON!! cards are left out. TCGplayer has no decklists, so check the counts against your deck.',
    lines: toLines(db, deckCards(db, product)),
    empty: 'TCGplayer lists no cards for this deck yet.',
  };
}

function starterBundle(db, product, from, to) {
  const pre = /^Super Pre-Release /i.test(product.name);
  const decks = db
    .prepare("SELECT p.product_id, p.group_id, p.name FROM products p JOIN groups g USING (group_id) WHERE g.kind = 'starter' AND p.is_card = 0")
    .all()
    .filter(d => {
      const m = /^(Super Pre-Release )?Starter Deck (\d+):/i.exec(d.name);
      return m && !!m[1] === pre && +m[2] >= from && +m[2] <= to && !/\b(Display|Case|Bonus Pack)\b/i.test(d.name);
    });
  return {
    kind: 'bundle',
    rule: `The ${decks.length} decks in this bundle: 1 of each leader and 4 of every other card, as for each deck on its own. Check the counts against your decks.`,
    parts: decks.map(d => d.name),
    lines: toLines(db, decks.flatMap(d => deckCards(db, d))),
    empty: 'TCGplayer lists no cards for these decks yet.',
  };
}

function collection(db, product, { bundle = false } = {}) {
  const base = bundle ? product.name.replace(/\s*\[Set of \d+\]\s*/i, ' ').trim() : product.name;
  const key = productKey(base);
  let cards = taggedCards(db, key);
  if (!cards.length && bundle) {
    // "Tin Pack Set Vol. 1 [Set of 2]" holds the "-Gol.D.Roger-" and "-Monkey.D.Luffy-" tins.
    cards = db
      .prepare(`SELECT product_id, name, number, rarity, card_type FROM products WHERE is_card = 1 AND name LIKE '%(%' AND group_id <> ${UNLISTED_GROUP_ID}`)
      .all()
      .filter(c => nameTags(c.name).some(t => productKey(t).startsWith(key) && productKey(t).length > key.length));
  }
  const range = bundle && /^(.*\bVol\.?)\s*(\d+)\s*-\s*(\d+)$/i.exec(base);
  if (!cards.length && range) {
    // "Special DON!! Set Vol. 1-3 [Set of 3]" is the Vol. 1, 2 and 3 products of the same series.
    const series = productKey(range[1]);
    const parts = db
      .prepare('SELECT product_id, group_id, name FROM products WHERE group_id = ? AND is_card = 0 AND product_id <> ?')
      .all(product.group_id, product.product_id)
      .filter(p => {
        const m = /^(.*\bVol\.?)\s*(\d+)\b/i.exec(p.name);
        return m && productKey(m[1]) === series && +m[2] >= +range[2] && +m[2] <= +range[3] && !/\b(Display|Case)\b|\[Set of/i.test(p.name);
      });
    const lines = parts.flatMap(p => collection(db, p).lines.map(l => ({ product_id: l.product_id, quantity: l.quantity })));
    if (lines.length) {
      return {
        kind: 'bundle',
        rule: 'One of each card TCGplayer names after the products in this bundle.',
        parts: parts.map(p => p.name),
        lines: toLines(db, lines),
        empty: null,
      };
    }
  }
  const who = PERSON.exec(base);
  if (!cards.length && who) {
    // "Tin Pack Set Vol. 2 -Sabo-": its card is "Sabo (Tin Pack Set Vol. 2)", one of three sharing the tag.
    const person = who[1].toLowerCase().replace(/[^a-z0-9]+/g, '');
    const generalKey = productKey(base.replace(who[0], ''));
    cards = taggedCards(db, generalKey, c => c.name.toLowerCase().replace(/[^a-z0-9]+/g, '').includes(person));
  }
  return {
    kind: bundle ? 'bundle' : 'collection',
    rule: 'One of each card TCGplayer names after this product. Random packs that come with it are not included.',
    lines: toLines(db, cards.map(c => ({ product_id: c.product_id, quantity: 1 }))),
    empty: 'TCGplayer does not list the cards in this product separately, so there is nothing fixed to add.',
  };
}

const RANDOM = /\b(packs?|booster|art bundle)\b/i;
const RANDOM_EXCEPT = /\btin pack set\b/i;

/** What one copy of a non-container sealed product holds. */
function singleContents(db, product) {
  const name = product.name;
  if (BOOSTER_KINDS.has(product.set_kind) && /\bbox\b/i.test(name) && !/illustration|promotion|topper/i.test(name)) {
    return boosterBox(db, product);
  }
  const starters = /^(?:Super Pre-Release )?Starter Decks (\d+)-(\d+) \[Set of \d+\]/i.exec(name);
  if (starters) return starterBundle(db, product, +starters[1], +starters[2]);
  if (product.set_kind === 'starter' && /\bdeck\b/i.test(name) && !/\b(bonus pack|\[set of)/i.test(name)) return deck(db, product);
  if (RANDOM.test(name) && !RANDOM_EXCEPT.test(name)) {
    return {
      kind: 'random',
      rule: null,
      lines: [],
      empty: 'The cards in this product are random, so there is nothing fixed to add. Add what you pulled one card at a time.',
    };
  }
  return collection(db, product, { bundle: /\[Set of \d+\]/i.test(name) });
}

/** "X Display" -> X, with how many of X it holds (null when unknown). */
function containerOf(db, product) {
  const m = CONTAINER.exec(product.name);
  if (!m) return null;
  const innerName = `${m[1]}${m[3] || ''}`;
  const innerId = sealedByName(db, product.group_id, innerName);
  if (!innerId) return null;
  const inner = loadProduct(db, innerId);
  const container = m[2].toLowerCase();
  const of = (label, units) => ({ inner, container, label, units });
  if (BOOSTER_KINDS.has(inner.set_kind) && /\bbox\b/i.test(inner.name)) {
    return of('booster boxes', container === 'case' ? BOXES_PER_CASE : null);
  }
  if (/illustration box/i.test(inner.name)) return of('illustration boxes', container === 'case' ? ILLUSTRATION_BOXES_PER_CASE : null);
  if (inner.set_kind === 'starter' && /\bdeck\b/i.test(inner.name)) return of('decks', container === 'display' ? DECKS_PER_DISPLAY : null);
  return of(`copies of “${inner.name}”`, null);
}

/**
 * Card lines for one unit of a sealed product, the unit (the product itself, or the deck or box
 * inside a display or case) and the default number of units. `confirm` is false only for a
 * booster box, which is added without asking.
 */
export function productContents(db, productId) {
  const product = loadProduct(db, productId);
  if (product.is_card) throw new BadRequest(`${product.name} is a single card, not a sealed product`);
  const describe = p => ({ product_id: p.product_id, name: p.name, set_abbr: p.set_abbr, set_kind: p.set_kind });

  const box = containerOf(db, product);
  const unit = box ? box.inner : product;
  const found = singleContents(db, unit);
  const units = box ? box.units : 1;
  const note = box
    ? units
      ? `A ${box.container} holds ${units} ${box.label}; the cards below are for one.`
      : `How many ${box.label} are in it? Enter the number below; the cards listed are for one.`
    : null;
  return {
    product: describe(product),
    unit: describe(unit),
    unit_label: box ? box.label : `copies of “${product.name}”`,
    units,
    kind: found.kind,
    confirm: !(found.kind === 'booster-box' && !box),
    rule: found.rule,
    note,
    parts: found.parts ?? null,
    lines: found.lines,
    empty: found.lines.length ? null : found.empty,
  };
}
