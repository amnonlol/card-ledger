// How a collection item is valued: always TCGplayer's market price for the product variant.
// When TCGplayer has no market price today, the latest market price on record is used and
// labelled with its date; mid and low prices are never used. Condition does not change the value.
// A value the owner types in ("your value") replaces the market price for that lot.
// Cards TCGplayer does not list (unlisted.js) are valued at their last Collectr price, also dated.
// The Cardmarket trend price (EUR) is reported next to it and never mixed into USD totals.

export const CONDITIONS = [
  { code: 'NM', label: 'Near Mint' },
  { code: 'LP', label: 'Lightly Played' },
  { code: 'MP', label: 'Moderately Played' },
  { code: 'HP', label: 'Heavily Played' },
  { code: 'DMG', label: 'Damaged' },
];

export const GRADERS = ['PSA', 'BGS', 'CGC', 'TAG', 'ARS', 'Other'];

export function round2(n) {
  return Math.round(n * 100) / 100;
}

/** The market price to value a variant at: today's, else the latest on record. */
export function marketOf(price) {
  if (!price) return null;
  return price.market ?? price.last_market ?? null;
}

/**
 * Value of one copy.
 * basis: 'override' | 'market' | 'last-market' | 'collectr' | 'graded-raw' | 'no-price'
 */
export function unitValue(item, price) {
  if (item.price_override != null) return { value: item.price_override, basis: 'override' };
  const market = marketOf(price);
  if (market == null) return { value: null, basis: 'no-price' };
  if (item.grader) return { value: market, basis: 'graded-raw' };
  if (item.unlisted) return { value: market, basis: 'collectr' };
  return { value: market, basis: price.market != null ? 'market' : 'last-market' };
}

export function valueItem(item, price) {
  const { value, basis } = unitValue(item, price);
  const total = value == null ? null : round2(value * item.quantity);
  const cost = item.purchase_price == null ? null : round2(item.purchase_price * item.quantity);
  const gain = total != null && cost != null ? round2(total - cost) : null;
  const cmUnit = item.cm_trend ?? null;
  return {
    unit_value: value,
    value_basis: basis,
    value_date: basis === 'last-market' || basis === 'collectr' ? price.last_market_date : null,
    total_value: total,
    cost,
    gain,
    cm_unit: cmUnit,
    cm_total: cmUnit == null ? null : round2(cmUnit * item.quantity),
  };
}

/** Totals over already-valued items. Gain is measured only where a purchase price exists. */
export function summarize(valuedItems) {
  let value = 0;
  let cardsValue = 0;
  let sealedValue = 0;
  let cost = 0;
  let gainValue = 0;
  let gainCost = 0;
  let cards = 0;
  let sealed = 0;
  let unpriced = 0;
  let gradedRaw = 0;
  let stale = 0;
  let collectr = 0;
  let cmValue = 0;
  let cmCards = 0;
  for (const it of valuedItems) {
    if (it.total_value != null) {
      value += it.total_value;
      if (it.is_card) cardsValue += it.total_value;
      else sealedValue += it.total_value;
    } else unpriced += it.quantity;
    if (it.value_basis === 'graded-raw') gradedRaw += it.quantity;
    if (it.value_basis === 'last-market') stale += it.quantity;
    if (it.value_basis === 'collectr') collectr += it.quantity;
    if (it.cm_total != null) {
      cmValue += it.cm_total;
      cmCards += it.quantity;
    }
    if (it.cost != null) {
      cost += it.cost;
      if (it.total_value != null) {
        gainValue += it.total_value;
        gainCost += it.cost;
      }
    }
    if (it.is_card) cards += it.quantity;
    else sealed += it.quantity;
  }
  const gain = gainCost > 0 || gainValue > 0 ? round2(gainValue - gainCost) : null;
  return {
    total_value: round2(value),
    cards_value: round2(cardsValue),
    sealed_value: round2(sealedValue),
    cost_basis: round2(cost),
    gain,
    gain_pct: gain != null && gainCost > 0 ? round2((gain / gainCost) * 100) : null,
    cards,
    sealed,
    lots: valuedItems.length,
    unpriced,
    graded_raw: gradedRaw,
    last_market: stale,
    collectr,
    cm_value: round2(cmValue),
    cm_copies: cmCards,
  };
}
