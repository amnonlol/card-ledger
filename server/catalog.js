import { addDays } from './dates.js';
import { cardmarketSearchUrl } from './cardmarket.js';
import { isCardNumber } from './collecting.js';
import { latestFxRate } from './fx.js';
import { plainName } from './names.js';
import { GROUP_KINDS, UNLISTED_GROUP_ID } from './normalize.js';
import { basePrintIds, PLAYSET_CARD, playsetCosts } from './prints.js';
import { LINE_KINDS, productSets, productSetScope, productSetSummaries } from './productsets.js';

export class NotFound extends Error {}
export class BadRequest extends Error {}

// Sets that are not TCGplayer groups. Promos gathers every P-XXX card from whatever group it is in.
export const VIRTUAL_SETS = {
  promos: {
    group_id: 'promos',
    name: 'Promos (P-XXX)',
    abbreviation: 'P',
    kind: 'promo',
    scope: "p.number LIKE 'P-%'",
  },
};

// The categories sets are shown in: TCGplayer group kinds, with the product lines after the decks.
const SET_KINDS = [
  ...GROUP_KINDS.filter(k => ['booster', 'extra', 'premium', 'starter'].includes(k.kind)),
  ...LINE_KINDS.map(({ kind, label }) => ({ kind, label, line: true })),
  ...GROUP_KINDS.filter(k => !['booster', 'extra', 'premium', 'starter'].includes(k.kind)),
];

const isGroupId = set => /^\d+$/.test(String(set));

/** SQL condition on `p` for a set id: a TCGplayer group id, a virtual set key or a product line. */
function setScope(db, set, bind) {
  if (VIRTUAL_SETS[set]) return VIRTUAL_SETS[set].scope;
  if (!isGroupId(set)) {
    const line = productSets(db).byId.get(String(set));
    if (!line) throw new BadRequest(`Unknown set: ${set}`);
    return productSetScope(line);
  }
  const id = Number(set);
  if (!Number.isInteger(id) || id <= 0) throw new BadRequest(`Unknown set: ${set}`);
  bind.group_id = id;
  return 'p.group_id = :group_id';
}

// A playset is counted per card number: 1 copy of a leader, 4 of any other card, and every
// version (parallel, alternate art, SP, reprint in another set) of that number counts toward it.
// Which cards count at all is PLAYSET_CARD (prints.js).
const PLAYSET_NEED = "CASE WHEN p.card_type = 'Leader' THEN 1 ELSE 4 END";

/** Copies owned of every version of `p.number`. */
function ownedOfNumber(portfolioId) {
  const pf = portfolioId ? 'AND i.portfolio_id = :portfolio_id' : '';
  return `(SELECT SUM(i.quantity) FROM items i JOIN products q USING (product_id)
    WHERE q.number = p.number AND q.is_card = 1 AND q.group_id <> ${UNLISTED_GROUP_ID} ${pf})`;
}

/**
 * Playset progress for the cards matching `scope`, one row per `groupBy` value when given.
 * playset_cards: card numbers; playset_target: copies needed; playset_owned: copies held toward
 * that (capped per number); playset_complete: numbers with a full playset.
 */
function playsetStats(db, { scope, bind = {}, groupBy = null, portfolioId = null }) {
  const pf = portfolioId ? 'AND i.portfolio_id = :portfolio_id' : '';
  const rows = db
    .prepare(`
      WITH owned AS (
        SELECT q.number, SUM(i.quantity) AS qty FROM items i JOIN products q USING (product_id)
        WHERE q.is_card = 1 AND q.number <> '' AND q.group_id <> ${UNLISTED_GROUP_ID} ${pf} GROUP BY q.number),
      nums AS (
        SELECT ${groupBy ?? 'NULL'} AS set_key, p.number, MIN(${PLAYSET_NEED}) AS need
        FROM products p WHERE ${scope} AND ${PLAYSET_CARD} GROUP BY set_key, p.number)
      SELECT set_key, COUNT(*) AS playset_cards, SUM(need) AS playset_target,
        SUM(MIN(COALESCE(o.qty, 0), need)) AS playset_owned,
        SUM(COALESCE(o.qty, 0) >= need) AS playset_complete
      FROM nums LEFT JOIN owned o USING (number) GROUP BY set_key`)
    .all({ ...bind, ...(portfolioId ? { portfolio_id: portfolioId } : {}) });
  return new Map(rows.map(({ set_key, ...r }) => [set_key, r]));
}

