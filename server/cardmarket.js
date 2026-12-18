// Cardmarket (cardmarket.com) prices for One Piece, from the public daily files Cardmarket
// publishes per game: a product list and a price guide. Prices are in EUR.
//
// Cardmarket names a card "Shanks (OP01-120)" and does not say which version it is, while
// TCGplayer has separate products for the base card, parallels, manga arts and so on. Products
// are matched by set and card number, then versions within a set are paired by price order.
import { nowIso, transaction } from './dbutil.js';
import { UNLISTED_GROUP_ID } from './normalize.js';

export const CARDMARKET_GAME_ONE_PIECE = 18;
export const CARDMARKET_BASE = 'https://downloads.s3.cardmarket.com/productCatalog';

const NUMBER_RE = /\(((?:[A-Z]{1,5}\d{0,2}|P)-\d{3})\)/;

/** Card number from a Cardmarket product name, e.g. "Shanks (OP01-120)" -> "OP01-120". */
export function cardmarketNumber(name) {
  const m = NUMBER_RE.exec(String(name || ''));
  return m ? m[1] : null;
}

const byPrice = key => (a, b) => (a[key] == null) - (b[key] == null) || (a[key] ?? 0) - (b[key] ?? 0) || a.id - b.id;

const ratioOk = (a, b, maxRatio) => !(a > 0 && b > 0) || Math.abs(Math.log(b / a)) <= Math.log(maxRatio);

/**
 * Pair two lists of versions of the same card. Within one set and with equal counts, pair by
 * price rank (or id order when prices are missing), as long as no pair is wildly apart.
 * Otherwise pair greedily by closest price, at most `maxRatio` apart.
 */
function pairVersions(tcg, cm, maxRatio, { rankWhenEqual }) {
  const pairs = [];
  if (rankWhenEqual && tcg.length === cm.length) {
    const priced = tcg.every(x => x.price > 0) && cm.every(x => x.price > 0);
    const t = priced ? [...tcg].sort(byPrice('price')) : [...tcg].sort((a, b) => a.id - b.id);
    const c = priced ? [...cm].sort(byPrice('price')) : [...cm].sort((a, b) => a.id - b.id);
    if (t.every((x, i) => ratioOk(x.price, c[i].price, 4))) {
      t.forEach((x, i) => pairs.push([x, c[i], tcg.length === 1 ? 'unique' : priced ? 'price-rank' : 'id-order']));
      return pairs;
    }
  }
  const candidates = [];
  for (const x of tcg) {
    for (const y of cm) {
      if (!(x.price > 0) || !(y.price > 0)) continue;
      const distance = Math.abs(Math.log(y.price / x.price));
      if (distance <= Math.log(maxRatio)) candidates.push([distance, x, y]);
    }
  }
  candidates.sort((a, b) => a[0] - b[0]);
  const usedT = new Set();
  const usedC = new Set();
  for (const [, x, y] of candidates) {
    if (usedT.has(x.id) || usedC.has(y.id)) continue;
    usedT.add(x.id);
    usedC.add(y.id);
    pairs.push([x, y, 'nearest-price']);
  }
  return pairs;
}

const jaccard = (a, b) => {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter || 1);
};

/**
 * Match TCGplayer card products to Cardmarket products.
 * tcg: [{ product_id, group_id, number, price, published_on }]  (price in USD, may be null)
 * cm:  [{ id_product, id_expansion, number, price, date_added }] (price in EUR, may be null)
 * Returns Map(product_id -> { id_product, method }).
 */
export function matchProducts(tcg, cm) {
  const tcgCards = tcg.filter(t => t.number).map(t => ({ ...t, id: t.product_id }));
  const cmCards = cm.filter(c => c.number).map(c => ({ ...c, id: c.id_product }));

  // 1. Each Cardmarket expansion goes to the TCGplayer group with the most similar set of card numbers.
  const numbersBy = (rows, key) => {
    const m = new Map();
    for (const r of rows) {
      if (!m.has(r[key])) m.set(r[key], new Set());
      m.get(r[key]).add(r.number);
    }
    return m;
  };
  const groupNumbers = numbersBy(tcgCards, 'group_id');
  const expansionNumbers = numbersBy(cmCards, 'id_expansion');
  const groupDate = new Map(tcgCards.map(t => [t.group_id, Date.parse(t.published_on) || 0]));
  const expansionDate = new Map();
  for (const c of cmCards) {
    const d = Date.parse(c.date_added) || 0;
    if (!expansionDate.has(c.id_expansion) || d < expansionDate.get(c.id_expansion)) expansionDate.set(c.id_expansion, d);
  }
  const expansionGroup = new Map();
  for (const [exp, nums] of expansionNumbers) {
    let best = null;
    for (const [group, gnums] of groupNumbers) {
      const score = jaccard(nums, gnums);
      if (score === 0) continue;
      const dateGap = Math.abs((groupDate.get(group) || 0) - (expansionDate.get(exp) || 0));
      if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && dateGap < best.dateGap)) {
        best = { group, score, dateGap };
      }
    }
    if (best) expansionGroup.set(exp, best.group);
  }

  const result = new Map();
  const usedCm = new Set();
  const bucket = (rows, keyOf) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      if (k == null) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };

  // 2. Same set, same number.
  const tcgBySetNumber = bucket(tcgCards, t => `${t.group_id}|${t.number}`);
  const cmBySetNumber = bucket(cmCards, c => (expansionGroup.has(c.id_expansion) ? `${expansionGroup.get(c.id_expansion)}|${c.number}` : null));
  for (const [key, ts] of tcgBySetNumber) {
    const cs = cmBySetNumber.get(key);
    if (!cs) continue;
    for (const [t, c, method] of pairVersions(ts, cs, 3, { rankWhenEqual: true })) {
      result.set(t.product_id, { id_product: c.id_product, method: `set:${method}` });
      usedCm.add(c.id_product);
    }
  }

  // 3. Leftovers: same number in any set, closest price only.
  const tcgLeft = bucket(tcgCards.filter(t => !result.has(t.product_id)), t => t.number);
  const cmLeft = bucket(cmCards.filter(c => !usedCm.has(c.id_product)), c => c.number);
  for (const [number, ts] of tcgLeft) {
    const cs = cmLeft.get(number);
    if (!cs) continue;
    for (const [t, c] of pairVersions(ts, cs, 2, { rankWhenEqual: false })) {
      result.set(t.product_id, { id_product: c.id_product, method: 'number:nearest-price' });
      usedCm.add(c.id_product);
    }
  }
  return { matches: result, expansionGroup };
}

