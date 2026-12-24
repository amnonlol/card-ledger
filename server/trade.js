// Selling and buying: cards suggested for sale, the WTS (want to sell) list, and the WTB (want to
// buy) list. What counts as collected, and so kept, comes from collecting.js. Prices are TCGplayer
// market prices of the variant held (the last market price on record when there is none today),
// like everywhere else in the app; "your value" overrides are ignored here, since buyers and
// sellers go by the market price.
//
// Copies are counted across every portfolio.

import { BadRequest, NotFound } from './catalog.js';
import { ALT_LEADER_SETS, characterOf, EVERY_CARD, hasLuffy, isAltLeader, luffyKeepers, numberKey, WHO } from './collecting.js';
import { nowIso, transaction } from './dbutil.js';
import { UNLISTED_GROUP_ID } from './normalize.js';
import { playsetBases, playsetOf } from './playset.js';
import { round2 } from './valuation.js';

/** Cards cheaper than this are never suggested for sale. */
export const SELL_MIN = 10;
/** Alternate-art leaders are kept (1 copy) unless worth more than this (the owner, 2026-12-13). */
export const ALT_LEADER_SELL_ABOVE = 1000;

const usdWhole = n => `$${n.toLocaleString('en-US')}`;

export const MARKS = ['keep', 'unwanted'];

const CARD = `p.product_id, p.name, p.number, p.rarity, p.card_type, p.is_card, p.image_url, p.url,
  g.group_id, g.name AS set_name, g.abbreviation AS set_abbr, g.kind, g.group_id = ${UNLISTED_GROUP_ID} AS unlisted`;

function priceOf(row) {
  const price = row.market ?? row.last_market ?? null;
  return { price, price_as_of: row.market == null && row.last_market != null ? row.last_market_date : null };
}

function marks(db) {
  const out = { keep: new Set(), unwanted: new Set() };
  for (const r of db.prepare('SELECT product_id, mark FROM card_marks').all()) out[r.mark].add(r.product_id);
  return out;
}

/** Every Luffy leader/character in the catalog, with copies owned and price, by product (see collecting.js). */
function luffyIndex(db) {
  const cards = db
    .prepare(`
      SELECT ${CARD}, pp.sub_type, pp.market, pp.last_market, pp.last_market_date, COALESCE(o.owned, 0) AS owned
      FROM products p JOIN groups g USING (group_id)
      LEFT JOIN product_price pp USING (product_id)
      LEFT JOIN (SELECT product_id, SUM(quantity) AS owned FROM items GROUP BY product_id) o USING (product_id)
      WHERE p.is_card = 1 AND p.name LIKE '%Luffy%'`)
    .all()
    .map(({ market, last_market, last_market_date, ...c }) => ({ ...c, is_card: !!c.is_card, ...priceOf({ market, last_market, last_market_date }) }))
    .filter(c => characterOf(c) === 'luffy');
  const products = luffyKeepers(cards);
  const productOf = new Map();
  for (const p of products.values()) for (const c of p.cards) productOf.set(c.product_id, p);
  return { products, productOf };
}