const NO_PLAYSET = { playset_cards: 0, playset_target: 0, playset_owned: 0, playset_complete: 0 };

/** What the owned copies of cards matching `scope` are worth (sealed left out): Map set key -> USD. */
function ownedValues(db, { scope = '1 = 1', groupBy = 'NULL', portfolioId = null }) {
  const rows = db
    .prepare(`
      SELECT ${groupBy} AS set_key, ROUND(TOTAL(i.quantity * COALESCE(i.price_override, pr.market, pr.last_market)), 2) AS value
      FROM items i JOIN products p USING (product_id)
      LEFT JOIN prices pr ON pr.product_id = i.product_id AND pr.sub_type = i.sub_type
      WHERE ${scope} AND p.is_card = 1 ${portfolioId ? 'AND i.portfolio_id = :portfolio_id' : ''} GROUP BY set_key`)
    .all(portfolioId ? { portfolio_id: portfolioId } : {});
  return new Map(rows.map(r => [r.set_key, r.value]));
}

// Price shown and valued: TCGplayer market price, else the latest market price on record.
const PRICE_COLUMNS = `
  pp.sub_type AS sub_type,
  pp.market AS market,
  COALESCE(pp.market, pp.last_market) AS price,
  CASE WHEN pp.market IS NULL THEN pp.last_market_date END AS price_as_of,
  (SELECT h.market FROM price_history h
    WHERE h.product_id = pp.product_id AND h.sub_type = pp.sub_type AND h.market IS NOT NULL
      AND h.date <= date(pp.price_date, '-7 day')
    ORDER BY h.date DESC LIMIT 1) AS market_7d,
  cmp.trend AS cm_trend`;

const CM_JOIN = `
  LEFT JOIN cm_map cmm ON cmm.product_id = p.product_id
  LEFT JOIN cm_prices cmp ON cmp.id_product = cmm.id_product`;

function ownedColumn(portfolioId) {
  return portfolioId
    ? '(SELECT SUM(quantity) FROM items i WHERE i.product_id = p.product_id AND i.portfolio_id = :portfolio_id)'
    : '(SELECT SUM(quantity) FROM items i WHERE i.product_id = p.product_id)';
}

function withChange(row) {
  return {
    ...row,
    is_card: !!row.is_card,
    unlisted: !!row.unlisted,
    owned: row.owned ?? 0,
    change_7d: row.change_7d == null ? null : Math.round(row.change_7d * 100) / 100,
    change_7d_pct: row.change_7d_pct == null ? null : Math.round(row.change_7d_pct * 100) / 100,
  };
}

export function catalogStatus(db) {
  return db
    .prepare(`SELECT
        (SELECT COUNT(*) FROM groups WHERE group_id <> ${UNLISTED_GROUP_ID}) AS groups,
        (SELECT COUNT(*) FROM products WHERE is_card = 1 AND group_id <> ${UNLISTED_GROUP_ID}) AS cards,
        (SELECT COUNT(*) FROM products WHERE group_id = ${UNLISTED_GROUP_ID}) AS unlisted,
        (SELECT COUNT(*) FROM products WHERE is_card = 0) AS sealed,
        (SELECT MAX(price_date) FROM prices) AS price_date,
        (SELECT COUNT(DISTINCT date) FROM price_history) AS history_days,
        (SELECT MIN(date) FROM price_history) AS history_from,
        (SELECT MAX(price_date) FROM cm_prices) AS cm_price_date,
        (SELECT COUNT(*) FROM cm_map) AS cm_matched`)
    .get();
}

/** Per-set statistics, for a scope condition on `p`. */
function statsColumns(scope, portfolioId) {
  const pf = portfolioId ? 'AND i.portfolio_id = :portfolio_id' : '';
  return `
    (SELECT COUNT(*) FROM products p WHERE ${scope} AND p.is_card = 1) AS card_count,
    (SELECT COUNT(*) FROM products p WHERE ${scope} AND p.is_card = 0) AS sealed_count,
    (SELECT ROUND(SUM(COALESCE(pp.market, pp.last_market)), 2) FROM products p JOIN product_price pp USING (product_id)
      WHERE ${scope} AND p.is_card = 1) AS set_value,
    (SELECT COUNT(DISTINCT i.product_id) FROM items i JOIN products p USING (product_id)
      WHERE ${scope} AND p.is_card = 1 ${pf}) AS owned_unique`;
}

