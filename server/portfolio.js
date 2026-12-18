import { addDays } from './dates.js';
import { BadRequest, NotFound, RANGES } from './catalog.js';
import { nowIso, transaction } from './dbutil.js';
import { latestFxRate } from './fx.js';
import { UNLISTED_GROUP_ID } from './normalize.js';
import { CONDITIONS, GRADERS, round2, summarize, valueItem } from './valuation.js';

const CONDITION_CODES = new Set(CONDITIONS.map(c => c.code));

// ---------- portfolios ----------

export function ensureDefaultPortfolio(db) {
  const row = db.prepare('SELECT id FROM portfolios ORDER BY id LIMIT 1').get();
  if (row) return row.id;
  return Number(db.prepare('INSERT INTO portfolios (name, created_at) VALUES (?, ?)').run('My collection', nowIso()).lastInsertRowid);
}

export function listPortfolios(db) {
  return db
    .prepare('SELECT id, name, created_at FROM portfolios ORDER BY id')
    .all()
    .map(p => ({ ...p, summary: summarize(valuedItems(db, { portfolioId: p.id })) }));
}

function requirePortfolio(db, id) {
  const p = db.prepare('SELECT id, name, created_at FROM portfolios WHERE id = ?').get(id);
  if (!p) throw new NotFound(`Portfolio ${id} not found`);
  return p;
}

function cleanName(name) {
  const n = String(name ?? '').trim();
  if (!n || n.length > 80) throw new BadRequest('Portfolio name must be 1-80 characters');
  return n;
}

export function createPortfolio(db, { name }) {
  const id = Number(db.prepare('INSERT INTO portfolios (name, created_at) VALUES (?, ?)').run(cleanName(name), nowIso()).lastInsertRowid);
  return requirePortfolio(db, id);
}

export function renamePortfolio(db, id, { name }) {
  requirePortfolio(db, id);
  db.prepare('UPDATE portfolios SET name = ? WHERE id = ?').run(cleanName(name), id);
  return requirePortfolio(db, id);
}

export function deletePortfolio(db, id) {
  requirePortfolio(db, id);
  if (db.prepare('SELECT COUNT(*) AS n FROM portfolios').get().n <= 1) {
    throw new BadRequest('Keep at least one portfolio');
  }
  db.prepare('DELETE FROM portfolios WHERE id = ?').run(id);
}

// ---------- items ----------

export const ITEM_FIELDS = ['portfolio_id', 'product_id', 'sub_type', 'condition', 'grader', 'grade', 'quantity', 'purchase_price', 'purchase_date', 'price_override', 'note'];

function optionalMoney(v, field) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new BadRequest(`${field} must be a non-negative number`);
  return round2(n);
}

function validateItem(db, input, existing = null) {
  const merged = { ...(existing || {}), ...input };
  const item = {};
  item.portfolio_id = Number(merged.portfolio_id);
  requirePortfolio(db, item.portfolio_id);
  item.product_id = Number(merged.product_id);
  if (!db.prepare('SELECT 1 FROM products WHERE product_id = ?').get(item.product_id)) {
    throw new BadRequest(`Unknown product ${merged.product_id}`);
  }
  item.sub_type = String(merged.sub_type || '').trim();
  if (!item.sub_type) {
    const first = db.prepare('SELECT sub_type FROM product_price WHERE product_id = ?').get(item.product_id);
    item.sub_type = first?.sub_type || 'Normal';
  }
  item.condition = String(merged.condition || 'NM').toUpperCase();
  if (!CONDITION_CODES.has(item.condition)) throw new BadRequest(`condition must be one of ${[...CONDITION_CODES].join(', ')}`);
  item.grader = merged.grader ? String(merged.grader).trim() : null;
  if (item.grader && !GRADERS.includes(item.grader)) throw new BadRequest(`grader must be one of ${GRADERS.join(', ')}`);
  item.grade = item.grader ? String(merged.grade ?? '').trim() || null : null;
  if (item.grader && !item.grade) throw new BadRequest('A graded copy needs a grade');
  item.quantity = Number(merged.quantity ?? 1);
  if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100000) {
    throw new BadRequest('quantity must be a whole number of at least 1');
  }
  item.purchase_price = optionalMoney(merged.purchase_price, 'purchase_price');
  item.price_override = optionalMoney(merged.price_override, 'price_override');
  item.purchase_date = merged.purchase_date ? String(merged.purchase_date) : null;
  if (item.purchase_date && !/^\d{4}-\d{2}-\d{2}$/.test(item.purchase_date)) {
    throw new BadRequest('purchase_date must be YYYY-MM-DD');
  }
  item.note = String(merged.note ?? '').slice(0, 500);
  return item;
}