/** Owned copies per product and variant, with what the rules keep and suggest selling. */
function holdings(db) {
  const rows = db
    .prepare(`
      SELECT ${CARD}, h.sub_type, h.owned, pr.market, pr.last_market, pr.last_market_date
      FROM (SELECT product_id, sub_type, SUM(quantity) AS owned FROM items GROUP BY product_id, sub_type) h
      JOIN products p USING (product_id) JOIN groups g USING (group_id)
      LEFT JOIN prices pr ON pr.product_id = h.product_id AND pr.sub_type = h.sub_type`)
    .all()
    .map(r => ({ ...r, is_card: !!r.is_card, ...priceOf(r) }));
  const { products: luffy, productOf } = luffyIndex(db);
  const { keep: keepMarks } = marks(db);

  // The Luffy kept for a product is the most valuable owned version of its chosen number.
  const keptLuffy = new Map();
  for (const r of rows) {
    const p = productOf.get(r.product_id);
    if (!p || numberKey(r) !== p.number) continue;
    const best = keptLuffy.get(p.key);
    if (!best || (r.price ?? -1) > (best.price ?? -1)) keptLuffy.set(p.key, r);
  }

  return rows.map(r => {
    const who = characterOf(r);
    let keep = 0;
    let reason = 'Not a card you collect';
    let collected = false;
    if (EVERY_CARD.has(who)) {
      collected = true;
      keep = 1;
      reason = r.owned > 1 ? `Extra copies: you keep 1 of each ${WHO[who]} card` : `You keep 1 of each ${WHO[who]} card`;
    } else if (who === 'luffy') {
      const p = productOf.get(r.product_id);
      const kept = p && keptLuffy.get(p.key);
      if (kept === r) {
        collected = true;
        keep = 1;
        reason = r.owned > 1 ? `Extra copies of the Luffy you keep for ${p.label}` : `The Luffy you keep for ${p.label}`;
      } else if (kept) {
        const keptName = `${kept.name}${kept.sub_type !== 'Normal' ? ` (${kept.sub_type})` : ''}`;
        reason =
          numberKey(r) === p.number
            ? `Another version of the Luffy you keep for ${p.label}: you keep ${keptName}`
            : `Not the Luffy for ${p.label}: you keep ${keptName}`;
      } else if (p) {
        const chosen = p.cards.find(c => c.product_id === p.target_id);
        reason = `Not the Luffy for ${p.label}: that is ${p.number.startsWith('#') ? chosen?.name : p.number}`;
      }
    }
    // One copy of every alternate-art leader is kept too, whoever is on it, unless it is worth more
    // than ALT_LEADER_SELL_ABOVE: those stay suggested even as the only copy.
    if (!collected && isAltLeader(r)) {
      if (r.price != null && r.price > ALT_LEADER_SELL_ABOVE) {
        reason = `Alternate-art leader worth over ${usdWhole(ALT_LEADER_SELL_ABOVE)}: suggested even as your only copy`;
      } else {
        collected = true;
        keep = 1;
        reason = r.owned > 1 ? 'Extra copies: you keep 1 of each alternate-art leader' : 'You keep 1 of each alternate-art leader';
      }
    }
    const kept = keepMarks.has(r.product_id);
    if (kept) {
      keep = r.owned;
      reason = 'You chose to keep this';
    }
    const sellable = r.owned - keep;
    return {
      ...r,
      who,
      collected,
      kept,
      keep,
      sellable,
      reason,
      suggested: r.is_card && !kept && sellable > 0 && r.price != null && r.price >= SELL_MIN,
    };
  });
}

function wtsMap(db) {
  return new Map(db.prepare('SELECT product_id, sub_type, quantity FROM wts_items').all().map(r => [`${r.product_id}|${r.sub_type}`, r.quantity]));
}

const priceDate = db => db.prepare('SELECT MAX(price_date) AS d FROM prices').get().d;

/**
 * Everything owned, one row per product and variant, most valuable first. `suggested` marks the
 * cards suggested for sale (at least SELL_MIN, copies beyond what the rules keep, not marked keep);
 * `sellable` is how many of the copies that is. `wts` is how many are on the WTS list.
 */
export function sellSuggestions(db) {
  const wts = wtsMap(db);
  // The page leaves cards already on the WTS or WTB list out of its suggestions (on_wts, on_wtb).
  const onWtb = wtbIds(db);
  const items = holdings(db)
    .map(({ market, last_market, last_market_date, kind, ...r }) => {
      const listed = Math.min(wts.get(`${r.product_id}|${r.sub_type}`) ?? 0, r.owned);
      return { ...r, wts: listed, on_wts: listed > 0, on_wtb: onWtb.has(r.product_id) };
    })
    .sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || a.name.localeCompare(b.name));
  return { min_price: SELL_MIN, price_date: priceDate(db), items };
}