function coverImage(db, scope, bind) {
  return (
    db
      .prepare(`
        SELECT p.image_url FROM products p LEFT JOIN product_price pp USING (product_id)
        WHERE ${scope} AND p.is_card = 1 AND p.image_url IS NOT NULL
        ORDER BY COALESCE(pp.market, pp.last_market) IS NULL, COALESCE(pp.market, pp.last_market) DESC LIMIT 1`)
      .get(bind)?.image_url ?? null
  );
}

function virtualSet(db, key, portfolioId, costs = playsetCosts(db)) {
  const v = VIRTUAL_SETS[key];
  const bind = portfolioId ? { portfolio_id: portfolioId } : {};
  const stats = db.prepare(`SELECT ${statsColumns(v.scope, portfolioId)}`).get(bind);
  const playset = playsetStats(db, { scope: v.scope, portfolioId }).get(null) ?? NO_PLAYSET;
  const { scope, ...meta } = v;
  return {
    ...meta,
    virtual: true,
    published_on: null,
    ...stats,
    ...playset,
    playset_cost: costs.get(key) ?? null,
    owned_value: ownedValues(db, { scope: v.scope, portfolioId }).get(null) ?? 0,
    cover_image: coverImage(db, v.scope, {}),
  };
}

/**
 * Every set with its statistics. At market: set_value (one of each card), playset_cost (4 of each
 * ordinary card, 1 of each leader; null when the set has none) and owned_value (the copies owned).
 */
export function listSets(db, { portfolioId = null } = {}) {
  const rows = db
    .prepare(`
      SELECT s.*, (SELECT image_url FROM products WHERE product_id = s.cover_product_id) AS cover_image FROM (
      SELECT g.group_id, g.name, g.abbreviation, g.kind, g.published_on,
        ${statsColumns('p.group_id = g.group_id', portfolioId)},
        COALESCE(
          (SELECT p.product_id FROM products p WHERE p.group_id = g.group_id AND p.is_card = 0 AND p.image_url IS NOT NULL
            ORDER BY (p.name LIKE '%Booster Box%') DESC, (p.name LIKE '%Booster Pack%') DESC,
                     (p.name LIKE '%Deck%') DESC, p.product_id LIMIT 1),
          (SELECT p.product_id FROM products p WHERE p.group_id = g.group_id AND p.image_url IS NOT NULL
            ORDER BY (p.card_type = 'Leader') DESC, p.number, p.product_id LIMIT 1)
        ) AS cover_product_id
      FROM groups g
      ) AS s
      ORDER BY s.published_on DESC, s.group_id DESC`)
    .all(portfolioId ? { portfolio_id: portfolioId } : {});
  const playsets = playsetStats(db, { scope: '1 = 1', groupBy: 'p.group_id', portfolioId });
  const costs = playsetCosts(db);
  const owned = ownedValues(db, { groupBy: 'p.group_id', portfolioId });
  for (const row of rows) {
    Object.assign(row, playsets.get(row.group_id) ?? NO_PLAYSET, {
      playset_cost: costs.get(row.group_id) ?? null,
      owned_value: owned.get(row.group_id) ?? 0,
    });
  }
  const virtual = Object.keys(VIRTUAL_SETS)
    .map(key => virtualSet(db, key, portfolioId, costs))
    .filter(s => s.card_count > 0);
  const lines = productSetSummaries(db, productSets(db).list, { portfolioId });
  return { kinds: SET_KINDS, sets: [...virtual, ...rows, ...lines] };
}

