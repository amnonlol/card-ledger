import { nowIso, refreshLastMarket, transaction } from './dbutil.js';
import { normalizeGroup, normalizePrice, normalizeProduct, sourceDate } from './normalize.js';

const UPSERT_GROUP = `
  INSERT INTO groups (group_id, name, abbreviation, kind, is_supplemental, published_on, modified_on)
  VALUES (:group_id, :name, :abbreviation, :kind, :is_supplemental, :published_on, :modified_on)
  ON CONFLICT(group_id) DO UPDATE SET
    name = excluded.name, abbreviation = excluded.abbreviation, kind = excluded.kind,
    is_supplemental = excluded.is_supplemental, published_on = excluded.published_on,
    modified_on = excluded.modified_on`;

const UPSERT_PRODUCT = `
  INSERT INTO products (product_id, group_id, name, clean_name, number, rarity, color, card_type, cost, power,
    counter, life, attribute, subtypes, description, image_url, url, is_card, is_presale, modified_on)
  VALUES (:product_id, :group_id, :name, :clean_name, :number, :rarity, :color, :card_type, :cost, :power,
    :counter, :life, :attribute, :subtypes, :description, :image_url, :url, :is_card, :is_presale, :modified_on)
  ON CONFLICT(product_id) DO UPDATE SET
    group_id = excluded.group_id, name = excluded.name, clean_name = excluded.clean_name,
    number = excluded.number, rarity = excluded.rarity, color = excluded.color, card_type = excluded.card_type,
    cost = excluded.cost, power = excluded.power, counter = excluded.counter, life = excluded.life,
    attribute = excluded.attribute, subtypes = excluded.subtypes, description = excluded.description,
    image_url = excluded.image_url, url = excluded.url, is_card = excluded.is_card,
    is_presale = excluded.is_presale, modified_on = excluded.modified_on`;

const UPSERT_PRICE = `
  INSERT INTO prices (product_id, sub_type, market, low, mid, high, direct_low, price_date, last_market, last_market_date)
  VALUES (:product_id, :sub_type, :market, :low, :mid, :high, :direct_low, :price_date,
    :market, CASE WHEN :market IS NULL THEN NULL ELSE :price_date END)
  ON CONFLICT(product_id, sub_type) DO UPDATE SET
    market = excluded.market, low = excluded.low, mid = excluded.mid, high = excluded.high,
    direct_low = excluded.direct_low, price_date = excluded.price_date,
    last_market = COALESCE(excluded.market, prices.last_market),
    last_market_date = CASE WHEN excluded.market IS NOT NULL THEN excluded.price_date ELSE prices.last_market_date END
  WHERE excluded.price_date >= prices.price_date`;

const UPSERT_HISTORY = `
  INSERT INTO price_history (product_id, sub_type, date, market, low, mid)
  VALUES (:product_id, :sub_type, :price_date, :market, :low, :mid)
  ON CONFLICT(product_id, sub_type, date) DO UPDATE SET
    market = excluded.market, low = excluded.low, mid = excluded.mid`;

export function startRun(db, kind) {
  return Number(
    db.prepare("INSERT INTO sync_runs (kind, started_at, status) VALUES (?, ?, 'running')").run(kind, nowIso())
      .lastInsertRowid,
  );
}

export function finishRun(db, id, status, { sourceUpdatedAt = null, detail = null } = {}) {
  db.prepare('UPDATE sync_runs SET finished_at = ?, status = ?, source_updated_at = ?, detail = ? WHERE id = ?').run(
    nowIso(),
    status,
    sourceUpdatedAt,
    detail == null ? null : JSON.stringify(detail),
    id,
  );
}

export function lastSuccessfulSync(db) {
  return db
    .prepare("SELECT * FROM sync_runs WHERE kind = 'sync' AND status = 'ok' ORDER BY id DESC LIMIT 1")
    .get();
}

/**
 * Download the One Piece catalog and today's prices from TCGCSV into the database.
 * Skips the download when TCGCSV has not published anything new since the last good sync.
 */
export async function syncCatalog(db, client, { categoryId, force = false, onProgress = () => {} }) {
  const runId = startRun(db, 'sync');
  let sourceUpdatedAt = null;
  try {
    onProgress({ phase: 'checking' });
    sourceUpdatedAt = await client.lastUpdated();
    const priceDate = sourceDate(sourceUpdatedAt);
    const previous = lastSuccessfulSync(db);
    if (!force && previous?.source_updated_at === sourceUpdatedAt) {
      finishRun(db, runId, 'skipped', { sourceUpdatedAt, detail: { reason: 'TCGCSV has not published new data' } });
      return { status: 'skipped', sourceUpdatedAt };
    }

    const groups = (await client.groups(categoryId)).map(normalizeGroup);
    const upsertGroup = db.prepare(UPSERT_GROUP);
    transaction(db, () => groups.forEach(g => upsertGroup.run(g)));

    const upsertProduct = db.prepare(UPSERT_PRODUCT);
    const upsertPrice = db.prepare(UPSERT_PRICE);
    const upsertHistory = db.prepare(UPSERT_HISTORY);
    const totals = { groups: groups.length, products: 0, prices: 0, failedGroups: [] };

    for (const [index, group] of groups.entries()) {
      onProgress({ phase: 'downloading', current: index + 1, total: groups.length, group: group.name });
      let products;
      let prices;
      try {
        products = (await client.products(categoryId, group.group_id)).map(normalizeProduct);
        prices = (await client.prices(categoryId, group.group_id)).map(p => normalizePrice(p, priceDate));
      } catch (err) {
        totals.failedGroups.push({ groupId: group.group_id, error: err.message });
        continue;
      }
      transaction(db, () => {
        for (const p of products) upsertProduct.run(p);
        for (const p of prices) {
          upsertPrice.run(p);
          upsertHistory.run(p);
        }
      });
      totals.products += products.length;
      totals.prices += prices.length;
    }

    refreshLastMarket(db);
    const status = totals.failedGroups.length ? 'partial' : 'ok';
    finishRun(db, runId, status === 'ok' ? 'ok' : 'error', { sourceUpdatedAt, detail: totals });
    return { status, sourceUpdatedAt, priceDate, ...totals };
  } catch (err) {
    finishRun(db, runId, 'error', { sourceUpdatedAt, detail: { error: err.message } });
    throw err;
  }
}
