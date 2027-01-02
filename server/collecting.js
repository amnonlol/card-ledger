// What the owner collects, and so keeps. The owner's rules (2026-12-12):
// - every Uta card and every Boa Hancock card, one copy of each version;
// - (2026-12-15) every Koby card, every Nefeltari Vivi card and every DON!! card, one of each too;
// - one Monkey.D.Luffy per product: the Luffy on the product's cover, or the one that stands for it;
// - (2026-12-13) one copy of every alternate-art leader (see isAltLeader). The ones missing from
//   booster sets and starter decks go on the WTB list by themselves (2026-12-15, trade.js).
// Extra copies of a kept card, and every card not collected, are candidates for sale. The owner
// can correct any card both ways (see trade.js): "keep" and "not wanted".
//
// A "product" for the Luffy rule is a TCGplayer group (booster set, deck, release event), or, for
// promotional cards, the product named in the card's name ("Monkey.D.Luffy (Winner Pack Vol. 1)").
// A promo card that names no product is a product of its own.

import { nameTags, productKey } from './names.js';
import { LUFFY_KEEPERS } from './luffy-keepers.js';

/** Uta: "Uta", "Uta (SP)", "Uta - OP01-005 (...)", "DON!! Card (Uta) (Gold)"; not "Haruta". */
export const UTA = /^(?:DON!! Card \(Uta\)|Uta(?=$|[\s(-]))/;
export const HANCOCK = /^(?:DON!! Card \(Boa Hancock\)|Boa Hancock\b)/;
const KOBY = /^(?:DON!! Card \(Koby\)|Koby\b)/;
/** Vivi under her own name ("Nefertari" on Collectr) and as Ms. Wednesday, alone or with Mr.9 or Karoo. */
const VIVI = /^(?:DON!! Card \(Vivi\)|Nefe[lr]tari Vivi\b|(?:Mr\. ?9 & )?Ms\. ?Wednesday\b)/;
/** Leaders and characters named after Luffy, alone or with others ("Luffy & Ace"). */
const LUFFY = /^(?:Monkey\.D\.Luffy|Luffy\b)|&\s*Luffy\b/;
const LUFFY_TYPES = new Set(['Leader', 'Character']);

export const WHO = {
  uta: 'Uta',
  hancock: 'Boa Hancock',
  koby: 'Koby',
  vivi: 'Nefeltari Vivi',
  don: 'DON!!',
  luffy: 'Luffy',
};

/** Collected whole: one copy of every card. Luffy is collected per product instead (luffyKeepers). */
export const EVERY_CARD = new Set(['uta', 'hancock', 'koby', 'vivi', 'don']);

export const isDon = card => card.card_type === 'DON!!' || card.rarity === 'DON!!';

/**
 * 'uta' | 'hancock' | 'koby' | 'vivi' | 'don' (a DON!! card of nobody above) | 'luffy' (any Luffy
 * leader or character, kept or not) | null. Cards only.
 */
export function characterOf(card) {
  if (!card.is_card) return null;
  const name = String(card.name ?? '');
  if (UTA.test(name)) return 'uta';
  if (HANCOCK.test(name)) return 'hancock';
  if (KOBY.test(name)) return 'koby';
  if (VIVI.test(name)) return 'vivi';
  if (isDon(card)) return 'don';
  if (LUFFY.test(name) && LUFFY_TYPES.has(card.card_type)) return 'luffy';
  return null;
}

// Name tags that only say which printing a card is. Matched as whole words, and only when the tag
// does not also name a product ("Winner Pack Vol. 1" and "OP16 Release Event Winner" are products).
const PRINTING =
  /\b(parallel|alternate art|alt art|full art|sp|manga|box topper|dash pack|foil|textured|gold|silver|pandaman art|winner|judge|finalist|serial|reprint|oversized|jumbo|wanted poster|tr|signature|heroine leader)\b/i;
const NAMES_PRODUCT =
  /\b(packs?|sets?|collection|cup|regionals?|championship|tournament|promo|edition|box|kit|event|anniversary|party|battle|day|film|campaign|binder|tin|trophy|convention|coliseum|demo|season|cs ?\d+|\d{4}|vol\.?|place|expo|con|fest)\b/i;
export const isCardNumber = tag => /^\d+$/.test(tag) || /^[A-Z]+\d*-\d+$/i.test(tag);
// "X Winner", "X Finalist Ver.": the same promo as X, in its prize version.
const ROLE_SUFFIX = /\s+(winner|finalist|participant|participation)(\s+ver\.?)?$/i;

/** The product a promo card names, or null: "Winner Pack Vol. 1", "OP16 Release Event". */
export function promoSource(name) {
  const tags = nameTags(name).filter(t => t && !isCardNumber(t) && (NAMES_PRODUCT.test(t) || !PRINTING.test(t)));
  const source = tags.findLast(t => NAMES_PRODUCT.test(t)) ?? tags.at(-1);
  return source ? source.replace(ROLE_SUFFIX, '').trim() : null;
}

/**
 * The product a card belongs to for the Luffy rule: { key, label }.
 * `card` needs product_id, name, group_id, kind (group kind), set_name.
 */
export function luffyProductOf(card) {
  if (!['promo', 'other', 'unlisted'].includes(card.kind)) return { key: `g${card.group_id}`, label: card.set_name };
  const source = promoSource(card.name);
  if (!source) return { key: `p${card.product_id}`, label: card.name };
  return { key: `t:${productKey(source)}`, label: source };
}

/** Card number, or the product id for unnumbered cards, so every card has one. */
export const numberKey = card => card.number || `#${card.product_id}`;

const RARITY_RANK = ['L', 'SEC', 'SP', 'SR', 'TR', 'R', 'PR', 'UC', 'C'];
const rarityRank = r => {
  const i = RARITY_RANK.indexOf(r);
  return i < 0 ? RARITY_RANK.length : i;
};
const isPrinting = name => nameTags(name).some(t => PRINTING.test(t) && !NAMES_PRODUCT.test(t));
// Reissues in a later set ("(Reprint)", "(Jolly Roger Foil)", "(Pirate Foil)") are printings, but not
// the special version a collector goes after.
const REISSUE = /\b(reprint|foil)\b/i;
/**
 * Any version tag at all, even one that also names a product ("Dash Pack", "Winner Pack Vol. 1"),
 * or a prize tag in square brackets ("[Winner]", "[Finalist]"; "[Participant]" is the ordinary
 * printing): not a card's plain print.
 */
export const hasVersionTag = name =>
  nameTags(name).some(t => !isCardNumber(t) && PRINTING.test(t)) || /\[(winner|finalist|judge|top\b[^\]]*|champion[^\]]*)\]/i.test(String(name));
