// Small shared helpers for the views.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape any value for use in HTML text or a quoted attribute. */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ESCAPES[c]);
}

/** Tagged template that escapes every interpolation unless it is wrapped with raw(). */
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    out += renderValue(v) + strings[i + 1];
  });
  return new Raw(out);
}

class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}

export function raw(s) {
  return new Raw(String(s));
}

function renderValue(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderValue).join('');
  if (v === false || v == null) return '';
  return esc(v);
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usdCompact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
const usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function money(n, { compact = false, whole = false } = {}) {
  if (n == null || Number.isNaN(n)) return '—';
  if (whole) return usdWhole.format(n);
  return compact && Math.abs(n) >= 10000 ? usdCompact.format(n) : usd.format(n);
}

// Cardmarket prices are euros; shown with the euro sign so they never read as dollars.
const eurFmt = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
const eurWhole = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

export function eur(n, { whole = false } = {}) {
  if (n == null || Number.isNaN(n)) return '—';
  return whole ? eurWhole.format(n) : eurFmt.format(n);
}

/** An ECB euro rate as dollars per euro, to the 4 decimals the ECB publishes: "$1.0801". */
export function usdPerEur(fx) {
  return fx?.usd_per_eur > 0 ? `$${fx.usd_per_eur.toFixed(4)}` : '—';
}

// Dollar prices shown in shekels too, at the latest rate the app has (set from /api/status).
const nisFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'ILS' });
const nisWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 });
let shekel = null;

/** `rate`: { date, ils_per_usd }, or null while there is none. */
export function setShekelRate(rate) {
  shekel = rate?.ils_per_usd > 0 ? rate : null;
}

/** A dollar amount in shekels, "₪4,512.67" ("₪4,513" `whole`); '' without an amount or a rate. */
export function nis(usdAmount, { whole = false } = {}) {
  if (usdAmount == null || Number.isNaN(usdAmount) || !shekel) return '';
  return (whole ? nisWhole : nisFmt).format(usdAmount * shekel.ils_per_usd);
}

/** Where the shekel amounts come from: "$1 = ₪3.3787, ECB rates of Dec 16, 2026"; '' without a rate. */
export function shekelRateNote() {
  return shekel ? `$1 = ₪${shekel.ils_per_usd.toFixed(4)}, ECB rates of ${fmtDate(shekel.date)}` : '';
}

/** "Nov 12" style short date for "as of" labels. */
export function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function pct(n) {
  if (n == null || Number.isNaN(n)) return '';
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(Math.abs(n) >= 100 ? 0 : 1)}%`;
}

/** A gain/loss figure that never relies on color alone: arrow + sign + value. */
export function delta(amount, percent, { suffix = '' } = {}) {
  if (amount == null || Number.isNaN(amount)) return html`<span class="delta flat" title="No earlier price yet">—</span>`;
  const rounded = Math.round(amount * 100) / 100;
  if (rounded === 0) return html`<span class="delta flat">Unchanged${suffix}</span>`;
  const up = rounded > 0;
  const text = `${up ? '+' : '−'}${usd.format(Math.abs(rounded))}${percent != null ? ` (${pct(percent)})` : ''}${suffix}`;
  return html`<span class="delta ${up ? 'up' : 'down'}"><span aria-hidden="true">${up ? '▲' : '▼'}</span> ${text}</span>`;
}

// ---------- hiding what the collection is worth ----------
// Like Collectr's eye button: totals, what was paid and gains turn into dots; card counts and the
// market price of a single card stay. Remembered on this device, like the theme.

const HIDE_VALUES = 'hideValues';

export const valuesHidden = () => globalThis.localStorage?.getItem(HIDE_VALUES) === '1';

export function setValuesHidden(on) {
  if (on) localStorage.setItem(HIDE_VALUES, '1');
  else localStorage.removeItem(HIDE_VALUES);
}

export const HIDDEN_VALUE = '•••••';

/** An amount that says what the collection is worth or cost: itself, or dots while values are hidden. */
export function mine(amount) {
  return valuesHidden() ? html`<span class="masked" role="img" aria-label="hidden">${HIDDEN_VALUE}</span>` : amount;
}

/**
 * A dollar amount in shekels, small and grey, to go right after the dollars; '' without an amount or
 * a rate. `own`: the amount says what the collection is worth, so it is left out while values are hidden.
 */
export function inShekels(usdAmount, { own = false, whole = false } = {}) {
  const text = own && valuesHidden() ? '' : nis(usdAmount, { whole });
  return text ? html`<span class="price-other" title="In shekels: ${shekelRateNote()}">${text}</span>` : '';
}

/** Both currencies for a line of plain text: "$5.80 (₪19.60)"; only dollars without a rate. */
export function moneyAndNis(usdAmount, { whole = false } = {}) {
  const shekels = nis(usdAmount, { whole });
  return shekels ? `${money(usdAmount, { whole })} (${shekels})` : money(usdAmount, { whole });
}

/** The tooltip of a card's price. */
export function priceTitle(it) {
  if (it.unlisted) return `Collectr's price${it.price_as_of ? ` of ${it.price_as_of}` : ''}: TCGplayer does not list this card`;
  return `TCGplayer market price${it.price_as_of ? `, last recorded ${it.price_as_of}` : ''}`;
}

