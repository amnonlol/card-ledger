// Pictures of a card list for sharing (WhatsApp): card images in a grid with how many copies and
// the TCGplayer market price, a total at the bottom. Drawn on a canvas from same-origin images
// (/api/image), so it can be saved, copied or shared as PNG.
//
// WhatsApp shrinks a photo to about 1,600 px on its long side (unless sent in HD or as a
// document). The sheet is 1,080 px wide, 4 cards a row: 3 rows (12 cards, about 1,750 px) are barely
// shrunk, 4 rows still read; a taller picture is too big and is better split into several.

import { api } from './api.js';
import { nis, shekelRateNote } from './util.js';

const W = 1080;
const PAD = 32;
const GAP = 16;
const COLS = 4;
const TILE_W = Math.floor((W - PAD * 2 - GAP * (COLS - 1)) / COLS);
const IMG_H = Math.round((TILE_W * 7) / 5);
const NAME_LINE = 23;
const TEXT_H = 118;
// "×5 = $1,499.45" under the price, when a card has more than one copy.
const TOTAL_LINE = 24;
const HEAD_H = 112;
const FOOT_H = 92;

/** Pictures taller than this are hard to read once WhatsApp has shrunk them. */
export const MAX_PICTURE_HEIGHT = 2200;
/** Default size of each picture when a list is split: 3 rows, barely shrunk by WhatsApp. */
export const CARDS_PER_PICTURE = 12;
export const PICTURE_WIDTH = W;

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const C = {
  page: '#ffffff',
  tile: '#f2f2ef',
  text: '#191919',
  muted: '#5f5f5f',
  accent: '#1d5fbf',
  badge: '#191919',
  badgeText: '#ffffff',
  rule: '#e3e3df',
};

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = n => (n == null ? 'No price' : usd.format(n));
const withShekels = n => (nis(n) ? `${money(n)} (${nis(n)})` : money(n));

/**
 * A dollar amount in shekels, in grey, at (x, y) if it fits `room`: at the first of `sizes` (px) where
 * it fits, else in whole shekels at the last. Draws nothing without a rate or room. Returns its width.
 */
function drawShekels(ctx, usdAmount, x, y, room, sizes) {
  const tries = [...sizes.map(size => [size, nis(usdAmount)]), [sizes.at(-1), nis(usdAmount, { whole: true })]];
  for (const [size, text] of tries) {
    if (!text) return 0;
    ctx.font = `500 ${size}px ${FONT}`;
    const w = ctx.measureText(text).width;
    if (w <= room) {
      ctx.fillStyle = C.muted;
      ctx.fillText(text, x, y);
      return w;
    }
  }
  return 0;
}

const tileHeight = withTotals => IMG_H + TEXT_H + (withTotals ? TOTAL_LINE : 0);

/** Height in px of a picture holding `count` cards; `withTotals` adds each card's "×N = $" line. */
export function pictureHeight(count, withTotals = false) {
  const rows = Math.max(1, Math.ceil(count / COLS));
  return PAD + HEAD_H + rows * tileHeight(withTotals) + (rows - 1) * GAP + 20 + FOOT_H + PAD;
}

/** Whether a picture of `items` shows a "×N = $" line under each price. */
export const hasTotals = (items, { showQty = true, showPrices = true } = {}) =>
  showQty && showPrices && items.some(it => it.quantity > 1 && it.price != null);

/** Height in px of the picture drawPicture makes of `items`. */
export const pictureSize = (items, opts) => pictureHeight(items.length, hasTotals(items, opts));

/** Most expensive first (price each); cards without a price last; ties by name. A new array. */
export function byPriceDesc(items) {
  return [...items].sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || String(a.name).localeCompare(String(b.name)));
}

/** Split items into pictures of at most `perPicture` cards (all in one when perPicture is 0). */
export function splitItems(items, perPicture) {
  if (!perPicture || items.length <= perPicture) return [items];
  // Even parts: 17 cards in pictures of 16 become 9 + 8, not 16 + 1.
  const parts = Math.ceil(items.length / perPicture);
  const size = Math.ceil(items.length / parts);
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Loads card images once per page visit; resolves to an <img> or null. */
export function imageLoader(size = 400) {
  const cache = new Map();
  return productId => {
    if (!cache.has(productId)) {
      cache.set(
        productId,
        new Promise(resolve => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          // A string on the PC; a Promise in the web copy, which decrypts the image first.
          Promise.resolve(api.imageUrl(productId, size)).then(
            src => (src ? (img.src = src) : resolve(null)),
            () => resolve(null),
          );
        }),
      );
    }
    return cache.get(productId);
  };
}

