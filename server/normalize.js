// Map TCGplayer records (as republished by TCGCSV) onto this app's rows.

export const GROUP_KINDS = [
  { kind: 'booster', label: 'Booster sets' },
  { kind: 'extra', label: 'Extra boosters' },
  { kind: 'premium', label: 'Premium boosters' },
  { kind: 'starter', label: 'Starter decks' },
  { kind: 'promo', label: 'Promotional cards' },
  { kind: 'event', label: 'Release event cards' },
  { kind: 'other', label: 'Other products' },
  { kind: 'unlisted', label: 'Not on TCGplayer' },
];

/**
 * The group of this app's own that holds cards the owner has and TCGplayer does not list
 * (unlisted.js), priced by Collectr. Its id is far above any TCGplayer group id. If TCGplayer lists
 * such a card after all, the next sync moves it to its TCGplayer group.
 */
export const UNLISTED_GROUP_ID = 10_000_000;

export function groupKind(group) {
  const abbr = (group.abbreviation || '').trim().toUpperCase();
  const name = group.name || '';
  if (/^ST-\d+/.test(abbr) || /^SD\d+/.test(abbr) || /^LT\d+/.test(abbr) || /\bDeck Set\b/i.test(name)) {
    return 'starter';
  }
  if (/\s(RE|PRE|ANN)$/.test(abbr) || /Release Event/i.test(name)) return 'event';
  if (/^OP\d+/.test(abbr) && !/^OP-/.test(abbr)) return 'booster';
  if (/^EB\d+/.test(abbr)) return 'extra';
  if (/^PRB\d+/.test(abbr)) return 'premium';
  if (abbr === 'OP-PR' || /Promotion/i.test(name)) return 'promo';
  return 'other';
}

export function normalizeGroup(g) {
  return {
    group_id: g.groupId,
    name: g.name,
    abbreviation: g.abbreviation ?? null,
    kind: groupKind(g),
    is_supplemental: g.isSupplemental ? 1 : 0,
    published_on: g.publishedOn ?? null,
    modified_on: g.modifiedOn ?? null,
  };
}

function extended(product) {
  const out = {};
  for (const e of product.extendedData || []) out[e.name] = e.value;
  return out;
}

export function normalizeProduct(p) {
  const ext = extended(p);
  const isCard = ext.Number != null || ext.Rarity != null || ext.CardType != null;
  return {
    product_id: p.productId,
    group_id: p.groupId,
    name: p.name,
    clean_name: p.cleanName ?? null,
    number: ext.Number ?? null,
    rarity: ext.Rarity ?? null,
    color: ext.Color ?? null,
    card_type: ext.CardType ?? null,
    cost: ext.Cost ?? null,
    power: ext.Power ?? null,
    counter: ext.Counterplus ?? null,
    life: ext.Life ?? null,
    attribute: ext.Attribute ?? null,
    subtypes: ext.Subtypes ?? null,
    description: ext.Description ? descriptionToText(ext.Description) : null,
    image_url: p.imageUrl ?? null,
    url: p.url ?? null,
    is_card: isCard ? 1 : 0,
    is_presale: p.presaleInfo?.isPresale ? 1 : 0,
    modified_on: p.modifiedOn ?? null,
  };
}

export function normalizePrice(row, priceDate) {
  return {
    product_id: row.productId,
    sub_type: row.subTypeName || 'Normal',
    market: num(row.marketPrice),
    low: num(row.lowPrice),
    mid: num(row.midPrice),
    high: num(row.highPrice),
    direct_low: num(row.directLowPrice),
    price_date: priceDate,
  };
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

// TCGplayer card text is HTML. Keep it as plain text so the UI never renders markup.
export function descriptionToText(html) {
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// TCGCSV publishes "2026-12-03T20:06:15+0000"; price snapshots are keyed by that UTC date.
export function sourceDate(updatedAt) {
  const m = /^(\d{4}-\d{2}-\d{2})T/.exec(String(updatedAt).trim());
  if (m) return m[1];
  const d = new Date(updatedAt);
  if (Number.isNaN(d.getTime())) throw new Error(`Unrecognised TCGCSV timestamp: ${updatedAt}`);
  return d.toISOString().slice(0, 10);
}