export function getSet(db, setId, { portfolioId = null } = {}) {
  if (!VIRTUAL_SETS[setId] && !isGroupId(setId)) {
    const line = productSets(db).byId.get(String(setId));
    if (!line) throw new NotFound(`Set ${setId} not found`);
    return productSetSummaries(db, [line], { portfolioId })[0];
  }
  const set = VIRTUAL_SETS[setId]
    ? virtualSet(db, setId, portfolioId)
    : listSets(db, { portfolioId }).sets.find(s => s.group_id === setId);
  if (set?.virtual && !set.card_count) throw new NotFound(`Set ${setId} has no cards`);
  if (!set) throw new NotFound(`Set ${setId} not found`);
  return set;
}

// Sort keys -> ORDER BY terms. 'dir' terms follow the requested direction; nulls always sort last.
const SORTS = {
  number: [['x.is_card', 'DESC'], ['x.number IS NULL'], ['x.number', 'dir'], ['x.name', 'dir']],
  name: [['x.name', 'dir']],
  price: [['x.price IS NULL'], ['x.price', 'dir']],
  change: [['x.change_7d IS NULL'], ['x.change_7d', 'dir']],
  change_pct: [['x.change_7d_pct IS NULL'], ['x.change_7d_pct', 'dir']],
  release: [['x.published_on', 'dir'], ['x.number IS NULL'], ['x.number', 'ASC']],
  // TCGplayer numbers its products as it adds them. Cards it does not list have no place in that order.
  added: [['x.unlisted'], ['x.product_id', 'dir']],
};
const DESC_BY_DEFAULT = new Set(['price', 'change', 'change_pct', 'release', 'added']);

/**
 * Search products. `type` is 'cards' (default), 'sealed' or 'all'. `number` is an exact card number. `owned` is 'yes', 'no' or
 * 'short' (cards whose number is short of a playset: under 4 copies, or no copy of a leader).
 * `hide_base` ('1') leaves out the ordinary prints of boosters and starter decks (prints.js);
 * `hidden_base` in the answer says how many that was.
 */
export function searchCards(db, params = {}) {
  const where = [];
  const bind = {};
  const q = (params.q || '').trim();
  if (q) {
    where.push('(p.name LIKE :q OR p.number LIKE :q OR p.subtypes LIKE :q)');
    bind.q = `%${q}%`;
  }
  if (params.set) where.push(setScope(db, params.set, bind));
  const type = params.type || 'cards';
  if (type === 'cards') where.push('p.is_card = 1');
  if (type === 'sealed') where.push('p.is_card = 0');
  const rarities = listParam(params.rarity);
  if (rarities.length) {
    where.push(`p.rarity IN (${rarities.map((_, i) => `:r${i}`).join(', ')})`);
    rarities.forEach((r, i) => (bind[`r${i}`] = r));
  }
  if (params.color) {
    where.push("(';' || p.color || ';') LIKE :color");
    bind.color = `%;${params.color};%`;
  }
  if (params.card_type) {
    where.push('p.card_type = :card_type');
    bind.card_type = params.card_type;
  }
  if (params.number) {
    where.push('p.number = :number');
    bind.number = String(params.number);
  }
  const portfolioId = params.portfolio ? Number(params.portfolio) : null;
  if (portfolioId) bind.portfolio_id = portfolioId;
  if (params.owned === 'yes') where.push(`${ownedColumn(portfolioId)} > 0`);
  if (params.owned === 'no') where.push(`COALESCE(${ownedColumn(portfolioId)}, 0) = 0`);
  if (params.owned === 'short') where.push(`${PLAYSET_CARD} AND COALESCE(${ownedOfNumber(portfolioId)}, 0) < ${PLAYSET_NEED}`);
  if (params.min_price) {
    where.push('COALESCE(pp.market, pp.last_market) >= :min_price');
    bind.min_price = Number(params.min_price);
  }
  if (params.max_price) {
    where.push('COALESCE(pp.market, pp.last_market) <= :max_price');
    bind.max_price = Number(params.max_price);
  }

  const hideBase = params.hide_base === '1';

  const sortKey = SORTS[params.sort] ? params.sort : params.set ? 'number' : 'price';
  const desc = params.order ? params.order === 'desc' : DESC_BY_DEFAULT.has(sortKey);
  const order = SORTS[sortKey]
    .map(([expr, dir]) => (dir === 'dir' ? `${expr} ${desc ? 'DESC' : 'ASC'}` : dir ? `${expr} ${dir}` : expr))
    .join(', ');

  const limit = Math.min(Math.max(Number(params.limit) || 60, 1), 200);
  const offset = Math.max(Number(params.offset) || 0, 0);
  const from = conditions => `
    FROM products p
    JOIN groups g USING (group_id)
    LEFT JOIN product_price pp USING (product_id)
    ${CM_JOIN}
    ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}`;
  const countOf = conditions => db.prepare(`SELECT COUNT(*) AS n ${from(conditions)}`).get(bind).n;
  const shown = [...where];
  if (hideBase) {
    shown.push('p.product_id NOT IN (SELECT value FROM json_each(:base_ids))');
    bind.base_ids = basePrintIds(db);
  }
  const base = from(shown);
  const total = countOf(shown);
  const hidden = hideBase ? countOf(where) - total : 0;
  const rows = db
    .prepare(`
      SELECT * FROM (
        SELECT y.*,
          y.price - y.market_7d AS change_7d,
          CASE WHEN y.market_7d > 0 THEN (y.price - y.market_7d) * 100.0 / y.market_7d END AS change_7d_pct
        FROM (
          SELECT p.product_id, p.group_id, p.name, p.number, p.rarity, p.color, p.card_type, p.image_url, p.is_card,
            p.group_id = ${UNLISTED_GROUP_ID} AS unlisted,
            g.name AS set_name, g.abbreviation AS set_abbr, g.published_on, ${PRICE_COLUMNS},
            ${ownedColumn(portfolioId)} AS owned
          ${base}
        ) AS y
      ) AS x
      ORDER BY ${order}, x.product_id
      LIMIT :limit OFFSET :offset`)
    .all({ ...bind, limit, offset });
  return { total, offset, limit, hidden_base: hidden, items: rows.map(withChange) };
}