/** An alternate art, parallel, SP, manga... of a card: not the base print and not a plain reissue. */
export const isSpecialVersion = name => nameTags(name).some(t => PRINTING.test(t) && !NAMES_PRODUCT.test(t) && !REISSUE.test(t));

/**
 * Sets whose alternate-art leaders go on the WTB list by themselves when missing: every booster
 * (OP, extra boosters, premium boosters) and starter deck.
 */
export const ALT_LEADER_SETS = new Set(['booster', 'extra', 'premium', 'starter']);

/** Set codes of a group abbreviation: "OP14-EB04" -> OP14, EB04; "ST-01" -> ST01; "OP09 ANN" -> OP09. */
export function setCodes(abbr) {
  const a = String(abbr ?? '').toUpperCase().split(/\s/)[0];
  return /^ST-\d+$/.test(a) ? [a.replace('-', '')] : a.split('-');
}
/** 1 when the card's number belongs to its own set (OP05-119 in OP05), 0 for a reprint of an older number. */
const isNative = card => (setCodes(card.set_abbr).includes(String(card.number ?? '').split('-')[0].toUpperCase()) ? 1 : 0);

/**
 * An alternate-art leader: a leader in a special version (alternate art, parallel, SP, manga...), or
 * a promo-set printing of a set's leader with new art ("Shanks (English Version 2nd Anniversary
 * Set)", "Kaido (Premium Card Collection -Leader Collection-)"). The owner keeps one of each
 * (2026-12-13). Base leaders, deck reprints and promo leaders with their own P- number are not.
 */
export function isAltLeader(card) {
  if (!card.is_card || card.card_type !== 'Leader') return false;
  if (isSpecialVersion(card.name)) return true;
  const number = String(card.number ?? '');
  return ['promo', 'event', 'other'].includes(card.kind) && /^[A-Z]+\d+-\d+$/.test(number) && !isNative(card);
}
// The version a collector goes for when the cover Luffy is missing: an alternate art or parallel,
// not the chase versions (manga, SP, gold, wanted poster, serial...).
const TARGET = /\b(alternate art|alt art|parallel|full art)\b/i;
const CHASE = /\b(manga|sp|super|gold|wanted poster|serial|signature|red|jumbo|oversized|tr|textured)\b/i;