export function addItem(db, input) {
  const item = validateItem(db, input);
  const now = nowIso();
  const id = Number(
    db
      .prepare(`INSERT INTO items (${ITEM_FIELDS.join(', ')}, created_at, updated_at)
        VALUES (${ITEM_FIELDS.map(f => `:${f}`).join(', ')}, :created_at, :updated_at)`)
      .run({ ...item, created_at: now, updated_at: now }).lastInsertRowid,
  );
  return getItem(db, id);
}

const MAX_BULK_LINES = 5000;

function wholeNumber(v, field, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new BadRequest(`${field} must be a whole number from 1 to ${max}`);
  return n;
}

/**
 * Add copies with no purchase details: raw, near mint, no price paid, date or your value. Each
 * line joins the lot that already holds such copies of the same product and variant with the
 * same note, or starts one. `lines` is [{ product_id, quantity, sub_type? }]; without a sub_type
 * the variant is Normal when TCGplayer prices it, else the product's priced variant.
 * Returns the changes, which undoAddCopies reverses.
 */
export function addCopies(db, { portfolio_id, lines, note = '' } = {}) {
  const portfolioId = Number(portfolio_id);
  requirePortfolio(db, portfolioId);
  if (!Array.isArray(lines) || !lines.length) throw new BadRequest('Nothing to add');
  if (lines.length > MAX_BULK_LINES) throw new BadRequest(`At most ${MAX_BULK_LINES} lines at a time`);
  const cleanNote = String(note ?? '').slice(0, 500);
  const product = db.prepare('SELECT product_id FROM products WHERE product_id = ?');
  const variant = db.prepare(`
    SELECT COALESCE((SELECT sub_type FROM prices WHERE product_id = :id AND sub_type = 'Normal'),
      (SELECT sub_type FROM product_price WHERE product_id = :id), 'Normal') AS sub_type`);

  const merged = new Map();
  for (const line of lines) {
    const productId = Number(line?.product_id);
    if (!product.get(productId)) throw new BadRequest(`Unknown product ${line?.product_id}`);
    const quantity = wholeNumber(line.quantity ?? 1, 'quantity', 100000);
    const subType = String(line.sub_type ?? '').trim().slice(0, 40) || variant.get({ id: productId }).sub_type;
    const key = `${productId}|${subType}`;
    const prev = merged.get(key);
    merged.set(key, { product_id: productId, sub_type: subType, quantity: (prev?.quantity ?? 0) + quantity });
  }

  const findLot = db.prepare(`
    SELECT id FROM items
    WHERE portfolio_id = :portfolio_id AND product_id = :product_id AND sub_type = :sub_type AND note = :note
      AND condition = 'NM' AND grader IS NULL AND purchase_price IS NULL AND purchase_date IS NULL AND price_override IS NULL
    ORDER BY id LIMIT 1`);
  const grow = db.prepare('UPDATE items SET quantity = quantity + :quantity, updated_at = :now WHERE id = :id');
  const insert = db.prepare(`
    INSERT INTO items (portfolio_id, product_id, sub_type, condition, quantity, note, created_at, updated_at)
    VALUES (:portfolio_id, :product_id, :sub_type, 'NM', :quantity, :note, :now, :now)`);
  const now = nowIso();
  const changes = transaction(db, () =>
    [...merged.values()].map(line => {
      const bind = { ...line, portfolio_id: portfolioId, note: cleanNote, now };
      const lot = findLot.get(bind);
      if (lot) {
        grow.run({ ...bind, id: lot.id });
        return { item_id: lot.id, product_id: line.product_id, quantity: line.quantity, created: false };
      }
      const id = Number(insert.run(bind).lastInsertRowid);
      return { item_id: id, product_id: line.product_id, quantity: line.quantity, created: true };
    }),
  );
  return {
    portfolio_id: portfolioId,
    copies: changes.reduce((s, c) => s + c.quantity, 0),
    lots_created: changes.filter(c => c.created).length,
    lots_updated: changes.filter(c => !c.created).length,
    changes,
  };
}