function listParam(v) {
  if (!v) return [];
  return (Array.isArray(v) ? v : String(v).split(',')).map(s => s.trim()).filter(Boolean);
}

export function filterOptions(db, { set = null } = {}) {
  const bind = {};
  const scope = set ? `AND ${setScope(db, set, bind)}` : '';
  const rarities = db
    .prepare(`SELECT rarity, COUNT(*) AS n FROM products p WHERE is_card = 1 AND rarity IS NOT NULL ${scope} GROUP BY rarity ORDER BY n DESC`)
    .all(bind);
  const cardTypes = db
    .prepare(`SELECT card_type, COUNT(*) AS n FROM products p WHERE card_type IS NOT NULL ${scope} GROUP BY card_type ORDER BY n DESC`)
    .all(bind);
  const colorRows = db.prepare(`SELECT color FROM products p WHERE color IS NOT NULL ${scope}`).all(bind);
  const colors = new Map();
  for (const { color } of colorRows) for (const c of color.split(';')) colors.set(c, (colors.get(c) || 0) + 1);
  return {
    rarities: rarities.map(r => r.rarity),
    card_types: cardTypes.map(r => r.card_type),
    colors: [...colors].sort((a, b) => b[1] - a[1]).map(([c]) => c),
  };
}

/**
 * What the search box can complete, for all sets or one: card names without their version tags,
 * types ("Straw Hat Crew") and sealed products, each as [text, products] with the most products
 * first, and card numbers in order as [number, name]. searchCards finds every one of them as `q`.
 */
export function searchTerms(db, { set = null } = {}) {
  const bind = {};
  const scope = set ? `WHERE ${setScope(db, set, bind)}` : '';
  const rows = db.prepare(`SELECT p.name, p.number, p.subtypes, p.is_card FROM products p ${scope} ORDER BY p.product_id`).all(bind);
  const names = new Map();
  const types = new Map();
  const sealed = new Map();
  const numbers = new Map();
  const count = (map, text) => map.set(text, (map.get(text) || 0) + 1);
  for (const r of rows) {
    if (!r.is_card) {
      count(sealed, r.name);
      continue;
    }
    const name = plainName(r.name);
    count(names, name);
    for (const type of (r.subtypes || '').split(';').map(t => t.trim()).filter(Boolean)) count(types, type);
    if (r.number && isCardNumber(r.number) && !numbers.has(r.number)) numbers.set(r.number, name);
  }
  const common = map => [...map].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return {
    names: common(names),
    types: common(types),
    sealed: common(sealed),
    numbers: [...numbers].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  };
}