/** The small date beside a price that is not today's TCGplayer market price. */
export function priceDateNote(it) {
  if (!it.price_as_of) return '';
  return it.unlisted
    ? html`<span class="as-of" title="${priceTitle(it)}">Collectr, ${shortDate(it.price_as_of)}</span>`
    : html`<span class="as-of" title="No market price today; last market price on record">${shortDate(it.price_as_of)}</span>`;
}

const dateFmt = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const shortDateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function fmtDate(iso, { short = false } = {}) {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (short ? shortDateFmt : dateFmt).format(d);
}

export function timeAgo(iso) {
  if (!iso) return 'never';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/**
 * TCGplayer serves larger renditions for most products but not all. When one fails, retry
 * the original 200px image once, then show a placeholder instead of a broken image.
 */
export function handleImageErrors(root = document) {
  root.addEventListener(
    'error',
    e => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const original = img.src.replace(/_(\d+w|in_1000x1000)\.jpg$/, '_200w.jpg').replace(/\?optimizer=.*$/, '');
      if (original !== img.src && !img.dataset.retried) {
        img.dataset.retried = '1';
        img.src = original;
        return;
      }
      const placeholder = document.createElement('span');
      placeholder.className = 'noimg';
      placeholder.textContent = 'No image';
      img.replaceWith(placeholder);
    },
    true,
  );
}

/** TCGplayer CDN images come as ..._200w.jpg; other sizes use the same product id. Collectr's host scales on request. */
export function imageUrl(url, size = 400) {
  if (!url) return '';
  if (url.startsWith('https://public.getcollectr.com/')) return `${url}?optimizer=image&format=webp&width=${size === 'large' ? 1000 : size}`;
  if (size === 'large') return url.replace(/_200w\.jpg$/, '_in_1000x1000.jpg');
  return url.replace(/_200w\.jpg$/, `_${size}w.jpg`);
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function qs(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, v);
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

let toastTimer;
/** A short message at the bottom of the page. `action` ({ label, onClick }) adds a button, e.g. Undo. */
export function toast(message, kind = 'info', { action = null } = {}) {
  const el = document.getElementById('toast');
  const hide = () => {
    el.className = 'toast';
    el.inert = true;
  };
  el.textContent = message;
  el.className = `toast show ${kind}${action ? ' has-action' : ''}`;
  el.inert = false;
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      clearTimeout(toastTimer);
      hide();
      action.onClick();
    }, { once: true });
    el.append(' ', button);
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, action ? 10000 : kind === 'error' ? 6000 : 3000);
}

export const COLOR_SWATCH = {
  Red: '#d63a3a',
  Green: '#2f9e57',
  Blue: '#2f6fd6',
  Purple: '#8a4fd1',
  Black: '#3b3b3b',
  Yellow: '#e3b21c',
};