/** Take back what addCopies added: [{ item_id, quantity }]. A lot that runs out is deleted. */
export function undoAddCopies(db, { changes } = {}) {
  if (!Array.isArray(changes) || !changes.length) throw new BadRequest('Nothing to undo');
  if (changes.length > MAX_BULK_LINES) throw new BadRequest(`At most ${MAX_BULK_LINES} changes at a time`);
  const wanted = changes.map(c => ({ id: Number(c?.item_id), quantity: wholeNumber(c?.quantity, 'quantity', 100000) }));
  const get = db.prepare('SELECT quantity FROM items WHERE id = ?');
  const shrink = db.prepare('UPDATE items SET quantity = quantity - ?, updated_at = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM items WHERE id = ?');
  const now = nowIso();
  let copies = 0;
  let missing = 0;
  transaction(db, () => {
    for (const { id, quantity } of wanted) {
      const row = Number.isInteger(id) ? get.get(id) : null;
      if (!row) {
        missing++;
        continue;
      }
      if (row.quantity <= quantity) remove.run(id);
      else shrink.run(quantity, now, id);
      copies += Math.min(quantity, row.quantity);
    }
  });
  return { copies, missing };
}

const wtsRow = (db, productId, subType) =>
  db.prepare('SELECT quantity, added_at FROM wts_items WHERE product_id = ? AND sub_type = ?').get(productId, subType) ?? null;

/**
 * The −1 button: take one copy of a product out of the collection, from the lot changed last in any
 * portfolio (the one a quick add grew or started). A lot that runs out is deleted. The lot is marked
 * changed, so the next −1 takes from it again. The items triggers trim the WTS list to the copies
 * left. With a sub_type, only lots of that variant count (a tile that shows one variant). Returns the
 * lot as it was and the WTS entry before, which undoRemoveCopy puts back; `owned` counts the copies
 * left (of that variant, with a sub_type).
 */