/** Load many images, a few at a time; `onProgress(done, total)`. */
export async function preload(load, ids, onProgress = () => {}) {
  const unique = [...new Set(ids)];
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const id = unique[next++];
      await load(id);
      onProgress(++done, unique.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, unique.length) }, worker));
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Cut `s` with "…" until it fits `maxWidth`. */
function ellipsize(ctx, s, maxWidth) {
  if (ctx.measureText(s).width <= maxWidth) return s;
  let t = s;
  while (t.length > 1 && ctx.measureText(`${t.trimEnd()}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Lines of `text` that fit `maxWidth`, at most `maxLines`; text that does not fit ends in "…". */
export function wrap(ctx, text, maxWidth, maxLines) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const tryLine = line ? `${line} ${word}` : word;
    if (!line || ctx.measureText(tryLine).width <= maxWidth) line = tryLine;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) lines.splice(maxLines - 1, lines.length, lines.slice(maxLines - 1).join(' '));
  return lines.map(l => ellipsize(ctx, l, maxWidth));
}

/** The name for the picture: the card number is on the next line, so "(119)" or " - OP07-109" is left out. */
export function displayName(name) {
  return String(name ?? '')
    .replace(/\s+-\s+[A-Z]+\d*-\d+\b/g, '')
    .replace(/\s*\((?:\d{3}|[A-Z]+\d*-\d+)\)/g, '')
    .trim();
}

function drawImageCover(ctx, img, x, y, w, h) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

/** Whole image inside the box (sealed products are not card-shaped). */
function drawImageContain(ctx, img, x, y, w, h, pad = 10) {
  const scale = Math.min((w - pad * 2) / img.naturalWidth, (h - pad * 2) / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/**
 * Draw one picture. `items`: [{ product_id, name, number, rarity, set_abbr, sub_type, price, quantity }].
 * Options: title, subtitle, showQty, showPrices, part ({ index, count }), grandTotal ({ cards, copies, value }).
 * Returns a canvas.
 */
export async function drawPicture(items, { title, subtitle, dateLabel, showQty = true, showPrices = true, part = null, grandTotal = null, load }) {
  const withTotals = hasTotals(items, { showQty, showPrices });
  const tileH = tileHeight(withTotals);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = pictureHeight(items.length, withTotals);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'alphabetic';

  // Header: title, part, date; subtitle. The title gives way (smaller, then cut) to the labels
  // beside it, so "1 / 3" stays readable.
  const partLabel = part && part.count > 1 ? `${part.index} / ${part.count}` : '';
  ctx.font = `700 24px ${FONT}`;
  const partW = partLabel ? ctx.measureText(partLabel).width + 16 : 0;
  ctx.font = `500 20px ${FONT}`;
  const dateW = dateLabel ? ctx.measureText(dateLabel).width + 24 : 0;
  const titleRoom = W - PAD * 2 - partW - dateW;
  let size = 46;
  ctx.font = `800 ${size}px ${FONT}`;
  while (size > 30 && ctx.measureText(title).width > titleRoom) ctx.font = `800 ${(size -= 2)}px ${FONT}`;
  const shownTitle = ellipsize(ctx, title, titleRoom);
  ctx.fillStyle = C.text;
  ctx.fillText(shownTitle, PAD, PAD + 46);
  const titleW = ctx.measureText(shownTitle).width;
  if (partLabel) {
    ctx.fillStyle = C.accent;
    ctx.font = `700 24px ${FONT}`;
    ctx.fillText(partLabel, PAD + titleW + 16, PAD + 44);
  }
  if (dateLabel) {
    ctx.fillStyle = C.muted;
    ctx.font = `500 20px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(dateLabel, W - PAD, PAD + 42);
    ctx.textAlign = 'left';
  }
  if (subtitle) {
    ctx.fillStyle = C.muted;
    ctx.font = `500 21px ${FONT}`;
    ctx.fillText(wrap(ctx, subtitle, W - PAD * 2, 1)[0] ?? '', PAD, PAD + 84);
  }

  const images = await Promise.all(items.map(it => load(it.product_id)));
  const top = PAD + HEAD_H;
  const rowCount = Math.ceil(items.length / COLS);
  items.forEach((it, i) => {
    const row = Math.floor(i / COLS);
    const inRow = row === rowCount - 1 ? items.length - row * COLS : COLS;
    // A short last row is centred.
    const offset = ((COLS - inRow) * (TILE_W + GAP)) / 2;
    const x = PAD + offset + (i % COLS) * (TILE_W + GAP);
    const y = top + row * (tileH + GAP);

    ctx.fillStyle = C.tile;
    roundRect(ctx, x, y, TILE_W, tileH, 14);
    ctx.fill();

    ctx.save();
    roundRect(ctx, x, y, TILE_W, IMG_H, 14);
    ctx.clip();
    if (images[i] && it.is_card === false) drawImageContain(ctx, images[i], x, y, TILE_W, IMG_H);
    else if (images[i]) drawImageCover(ctx, images[i], x, y, TILE_W, IMG_H);
    else {
      ctx.fillStyle = C.rule;
      ctx.fillRect(x, y, TILE_W, IMG_H);
      ctx.fillStyle = C.muted;
      ctx.font = `600 20px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('No image', x + TILE_W / 2, y + IMG_H / 2);
      ctx.textAlign = 'left';
    }
    ctx.restore();

    if (showQty) {
      const label = `×${it.quantity}`;
      ctx.font = `800 30px ${FONT}`;
      const bw = ctx.measureText(label).width + 24;
      ctx.fillStyle = C.badge;
      roundRect(ctx, x + 10, y + 10, bw, 44, 22);
      ctx.fill();
      ctx.fillStyle = C.badgeText;
      ctx.fillText(label, x + 22, y + 43);
    }

    const tx = x + 12;
    const tw = TILE_W - 24;
    let ty = y + IMG_H + 28;
    ctx.fillStyle = C.text;
    ctx.font = `700 19px ${FONT}`;
    // Two lines: the version ("(Alternate Art)", "(Winner Pack Vol. 1)") matters to a buyer.
    const nameLines = wrap(ctx, displayName(it.name), tw, 2);
    nameLines.forEach((l, n) => ctx.fillText(l, tx, ty + n * NAME_LINE));
    ty += NAME_LINE * 2 + 1;
    ctx.fillStyle = C.muted;
    ctx.font = `500 16px ${FONT}`;
    const meta = [it.number, it.rarity, it.set_abbr, it.sub_type && it.sub_type !== 'Normal' ? it.sub_type : null].filter(Boolean).join(' · ');
    ctx.fillText(wrap(ctx, meta, tw, 1)[0] ?? '', tx, ty);
    if (showPrices) {
      ty += 30;
      ctx.fillStyle = C.text;
      ctx.font = `800 23px ${FONT}`;
      const price = money(it.price);
      ctx.fillText(price, tx, ty);
      // Shekels beside the dollars, then "each" if there is room.
      let pw = ctx.measureText(price).width;
      if (it.price != null) {
        const sw = drawShekels(ctx, it.price, tx + pw + 8, ty, tw - pw - 8, [17, 15]);
        if (sw) pw += 8 + sw;
      }
      if (showQty && it.quantity > 1 && it.price != null) {
        ctx.fillStyle = C.muted;
        ctx.font = `500 17px ${FONT}`;
        if (pw + 8 + ctx.measureText('each').width <= tw) ctx.fillText('each', tx + pw + 8, ty);
        // The line total gets a line of its own, so large amounts are never cut.
        ctx.fillStyle = C.text;
        ctx.font = `600 18px ${FONT}`;
        const line = ellipsize(ctx, `×${it.quantity} = ${money(it.price * it.quantity)}`, tw);
        ctx.fillText(line, tx, ty + TOTAL_LINE);
        const lw = ctx.measureText(line).width;
        drawShekels(ctx, it.price * it.quantity, tx + lw + 8, ty + TOTAL_LINE, tw - lw - 8, [16, 14]);
      }
    }
  });

  // Footer: total for this picture, and for all of them when split.
  const fy = canvas.height - PAD - FOOT_H;
  ctx.fillStyle = C.rule;
  ctx.fillRect(PAD, fy, W - PAD * 2, 2);
  const copies = items.reduce((s, it) => s + (showQty ? it.quantity : 1), 0);
  const value = items.reduce((s, it) => s + (it.price ?? 0) * (showQty ? it.quantity : 1), 0);
  // Cards TCGplayer does not list are priced by Collectr: the picture must not call that TCGplayer's.
  const atCollectr = items.reduce((s, it) => s + (it.unlisted && it.price != null ? (showQty ? it.quantity : 1) : 0), 0);
  ctx.fillStyle = C.text;
  ctx.font = `800 30px ${FONT}`;
  const left = showPrices ? `Total ${money(value)}` : `${copies} card${copies === 1 ? '' : 's'}`;
  ctx.fillText(left, PAD, fy + 46);
  const leftW = ctx.measureText(left).width;
  ctx.fillStyle = C.muted;
  ctx.font = `500 19px ${FONT}`;
  const right = showPrices ? `${copies} card${copies === 1 ? '' : 's'} at TCGplayer market${atCollectr ? ` (${atCollectr} at Collectr's price)` : ''}` : '';
  const rightW = ctx.measureText(right).width;
  ctx.textAlign = 'right';
  ctx.fillText(right, W - PAD, fy + 44);
  ctx.textAlign = 'left';
  if (showPrices) drawShekels(ctx, value, PAD + leftW + 12, fy + 46, W - PAD * 2 - leftW - 12 - rightW - 24, [22, 18]);
  // Where the shekels come from, under the line on the right.
  const rate = showPrices ? shekelRateNote() : '';
  if (rate) {
    ctx.fillStyle = C.muted;
    ctx.font = `500 16px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(`₪ at ${rate}`, W - PAD, fy + 76);
    ctx.textAlign = 'left';
  }
  ctx.fillStyle = C.muted;
  ctx.font = `500 19px ${FONT}`;
  if (grandTotal && part && part.count > 1) {
    ctx.fillText(
      showPrices
        ? `All ${part.count} pictures: ${grandTotal.copies} cards, ${withShekels(grandTotal.value)}`
        : `All ${part.count} pictures: ${grandTotal.copies} cards`,
      PAD,
      fy + 78,
    );
  }
  return canvas;
}

export function canvasBlob(canvas, type = 'image/png', quality = undefined) {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not make the picture'))), type, quality),
  );
}

/** A PDF text string: UTF-16BE in hex with a byte-order mark, so any title survives. */
function pdfText(s) {
  let hex = 'FEFF';
  for (const ch of String(s)) {
    const code = ch.codePointAt(0);
    const units = code > 0xffff ? [0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff)] : [code];
    for (const u of units) hex += u.toString(16).padStart(4, '0').toUpperCase();
  }
  return `<${hex}>`;
}

/**
 * A PDF with one picture per page. `pages`: [{ jpeg: Uint8Array, width, height }] (pixels). Each
 * page is 540 pt (7.5 in) wide, as tall as its picture's proportions; the JPEG is embedded as is.
 * Returns a Blob (application/pdf).
 */
export function pdfFromJpegs(pages, { title = '' } = {}) {
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let offset = 0;
  const push = data => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    offset += bytes.length;
  };
  const object = (n, ...parts) => {
    offsets[n] = offset;
    push(`${n} 0 obj\n`);
    parts.forEach(push);
    push('\nendobj\n');
  };

  // Objects: 1 catalog, 2 page tree, 3 document info, then per page: page, contents, image.
  const pageIds = pages.map((_, i) => 4 + i * 3);
  push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // %PDF-1.4, binary marker
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  object(3, `<< /Title ${pdfText(title)} /Producer ${pdfText('Card Ledger')} >>`);
  pages.forEach((p, i) => {
    const [pageId, contentId, imageId] = [pageIds[i], pageIds[i] + 1, pageIds[i] + 2];
    const w = 540;
    const h = Math.round((p.height * w * 100) / p.width) / 100;
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    object(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    object(contentId, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(
      imageId,
      `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`,
      p.jpeg,
      '\nendstream',
    );
  });
  const size = 4 + pages.length * 3;
  const xref = offset;
  push(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let n = 1; n < size; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