/**
 * For each product with Luffy cards: which card number is its Luffy, and which version to look
 * for when none is owned. `cards` are every Luffy card in the catalog with `owned` copies,
 * `price`, and the luffyProductOf fields. `curated` maps product keys to { number, why, target_id? }
 * (luffy-keepers.js). Returns Map key -> {
 *   key, label, kind, number, why, curated, target_id, version_ids, cards (all Luffy cards of the product) }.
 */
export function luffyKeepers(cards, curated = LUFFY_KEEPERS) {
  const products = new Map();
  for (const c of cards) {
    const { key, label } = luffyProductOf(c);
    const p = products.get(key) ?? products.set(key, { key, label, kind: c.kind, cards: [] }).get(key);
    p.cards.push(c);
  }
  for (const p of products.values()) {
    const numbers = [...new Set(p.cards.map(numberKey))];
    const pick = curated[p.key] && numbers.includes(curated[p.key].number) ? curated[p.key] : null;
    let number = null;
    let why = '';
    if (pick) {
      number = pick.number;
      why = pick.why;
    } else if (numbers.length === 1) {
      number = numbers[0];
      why = 'the only Luffy in this product';
    } else {
      const leader = p.kind === 'starter' && p.cards.find(c => c.card_type === 'Leader');
      // A version beyond the base print that the owner went and got points at the one they keep;
      // of the set's own numbers first (an alternate art of a reprinted ST01-012 says less).
      const ownedNumbers = test => [...new Set(p.cards.filter(c => c.owned > 0 && test(c)).map(numberKey))];
      const special = ownedNumbers(c => isSpecialVersion(c.name));
      const nativeSpecial = ownedNumbers(c => isSpecialVersion(c.name) && isNative(c));
      const anyOwned = ownedNumbers(() => true);
      const copies = new Map();
      for (const c of p.cards) copies.set(numberKey(c), (copies.get(numberKey(c)) ?? 0) + c.owned);
      if (leader) {
        number = numberKey(leader);
        why = "the deck's leader, on its cover";
      } else if (nativeSpecial.length === 1 || special.length === 1) {
        number = nativeSpecial.length === 1 ? nativeSpecial[0] : special[0];
        why = 'the one you own a special version of';
      } else if (anyOwned.length === 1) {
        number = anyOwned[0];
        why = 'the only one you own';
      } else {
        // The set's own cards before reprints of older numbers (an SP or wanted poster of ST01-012),
        // then rarity, then the one you hold most of, then price.
        const best = [...p.cards].sort(
          (a, b) =>
            isNative(b) - isNative(a) ||
            rarityRank(a.rarity) - rarityRank(b.rarity) ||
            copies.get(numberKey(b)) - copies.get(numberKey(a)) ||
            (b.price ?? -1) - (a.price ?? -1),
        )[0];
        number = numberKey(best);
        why = 'its highest-rarity Luffy (best guess)';
      }
    }
    const versions = p.cards.filter(c => numberKey(c) === number);
    const cheapest = list => [...list].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))[0];
    const target =
      (pick?.target_id && versions.find(c => c.product_id === pick.target_id)) ||
      cheapest(versions.filter(c => TARGET.test(c.name) && !CHASE.test(nameTags(c.name).join(' ')) && c.price != null)) ||
      cheapest(versions.filter(c => !isPrinting(c.name) && c.price != null)) ||
      cheapest(versions.filter(c => c.price != null)) ||
      versions[0];
    Object.assign(p, { number, why, curated: !!pick, target_id: target.product_id, version_ids: versions.map(c => c.product_id) });
  }
  return products;
}

/**
 * Whether you have a product's Luffy: its version to look for, or any special version of it
 * (alternate art, parallel...). Base prints from opening boxes don't count when a special exists:
 * the collection shows one special Luffy kept per set. Returns 'yes' | 'base' (only base prints) | 'no'.
 */
export function hasLuffy(p) {
  const owned = p.cards.filter(c => numberKey(c) === p.number && c.owned > 0);
  if (owned.some(c => c.product_id === p.target_id || isSpecialVersion(c.name))) return 'yes';
  return owned.length ? 'base' : 'no';
}