// ---------- WTS list ----------

function ownedCopies(db, productId, subType) {
  return db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM items WHERE product_id = ? AND sub_type = ?').get(productId, subType).n;
}

/**
 * The WTS list with today's prices. Triggers on `items` (db.js) keep each entry at most the copies
 * owned; the cap here is only a second guard.
 */
export function wtsList(db) {
  const rows = db
    .prepare(`
      SELECT ${CARD}, w.sub_type, w.quantity, w.added_at, COALESCE(h.owned, 0) AS owned,
        pr.market, pr.last_market, pr.last_market_date
      FROM wts_items w JOIN products p USING (product_id) JOIN groups g USING (group_id)
      LEFT JOIN (SELECT product_id, sub_type, SUM(quantity) AS owned FROM items GROUP BY product_id, sub_type) h
        ON h.product_id = w.product_id AND h.sub_type = w.sub_type
      LEFT JOIN prices pr ON pr.product_id = w.product_id AND pr.sub_type = w.sub_type
      ORDER BY w.added_at, p.name`)
    .all();
  const items = [];
  for (const { market, last_market, last_market_date, kind, ...r } of rows) {
    const quantity = Math.min(r.quantity, r.owned);
    if (quantity <= 0) continue;
    const { price, price_as_of } = priceOf({ market, last_market, last_market_date });
    items.push({ ...r, is_card: !!r.is_card, quantity, price, price_as_of, total: price == null ? null : round2(price * quantity) });
  }
  return {
    items,
    copies: items.reduce((s, it) => s + it.quantity, 0),
    total: round2(items.reduce((s, it) => s + (it.total ?? 0), 0)),
    unpriced: items.filter(it => it.price == null).length,
    price_date: priceDate(db),
  };
}

/**
 * Put `quantity` copies of a product variant on the WTS list (0 takes it off). The count is capped
 * at the copies owned; the result says what was stored.
 */
export function setWts(db, { product_id, sub_type, quantity } = {}) {
  const productId = Number(product_id);
  if (!Number.isInteger(productId) || !db.prepare('SELECT 1 FROM products WHERE product_id = ?').get(productId)) {
    throw new BadRequest(`Unknown product ${product_id}`);
  }
  const subType = String(sub_type ?? '').trim();
  if (!subType || subType.length > 40) throw new BadRequest('sub_type is required');
  const wanted = Number(quantity);
  if (!Number.isInteger(wanted) || wanted < 0 || wanted > 100000) throw new BadRequest('quantity must be a whole number from 0');
  const owned = ownedCopies(db, productId, subType);
  if (wanted > 0 && owned === 0) throw new BadRequest('You own no copies of that card');
  const stored = Math.min(wanted, owned);
  if (stored === 0) {
    db.prepare('DELETE FROM wts_items WHERE product_id = ? AND sub_type = ?').run(productId, subType);
  } else {
    db.prepare(`
      INSERT INTO wts_items (product_id, sub_type, quantity, added_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (product_id, sub_type) DO UPDATE SET quantity = excluded.quantity`).run(productId, subType, stored, nowIso());
  }
  const list = wtsList(db);
  return { product_id: productId, sub_type: subType, quantity: stored, owned, capped: stored < wanted, count: list.items.length, copies: list.copies, total: list.total };
}

export function clearWts(db) {
  const n = db.prepare('DELETE FROM wts_items').run().changes;
  return { removed: Number(n) };
}

// ---------- Suggested to buy ----------

/**
 * Collected cards that are not owned: every Uta, Boa Hancock, Koby, Vivi and DON!! card, and for each
 * product its Luffy when no version of it is owned (the version to look for, see collecting.js). Cards marked
 * "not wanted" come back separately in `hidden`. Prices are each product's displayed price.
 * (This was the WTB list until 2026-12-15; the WTB list is now the owner's own, see wtbList.)
 */