export function removeLatestCopy(db, { product_id, sub_type = null } = {}) {
  const productId = Number(product_id);
  const subType = sub_type == null || sub_type === '' ? null : String(sub_type);
  const scope = 'product_id = :product_id AND (:sub_type IS NULL OR sub_type = :sub_type)';
  return transaction(db, () => {
    const lot = db
      .prepare(`SELECT * FROM items WHERE ${scope} ORDER BY updated_at DESC, created_at DESC, id DESC LIMIT 1`)
      .get({ product_id: productId, sub_type: subType });
    if (!lot) throw new BadRequest(subType ? `You own no ${subType} copies of that card` : 'You own no copies of that card');
    const wtsBefore = wtsRow(db, productId, lot.sub_type);
    if (lot.quantity > 1) db.prepare('UPDATE items SET quantity = quantity - 1, updated_at = ? WHERE id = ?').run(nowIso(), lot.id);
    else db.prepare('DELETE FROM items WHERE id = ?').run(lot.id);
    return {
      product_id: productId,
      lot: { ...lot },
      deleted: lot.quantity <= 1,
      left_in_lot: lot.quantity - 1,
      owned: db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM items WHERE ${scope}`).get({ product_id: productId, sub_type: subType }).n,
      wts_before: wtsBefore ? { ...wtsBefore } : null,
      wts_after: wtsRow(db, productId, lot.sub_type)?.quantity ?? 0,
    };
  });
}

const isoOr = (v, fallback) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v) ? v : fallback);

/** Put back the copy removeLatestCopy took: { lot, wts_before } from its result. */
export function undoRemoveCopy(db, { lot, wts_before } = {}) {
  const id = Number(lot?.id);
  if (!Number.isInteger(id)) throw new BadRequest('Nothing to undo');
  const now = nowIso();
  return transaction(db, () => {
    const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
    const sameLot = row && row.product_id === Number(lot.product_id) && row.sub_type === lot.sub_type && row.portfolio_id === Number(lot.portfolio_id);
    let itemId = id;
    if (sameLot) {
      db.prepare('UPDATE items SET quantity = quantity + 1, updated_at = ? WHERE id = ?').run(isoOr(lot.updated_at, now), id);
    } else {
      // The lot was deleted: make it again as it was (under its old id while that is free).
      const item = validateItem(db, { ...Object.fromEntries(ITEM_FIELDS.map(f => [f, lot[f]])), quantity: 1 });
      const columns = [...(row ? [] : ['id']), ...ITEM_FIELDS, 'created_at', 'updated_at'];
      const result = db
        .prepare(`INSERT INTO items (${columns.join(', ')}) VALUES (${columns.map(c => `:${c}`).join(', ')})`)
        .run({ ...(row ? {} : { id }), ...item, created_at: isoOr(lot.created_at, now), updated_at: isoOr(lot.updated_at, now) });
      itemId = row ? Number(result.lastInsertRowid) : id;
    }
    // The WTS count the copy carried, as far as the copies allow.
    const product = db.prepare('SELECT product_id, sub_type FROM items WHERE id = ?').get(itemId);
    const want = Math.floor(Number(wts_before?.quantity) || 0);
    if (want > 0) {
      const owned = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM items WHERE product_id = ? AND sub_type = ?').get(product.product_id, product.sub_type).n;
      db.prepare(`
        INSERT INTO wts_items (product_id, sub_type, quantity, added_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (product_id, sub_type) DO UPDATE SET quantity = MAX(quantity, excluded.quantity)`)
        .run(product.product_id, product.sub_type, Math.min(want, owned), isoOr(wts_before.added_at, now));
    }
    return {
      item_id: itemId,
      owned: db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM items WHERE product_id = ?').get(product.product_id).n,
    };
  });
}

function rawItem(db, id) {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
  if (!row) throw new NotFound(`Item ${id} not found`);
  return row;
}

export function updateItem(db, id, input) {
  const existing = rawItem(db, id);
  const item = validateItem(db, input, existing);
  db.prepare(`UPDATE items SET ${ITEM_FIELDS.map(f => `${f} = :${f}`).join(', ')}, updated_at = :updated_at WHERE id = :id`).run({
    ...item,
    updated_at: nowIso(),
    id,
  });
  return getItem(db, id);
}

export function deleteItem(db, id) {
  rawItem(db, id);
  db.prepare('DELETE FROM items WHERE id = ?').run(id);
}

const ITEM_SELECT = `
  SELECT i.*, po.name AS portfolio_name,
    p.name, p.number, p.rarity, p.color, p.card_type, p.image_url, p.url, p.is_card, p.group_id,
    p.group_id = ${UNLISTED_GROUP_ID} AS unlisted,
    g.name AS set_name, g.abbreviation AS set_abbr,
    pr.market, pr.low, pr.mid, pr.price_date, pr.last_market, pr.last_market_date,
    cmp.trend AS cm_trend, cmp.price_date AS cm_price_date
  FROM items i
  JOIN portfolios po ON po.id = i.portfolio_id
  LEFT JOIN products p ON p.product_id = i.product_id
  LEFT JOIN groups g ON g.group_id = p.group_id
  LEFT JOIN prices pr ON pr.product_id = i.product_id AND pr.sub_type = i.sub_type
  LEFT JOIN cm_map cmm ON cmm.product_id = i.product_id
  LEFT JOIN cm_prices cmp ON cmp.id_product = cmm.id_product`;

function decorate(row) {
  const price = row.market == null && row.last_market == null ? null : row;
  return { ...row, is_card: !!row.is_card, unlisted: !!row.unlisted, ...valueItem(row, price) };
}

export function getItem(db, id) {
  const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id);
  if (!row) throw new NotFound(`Item ${id} not found`);
  return decorate(row);
}

export function valuedItems(db, { portfolioId = null, productId = null } = {}) {
  const where = [];
  const bind = {};
  if (portfolioId) {
    where.push('i.portfolio_id = :portfolio_id');
    bind.portfolio_id = portfolioId;
  }
  if (productId) {
    where.push('i.product_id = :product_id');
    bind.product_id = productId;
  }
  return db
    .prepare(`${ITEM_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.id`)
    .all(bind)
    .map(decorate);
}

const ITEM_SORTS = {
  value: (a, b) => (b.total_value ?? -1) - (a.total_value ?? -1),
  name: (a, b) => String(a.name).localeCompare(String(b.name)),
  set: (a, b) => String(a.set_name).localeCompare(String(b.set_name)) || String(a.number).localeCompare(String(b.number)),
  gain: (a, b) => (b.gain ?? -Infinity) - (a.gain ?? -Infinity),
  added: (a, b) => b.id - a.id,
};

export function portfolioDetail(db, id, { q = '', sort = 'value' } = {}) {
  const portfolio = requirePortfolio(db, id);
  const all = valuedItems(db, { portfolioId: id });
  const needle = q.trim().toLowerCase();
  const items = needle
    ? all.filter(it => `${it.name} ${it.number} ${it.set_name} ${it.note}`.toLowerCase().includes(needle))
    : [...all];
  items.sort(ITEM_SORTS[sort] || ITEM_SORTS.value);

  const bySet = new Map();
  for (const it of all) {
    const key = it.group_id ?? 0;
    const s = bySet.get(key) || { group_id: it.group_id, set_name: it.set_name, set_abbr: it.set_abbr, quantity: 0, value: 0 };
    s.quantity += it.quantity;
    s.value = round2(s.value + (it.total_value ?? 0));
    bySet.set(key, s);
  }
  return {
    portfolio,
    summary: summarize(all),
    by_set: [...bySet.values()].sort((a, b) => b.value - a.value),
    items,
  };
}

/**
 * Value of the portfolio's current holdings on each date with stored prices, at TCGplayer market
 * prices. Overrides stay constant. The last known market price carries forward over gaps and
 * over days without a market price.
 *
 * Also returns `cardmarket.points`: the same holdings at Cardmarket trend prices (EUR) on each
 * stored price-guide date, and `fx`, the latest euro rate, so the client can draw both on one scale.
 */
export function portfolioHistory(db, id, { range = '90d' } = {}) {
  requirePortfolio(db, id);
  if (!(range in RANGES)) throw new BadRequest(`range must be one of ${Object.keys(RANGES).join(', ')}`);
  const items = db.prepare('SELECT * FROM items WHERE portfolio_id = ?').all(id);
  const latest = db.prepare('SELECT MAX(date) AS d FROM price_history').get().d;
  const fx = latestFxRate(db);
  if (!items.length || !latest) return { range, points: [], cardmarket: { points: [] }, fx };
  const from = RANGES[range] == null ? '0000-00-00' : addDays(latest, -RANGES[range]);

  const pairs = [...new Set(items.filter(i => i.price_override == null).map(i => `${i.product_id}|${i.sub_type}`))];
  const series = new Map();
  const dates = new Set();
  const historyStmt = db.prepare(
    'SELECT date, market FROM price_history WHERE product_id = ? AND sub_type = ? AND date >= ? ORDER BY date',
  );
  // Price on the first day of the window may come from before it.
  const seedStmt = db.prepare(
    'SELECT market FROM price_history WHERE product_id = ? AND sub_type = ? AND date < ? AND market IS NOT NULL ORDER BY date DESC LIMIT 1',
  );
  for (const key of pairs) {
    const [pid, sub] = key.split('|');
    const rows = historyStmt.all(Number(pid), sub, from);
    rows.forEach(r => dates.add(r.date));
    const seed = seedStmt.get(Number(pid), sub, from);
    series.set(key, { seed: seed ? seed.market : null, rows });
  }
  const sortedDates = [...dates].sort();
  // One cursor per price series; dates only move forward, so items sharing a series share it.
  const cursor = new Map([...series].map(([k, s]) => [k, { i: 0, price: s.seed }]));
  const points = sortedDates.map(date => {
    let value = 0;
    for (const it of items) {
      if (it.price_override != null) {
        value += it.price_override * it.quantity;
        continue;
      }
      const key = `${it.product_id}|${it.sub_type}`;
      const s = series.get(key);
      const c = cursor.get(key);
      while (c.i < s.rows.length && s.rows[c.i].date <= date) {
        c.price = s.rows[c.i].market ?? c.price;
        c.i++;
      }
      if (c.price == null) continue;
      value += c.price * it.quantity;
    }
    return { date, value: round2(value) };
  });
  return { range, from, to: latest, points, cardmarket: cardmarketHistory(db, id, from), fx };
}

/**
 * Cardmarket value (EUR trend) of the portfolio on each stored price-guide date from `from`.
 * Each date uses that day's file only and today's TCGplayer -> Cardmarket mapping, so the last
 * point equals the Cardmarket total on the page. Like that total it ignores "your value" overrides.
 */
function cardmarketHistory(db, portfolioId, from) {
  const rows = db
    .prepare(`
      WITH held AS (
        SELECT m.id_product, SUM(i.quantity) AS copies
        FROM items i JOIN cm_map m ON m.product_id = i.product_id
        WHERE i.portfolio_id = ?
        GROUP BY m.id_product)
      SELECT h.date, SUM(h.trend * held.copies) AS value
      FROM cm_price_history h JOIN held USING (id_product)
      WHERE h.date >= ? AND h.trend IS NOT NULL
      GROUP BY h.date ORDER BY h.date`)
    .all(portfolioId, from);
  return { points: rows.map(r => ({ date: r.date, value: round2(r.value) })) };
}

// ---------- CSV ----------

const CSV_COLUMNS = [
  'portfolio', 'product_id', 'name', 'number', 'set', 'rarity', 'sub_type', 'condition', 'grader', 'grade',
  'quantity', 'purchase_price', 'purchase_date', 'price_override', 'note', 'unit_value', 'total_value', 'tcgplayer_url',
  'cardmarket_trend_eur',
];

function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  // Guard against spreadsheet formula injection from card names and notes.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportCsv(db, portfolioId) {
  const { portfolio, items } = portfolioDetail(db, portfolioId, { sort: 'set' });
  const lines = [CSV_COLUMNS.join(',')];
  for (const it of items) {
    lines.push(
      [
        portfolio.name, it.product_id, it.name, it.number, it.set_name, it.rarity, it.sub_type, it.condition, it.grader,
        it.grade, it.quantity, it.purchase_price, it.purchase_date, it.price_override, it.note, it.unit_value,
        it.total_value, it.url, it.cm_unit,
      ].map(csvCell).join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

/**
 * Import lots from CSV. Needs product_id (or number + set) and quantity; other columns from
 * exportCsv are optional. All rows are validated before any is written.
 */
export function importCsv(db, portfolioId, text) {
  requirePortfolio(db, portfolioId);
  const rows = parseCsv(text);
  if (rows.length < 2) throw new BadRequest('The CSV has no data rows');
  const header = rows[0].map(h => h.trim().toLowerCase());
  const col = name => header.indexOf(name);
  if (col('product_id') < 0 && col('number') < 0) throw new BadRequest('The CSV needs a product_id or number column');
  const byNumber = db.prepare(`
    SELECT p.product_id FROM products p JOIN groups g USING (group_id)
    WHERE p.number = :number AND (:set = '' OR g.name = :set OR g.abbreviation = :set)
    ORDER BY p.product_id`);
  const errors = [];
  const prepared = [];
  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    const get = name => (col(name) >= 0 ? (r[col(name)] ?? '').trim() : '');
    try {
      let productId = Number(get('product_id'));
      if (!productId) {
        const matches = byNumber.all({ number: get('number'), set: get('set') });
        if (matches.length !== 1) {
          throw new BadRequest(matches.length ? `number ${get('number')} matches ${matches.length} products; add product_id` : `no product with number ${get('number')}`);
        }
        productId = matches[0].product_id;
      }
      const unquote = v => v.replace(/^'(?=[=+\-@])/, '');
      prepared.push(
        validateItem(db, {
          portfolio_id: portfolioId,
          product_id: productId,
          sub_type: get('sub_type'),
          condition: get('condition') || 'NM',
          grader: get('grader'),
          grade: get('grade'),
          quantity: get('quantity') || 1,
          purchase_price: get('purchase_price'),
          purchase_date: get('purchase_date'),
          price_override: get('price_override'),
          note: unquote(get('note')),
        }),
      );
    } catch (err) {
      errors.push({ line, error: err.message });
    }
  });
  if (errors.length) return { imported: 0, errors };
  const now = nowIso();
  const insert = db.prepare(`INSERT INTO items (${ITEM_FIELDS.join(', ')}, created_at, updated_at)
    VALUES (${ITEM_FIELDS.map(f => `:${f}`).join(', ')}, :created_at, :updated_at)`);
  transaction(db, () => prepared.forEach(it => insert.run({ ...it, created_at: now, updated_at: now })));
  return { imported: prepared.length, errors: [] };
}
