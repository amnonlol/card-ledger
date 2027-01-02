// Database helpers that only need a database handle, not Node.js: the query modules import these
// instead of db.js, so the web copy (pages/) can run them on SQLite in the browser.
import { UNLISTED_GROUP_ID } from './normalize.js';

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function getSetting(db, key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}

export function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, JSON.stringify(value));
}

/**
 * For variants without a market price today, remember the latest market price on record. Cards not
 * on TCGplayer keep the Collectr price and date they were imported with (unlisted.js).
 */
export function refreshLastMarket(db) {
  db.exec(`
    UPDATE prices SET (last_market, last_market_date) = (
      SELECT h.market, h.date FROM price_history h
      WHERE h.product_id = prices.product_id AND h.sub_type = prices.sub_type AND h.market IS NOT NULL
      ORDER BY h.date DESC LIMIT 1)
    WHERE market IS NULL AND product_id NOT IN (SELECT product_id FROM products WHERE group_id = ${UNLISTED_GROUP_ID})`);
}