export function buySuggestions(db) {
  const { unwanted } = marks(db);
  const owned = new Set(db.prepare('SELECT DISTINCT product_id FROM items').all().map(r => r.product_id));
  const all = db
    .prepare(`
      SELECT ${CARD}, pp.sub_type, pp.market, pp.last_market, pp.last_market_date
      FROM products p JOIN groups g USING (group_id) LEFT JOIN product_price pp USING (product_id)
      WHERE p.is_card = 1`)
    .all()
    .map(({ market, last_market, last_market_date, kind, ...r }) => ({ ...r, is_card: true, ...priceOf({ market, last_market, last_market_date }) }));
  const wanted = [];
  for (const c of all) {
    const who = characterOf(c);
    if (EVERY_CARD.has(who) && !owned.has(c.product_id)) {
      wanted.push({ ...c, who, reason: `Every ${WHO[who]} card` });
    }
  }
  const { products } = luffyIndex(db);
  for (const p of products.values()) {
    const has = hasLuffy(p);
    if (has === 'yes') continue;
    const { owned: _owned, kind: _kind, ...c } = p.cards.find(x => x.product_id === p.target_id);
    wanted.push({
      ...c,
      who: 'luffy',
      reason: `The Luffy for ${p.label}${has === 'base' ? ' (you have only the base print)' : ''}`,
      luffy_product: p.label,
    });
  }
  wanted.sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || a.name.localeCompare(b.name));
  // Cards already on the WTB list (its automatic parts too) or the WTS list are left out: counted only.
  const onWtb = wtbIds(db);
  const onWts = new Set(db.prepare('SELECT DISTINCT product_id FROM wts_items').all().map(r => r.product_id));
  const shown = wanted.filter(w => !onWtb.has(w.product_id) && !onWts.has(w.product_id));
  return {
    price_date: priceDate(db),
    items: shown.filter(w => !unwanted.has(w.product_id)),
    hidden: shown.filter(w => unwanted.has(w.product_id)),
    on_wtb: wanted.filter(w => onWtb.has(w.product_id)).length,
    on_wts: wanted.filter(w => onWts.has(w.product_id) && !onWtb.has(w.product_id)).length,
  };
}

// ---------- WTB list ----------
//
// The owner's own list (2026-12-15). A card is on it when
// - it is the base version of a card number you are short of a playset of (playset.js): the
//   "Missing playset" part, on by itself. Turning it off stores 'off'; reaching the playset takes
//   it off by itself; turning it on again after that stores 'on' (for a 5th copy, say), which puts
//   it in the main part;
// - or it is an alternate-art leader from a booster or starter deck, and you own no copy of it: the
//   "Missing alt leaders" part, on by itself the same way (and off when you get one);
// - or it is marked 'on' (the WTB button on any card, or a Collectr favorite).

export const WTB_SOURCES = ['manual', 'collectr'];

function wtbMarks(db) {
  return new Map(db.prepare('SELECT product_id, state, source, created_at FROM wtb_marks').all().map(r => [r.product_id, r]));
}

function writeWtbMark(db, productId, state, source = 'manual') {
  if (state == null) {
    db.prepare('DELETE FROM wtb_marks WHERE product_id = ?').run(productId);
    return;
  }
  db.prepare(`
    INSERT INTO wtb_marks (product_id, state, source, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (product_id) DO UPDATE SET state = excluded.state, source = excluded.source, created_at = excluded.created_at
    WHERE wtb_marks.state <> excluded.state`).run(productId, state, source, nowIso());
}

/**
 * Every alternate-art leader of a booster or starter deck (ALT_LEADER_SETS) with no copy owned, or
 * just `productId` when it is one.
 */