export function getCard(db, productId) {
  const card = db
    .prepare(`
      SELECT p.*, g.name AS set_name, g.abbreviation AS set_abbr, g.kind AS set_kind, g.published_on AS set_published_on
      FROM products p JOIN groups g USING (group_id) WHERE p.product_id = ?`)
    .get(productId);
  if (!card) throw new NotFound(`Product ${productId} not found`);
  const history = window => `(SELECT h.market FROM price_history h WHERE h.product_id = pr.product_id AND h.sub_type = pr.sub_type
          AND h.market IS NOT NULL AND h.date <= date(pr.price_date, '-${window} day') ORDER BY h.date DESC LIMIT 1)`;
  const prices = db
    .prepare(`
      SELECT pr.*, COALESCE(pr.market, pr.last_market) AS price, ${history(7)} AS market_7d, ${history(30)} AS market_30d
      FROM prices pr WHERE pr.product_id = ? ORDER BY price IS NULL, price DESC`)
    .all(productId);
  const cm = db
    .prepare(`
      SELECT c.id_product, c.name, c.number, m.method, cp.trend, cp.avg, cp.low, cp.avg7, cp.avg30, cp.price_date
      FROM cm_map m JOIN cm_products c USING (id_product) LEFT JOIN cm_prices cp USING (id_product)
      WHERE m.product_id = ?`)
    .get(productId);
  return {
    ...card,
    is_card: !!card.is_card,
    is_presale: !!card.is_presale,
    unlisted: card.group_id === UNLISTED_GROUP_ID,
    prices,
    cardmarket: cm ? { ...cm, search_url: cardmarketSearchUrl(card.number, card.name) } : null,
  };
}

/**
 * The other prints of a card's number, as search rows: parallels, alternate arts, SPs, reprints in
 * other sets, promo prints, and owned prints TCGplayer does not list. In the order TCGplayer added
 * them (so roughly by release), the unlisted ones last. None for a product without a number
 * (sealed products, DON!! cards).
 */
export function otherVersions(db, card) {
  if (!card.is_card || !card.number) return [];
  return searchCards(db, { number: card.number, sort: 'added', order: 'asc', limit: 200 }).items.filter(
    c => c.product_id !== card.product_id,
  );
}

export const RANGES = { '30d': 30, '90d': 90, '1y': 365, all: null };

/**
 * Stored prices of a product, a series per variant (USD). Beside them, `cardmarket`: the EUR trend of
 * the Cardmarket product it is matched to today, on each stored price-guide date, and `fx`, the
 * latest euro rate, so the client can draw both on one scale.
 */
export function priceHistory(db, productId, { range = '90d' } = {}) {
  if (!(range in RANGES)) throw new BadRequest(`range must be one of ${Object.keys(RANGES).join(', ')}`);
  const latest = db.prepare('SELECT MAX(date) AS d FROM price_history WHERE product_id = ?').get(productId).d;
  const fx = latestFxRate(db);
  if (!latest) return { range, series: [], cardmarket: { points: [] }, fx };
  const from = RANGES[range] == null ? '0000-00-00' : addDays(latest, -RANGES[range]);
  const rows = db
    .prepare(`
      SELECT sub_type, date, market, low, mid FROM price_history
      WHERE product_id = ? AND date >= ? ORDER BY sub_type, date`)
    .all(productId, from);
  const bySub = new Map();
  for (const r of rows) {
    if (!bySub.has(r.sub_type)) bySub.set(r.sub_type, []);
    bySub.get(r.sub_type).push({ date: r.date, market: r.market, low: r.low, mid: r.mid });
  }
  const cardmarket = db
    .prepare(`
      SELECT h.date, h.trend FROM cm_map m JOIN cm_price_history h USING (id_product)
      WHERE m.product_id = ? AND h.date >= ? AND h.trend IS NOT NULL ORDER BY h.date`)
    .all(productId, from)
    .map(r => ({ date: r.date, trend: r.trend }));
  return { range, from, to: latest, series: [...bySub].map(([sub_type, points]) => ({ sub_type, points })), cardmarket: { points: cardmarket }, fx };
}