// ---------- download and store ----------

export async function fetchCardmarketFiles({ base = CARDMARKET_BASE, game = CARDMARKET_GAME_ONE_PIECE, userAgent, fetchImpl = globalThis.fetch }) {
  const get = async path => {
    const res = await fetchImpl(`${base}/${path}`, { headers: { 'User-Agent': userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`Cardmarket ${path} returned HTTP ${res.status}`);
    return res.json();
  };
  const [products, prices] = await Promise.all([
    get(`productList/products_singles_${game}.json`),
    get(`priceGuide/price_guide_${game}.json`),
  ]);
  if (!Array.isArray(products?.products) || !Array.isArray(prices?.priceGuides)) {
    throw new Error('Cardmarket files have an unexpected shape');
  }
  return { products, prices };
}

const round2 = n => (n == null || !Number.isFinite(Number(n)) ? null : Math.round(Number(n) * 100) / 100);

/** Store Cardmarket products and prices, then rebuild the TCGplayer -> Cardmarket mapping. */
export function storeCardmarket(db, { products, prices }) {
  const priceDate = String(prices.createdAt || products.createdAt || nowIso()).slice(0, 10);
  const guide = new Map(prices.priceGuides.map(g => [g.idProduct, g]));
  const insertProduct = db.prepare(`
    INSERT INTO cm_products (id_product, name, number, id_expansion, date_added)
    VALUES (:id_product, :name, :number, :id_expansion, :date_added)
    ON CONFLICT(id_product) DO UPDATE SET name = excluded.name, number = excluded.number,
      id_expansion = excluded.id_expansion, date_added = excluded.date_added`);
  const insertPrice = db.prepare(`
    INSERT INTO cm_prices (id_product, trend, avg, low, avg7, avg30, price_date)
    VALUES (:id_product, :trend, :avg, :low, :avg7, :avg30, :price_date)
    ON CONFLICT(id_product) DO UPDATE SET trend = excluded.trend, avg = excluded.avg, low = excluded.low,
      avg7 = excluded.avg7, avg30 = excluded.avg30, price_date = excluded.price_date`);
  const insertHistory = db.prepare(`
    INSERT INTO cm_price_history (id_product, date, trend) VALUES (:id_product, :price_date, :trend)
    ON CONFLICT(id_product, date) DO UPDATE SET trend = excluded.trend`);

  const cmRows = products.products.map(p => {
    const g = guide.get(p.idProduct) || {};
    // One Piece prices sit in the non-foil fields; fall back to the foil ones if a product only has those.
    const pick = k => round2(g[k] || g[`${k}-foil`] || null);
    return {
      id_product: p.idProduct,
      name: p.name,
      number: cardmarketNumber(p.name),
      id_expansion: p.idExpansion,
      date_added: p.dateAdded || null,
      trend: pick('trend'),
      avg: pick('avg'),
      low: pick('low'),
      avg7: pick('avg7'),
      avg30: pick('avg30'),
      price_date: priceDate,
    };
  });

  const tcg = db
    .prepare(`
      SELECT p.product_id, p.group_id, p.number, pp.market AS price, g.published_on
      FROM products p JOIN groups g USING (group_id) LEFT JOIN product_price pp USING (product_id)
      WHERE p.is_card = 1 AND p.number IS NOT NULL AND p.number <> '' AND p.group_id <> ${UNLISTED_GROUP_ID}`)
    .all();
  const { matches } = matchProducts(tcg, cmRows.map(r => ({ ...r, price: r.trend })));

  transaction(db, () => {
    for (const r of cmRows) {
      insertProduct.run(r);
      insertPrice.run(r);
      if (r.trend != null) insertHistory.run(r);
    }
    db.exec('DELETE FROM cm_map');
    const insertMap = db.prepare('INSERT INTO cm_map (product_id, id_product, method) VALUES (?, ?, ?)');
    for (const [productId, m] of matches) insertMap.run(productId, m.id_product, m.method);
  });
  return { products: cmRows.length, matched: matches.size, cards: tcg.length, priceDate };
}

export async function syncCardmarket(db, { userAgent, base, fetchImpl } = {}) {
  const files = await fetchCardmarketFiles({ userAgent, base, fetchImpl });
  return storeCardmarket(db, files);
}

/** Cardmarket search page for a card number (Cardmarket has no stable product URL in the files). */
export function cardmarketSearchUrl(number, name) {
  const q = number || name || '';
  return `https://www.cardmarket.com/en/OnePiece/Products/Search?searchString=${encodeURIComponent(q)}`;
}