function missingLeaders(db, { productId = null } = {}) {
  return db
    .prepare(`
      SELECT ${CARD}, g.published_on, pp.sub_type, pp.market, pp.last_market, pp.last_market_date
      FROM products p JOIN groups g USING (group_id) LEFT JOIN product_price pp USING (product_id)
      WHERE p.is_card = 1 AND p.card_type = 'Leader' AND (:id IS NULL OR p.product_id = :id)
        AND p.product_id NOT IN (SELECT product_id FROM items)`)
    .all({ id: productId })
    .filter(c => ALT_LEADER_SETS.has(c.kind) && isAltLeader(c));
}

/** Which part of the list a card is on by itself: 'playset', 'leaders' or null. */
function automaticPart(db, productId) {
  if (playsetOf(db, productId)?.wanted) return 'playset';
  return missingLeaders(db, { productId }).length ? 'leaders' : null;
}

/**
 * Which cards are on the WTB list: { on: [product ids of the main part], playset: [product ids short
 * of a playset], leaders: [product ids of missing alternate-art leaders] }.
 */
export function wtbState(db) {
  const marks = wtbMarks(db);
  const isOn = id => marks.get(id)?.state !== 'off';
  const playset = [...playsetBases(db).values()].filter(e => e.wanted && isOn(e.base.product_id)).map(e => e.base.product_id);
  const automatic = new Set(playset);
  const leaders = missingLeaders(db).map(c => c.product_id).filter(id => isOn(id) && !automatic.has(id));
  for (const id of leaders) automatic.add(id);
  const on = [...marks.values()].filter(m => m.state === 'on' && !automatic.has(m.product_id)).map(m => m.product_id);
  return { on, playset, leaders };
}

/** Product ids on any part of the WTB list. */
function wtbIds(db) {
  const { on, playset, leaders } = wtbState(db);
  return new Set([...on, ...playset, ...leaders]);
}

/**
 * Put a card on the WTB list or take it off. Returns { product_id, on, list }: list is 'playset'
 * (Missing playset), 'leaders' (Missing alt leaders), 'wtb' (the main part) or null.
 */
export function setWtb(db, { product_id, on = true, source = 'manual' } = {}) {
  const productId = Number(product_id);
  const product = Number.isInteger(productId) && db.prepare('SELECT is_card FROM products WHERE product_id = ?').get(productId);
  if (!product) throw new NotFound(`Unknown product ${product_id}`);
  if (!product.is_card) throw new BadRequest('Only cards go on the WTB list');
  if (!WTB_SOURCES.includes(source)) throw new BadRequest(`source must be one of ${WTB_SOURCES.join(', ')}`);
  const auto = automaticPart(db, productId);
  // A card that is on the list by itself needs no mark unless it is turned off.
  const next = on ? (auto ? null : 'on') : auto ? 'off' : null;
  writeWtbMark(db, productId, next, source);
  return { product_id: productId, on: !!on, list: on ? (auto ?? 'wtb') : null };
}

/**
 * Put many cards on the WTB list at once (Collectr favorites). Base cards short of a playset and
 * missing alternate-art leaders are on it already and get no mark, so they leave it by themselves.
 */
export function importWtb(db, { product_ids, source = 'collectr' } = {}) {
  if (!Array.isArray(product_ids)) throw new BadRequest('product_ids must be a list');
  const out = { added: 0, already: 0, playset: 0, leaders: 0, not_cards: 0, unknown: [] };
  transaction(db, () => {
    for (const raw of new Set(product_ids.map(Number))) {
      const product = db.prepare('SELECT is_card FROM products WHERE product_id = ?').get(raw);
      const auto = product?.is_card ? automaticPart(db, raw) : null;
      if (!product) out.unknown.push(raw);
      else if (!product.is_card) out.not_cards++;
      else if (auto) {
        out[auto]++;
        if (db.prepare("SELECT 1 FROM wtb_marks WHERE product_id = ? AND state = 'off'").get(raw)) writeWtbMark(db, raw, null);
      } else if (db.prepare("SELECT 1 FROM wtb_marks WHERE product_id = ? AND state = 'on'").get(raw)) out.already++;
      else {
        writeWtbMark(db, raw, 'on', source);
        out.added++;
      }
    }
  });
  return out;
}

