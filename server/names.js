// Reading TCGplayer product names. Card names carry tags in parentheses: the product they come
// from ("Ain (Premium Card Collection -Best Selection Vol. 3-)"), the version ("(Parallel)") or a
// plain disambiguator ("(001)", "(Daz.Bonez)").

// Name tags that mark another printing of a card. Other tags only tell cards apart.
const VARIANT_TAG = /\b(parallel|alternate art|alt art|full art|sp|manga|box topper|dash pack|foil|textured|gold|silver|pandaman art|winner|judge|finalist|serial)\b/i;

/** "X Display", "X Case", "X Display Case (Retail)": [whole, X, container, trailing tag]. */
export const CONTAINER = /^(.*?)\s+(Display Case|Display|Case)(\s*\([^()]*\))?\s*$/i;

/** The person in "Tin Pack Set Vol. 2 -Sabo-": [segment, name]. */
export const PERSON = /\s-([^-()]+)-(?=\s|$)/;

/** "(001) (Parallel)" -> ['001', 'Parallel'] */
export function nameTags(name) {
  return [...String(name).matchAll(/\(([^()]*)\)/g)].map(m => m[1].trim());
}

export function isVariantTag(tag) {
  return VARIANT_TAG.test(tag);
}

export function isAlternateVersion(name) {
  return nameTags(name).some(isVariantTag);
}

/** Product names and the tags on card names, reduced to compare equal: "Illustration Box Vol.10". */
export function productKey(name) {
  return String(name)
    .toLowerCase()
    .replace(/^one piece card game:?\s*/, '')
    .replace(/^one piece\s+/, '')
    .replace(/\s*\((sealed promotional bundle|bundle|retail box version)\)\s*$/, '')
    .replace(/[^a-z0-9]+/g, '');
}