function playsetCard(e, extra = {}) {
  const { market, last_market, last_market_date, kind, published_on, owned, ...card } = e.base;
  return {
    ...card,
    is_card: true,
    ...priceOf({ market, last_market, last_market_date }),
    owned,
    need: e.need,
    have: e.have,
    short: e.short,
    quantity: e.short,
    other_owned: e.other_owned,
    rule: e.rule,
    section: e.section.key,
    ...extra,
  };
}

/** A missing alternate-art leader as the WTB page shows it. */
function leaderCard({ market, last_market, last_market_date, kind, published_on, ...card }, reason) {
  return { ...card, is_card: true, ...priceOf({ market, last_market, last_market_date }), owned: 0, quantity: 1, section: String(card.group_id), reason };
}

const bySetRelease = (a, b) =>
  (a.key === 'promos') - (b.key === 'promos') || String(b.published_on ?? '').localeCompare(String(a.published_on ?? '')) || a.name.localeCompare(b.name);

/**
 * The WTB list. `playset`: the base cards you are short of a playset of, by set (newest set first,
 * promos last), each with `short` copies to buy; `leaders`: the alternate-art leaders you have none
 * of, by set too; `items`: the main part, cards marked 'on', most valuable first; `off`: cards of the
 * two automatic parts turned off. Prices are each product's displayed price.
 */
export function wtbList(db) {
  const marks = wtbMarks(db);
  const bases = playsetBases(db);
  const sets = new Map();
  const off = [];
  const baseOf = new Map();
  for (const e of bases.values()) {
    baseOf.set(e.base.product_id, e);
    if (!e.wanted) continue;
    if (marks.get(e.base.product_id)?.state === 'off') {
      off.push(playsetCard(e, { reason: `Short of a playset (${e.have}/${e.need}); you turned it off` }));
      continue;
    }
    const s = sets.get(e.section.key) ?? sets.set(e.section.key, { ...e.section, cards: [] }).get(e.section.key);
    s.cards.push(playsetCard(e, { reason: `${e.have}/${e.need}: ${e.short} to go${e.other_owned ? ` (other versions: ${e.other_owned}, they don't count)` : ''}` }));
  }
  const byNumber = (a, b) => String(a.number).localeCompare(String(b.number), 'en', { numeric: true });
  const playset = [...sets.values()].sort(bySetRelease).map(s => {
    s.cards.sort(byNumber);
    return { ...s, count: s.cards.length, copies: s.cards.reduce((n, c) => n + c.short, 0), cost: round2(s.cards.reduce((n, c) => n + c.short * (c.price ?? 0), 0)) };
  });

  const leaderSets = new Map();
  const leaderIds = new Set();
  for (const c of missingLeaders(db)) {
    if (baseOf.get(c.product_id)?.wanted) continue;
    leaderIds.add(c.product_id);
    const mark = marks.get(c.product_id);
    if (mark?.state === 'off') {
      off.push(leaderCard(c, "Alternate-art leader you don't own; you turned it off"));
      continue;
    }
    const key = String(c.group_id);
    const s = leaderSets.get(key) ?? leaderSets.set(key, { key, name: c.set_name, abbr: c.set_abbr, published_on: c.published_on, cards: [] }).get(key);
    s.cards.push(leaderCard(c, `Alternate-art leader you don't own${mark?.source === 'collectr' ? '; Collectr favorite' : ''}`));
  }
  const leaders = [...leaderSets.values()].sort(bySetRelease).map(s => {
    s.cards.sort(byNumber);
    return { ...s, count: s.cards.length, cost: round2(s.cards.reduce((n, c) => n + (c.price ?? 0), 0)) };
  });

  const onIds = [...marks.values()]
    .filter(m => m.state === 'on' && !baseOf.get(m.product_id)?.wanted && !leaderIds.has(m.product_id))
    .map(m => m.product_id);
  const rows = onIds.length
    ? db
        .prepare(`
          SELECT ${CARD}, pp.sub_type, pp.market, pp.last_market, pp.last_market_date, COALESCE(o.owned, 0) AS owned
          FROM products p JOIN groups g USING (group_id) LEFT JOIN product_price pp USING (product_id)
          LEFT JOIN (SELECT product_id, SUM(quantity) AS owned FROM items GROUP BY product_id) o USING (product_id)
          WHERE p.product_id IN (${onIds.map(() => '?').join(', ')})`)
        .all(...onIds)
    : [];
  const items = rows
    .map(({ market, last_market, last_market_date, kind, ...r }) => {
      const mark = marks.get(r.product_id);
      const e = baseOf.get(r.product_id);
      const reasons = [mark.source === 'collectr' ? 'Collectr favorite' : `Added ${mark.created_at.slice(0, 10)}`];
      if (e) reasons.push(`you have ${e.have} (a playset is ${e.need}): this is for more`);
      return { ...r, is_card: !!r.is_card, ...priceOf({ market, last_market, last_market_date }), source: mark.source, added_at: mark.created_at, reason: reasons.join('; ') };
    })
    .sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || a.name.localeCompare(b.name));

  const cards = playset.reduce((n, s) => n + s.count, 0);
  return {
    price_date: priceDate(db),
    playset,
    playset_totals: { cards, copies: playset.reduce((n, s) => n + s.copies, 0), cost: round2(playset.reduce((n, s) => n + s.cost, 0)) },
    leaders,
    items,
    off: off.sort(byNumber),
  };
}

// ---------- Luffy per product ----------

/** Each product with Luffy cards: its Luffy, why, and whether you own it (and in which version). */
export function luffyTable(db) {
  const { products } = luffyIndex(db);
  const { unwanted } = marks(db);
  return [...products.values()]
    .map(p => {
      const versions = p.cards.filter(c => numberKey(c) === p.number);
      const ownedVersions = versions.filter(c => c.owned > 0).sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
      const target = p.cards.find(c => c.product_id === p.target_id);
      return {
        key: p.key,
        product: p.label,
        kind: p.kind,
        number: p.number.startsWith('#') ? null : p.number,
        why: p.why,
        luffy_cards: p.cards.length,
        owned: ownedVersions.map(c => ({ product_id: c.product_id, name: c.name, owned: c.owned, price: c.price })),
        has: hasLuffy(p),
        target: target && { product_id: target.product_id, name: target.name, price: target.price, image_url: target.image_url, hidden: unwanted.has(target.product_id) },
        first_id: Math.min(...p.cards.map(c => c.product_id)),
      };
    })
    .sort((a, b) => b.first_id - a.first_id);
}

// ---------- marks ----------

/** Set or clear a mark on a product: "keep" (never suggest selling) or "unwanted" (not on the WTB list). */
export function setMark(db, { product_id, mark, on = true } = {}) {
  const productId = Number(product_id);
  if (!MARKS.includes(mark)) throw new BadRequest(`mark must be one of ${MARKS.join(', ')}`);
  if (!Number.isInteger(productId) || !db.prepare('SELECT 1 FROM products WHERE product_id = ?').get(productId)) {
    throw new NotFound(`Unknown product ${product_id}`);
  }
  if (on) {
    db.prepare('INSERT INTO card_marks (product_id, mark, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(productId, mark, nowIso());
  } else {
    db.prepare('DELETE FROM card_marks WHERE product_id = ? AND mark = ?').run(productId, mark);
  }
  return { product_id: productId, mark, on: !!on };
}
