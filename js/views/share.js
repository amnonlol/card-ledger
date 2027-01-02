// The pictures of a card list: the dialog behind WTS "Finalize" and WTB "Picture" (preview, split
// for WhatsApp, download, copy, share, PDF), and the WTS page's direct "Export PDF".
import {
  byPriceDesc, canvasBlob, CARDS_PER_PICTURE, drawPicture, imageLoader, MAX_PICTURE_HEIGHT, PICTURE_WIDTH, pdfFromJpegs, pictureSize, preload,
  splitItems,
} from '../render.js';
import { fmtDate, html, moneyAndNis, raw, toast } from '../util.js';

const SPLIT_SIZES = [8, 12, 16, 20, 24];

/** Today on the owner's clock, YYYY-MM-DD (toISOString would give the UTC date, a day off near midnight). */
const localToday = () => new Date().toLocaleDateString('en-CA');
const copiesOf = (list, showQty) => list.reduce((s, it) => s + (showQty ? it.quantity : 1), 0);
const valueOf = (list, showQty) => list.reduce((s, it) => s + (it.price ?? 0) * (showQty ? it.quantity : 1), 0);

/** The default split: one picture, unless that is too tall for WhatsApp; then pictures of 12. */
const defaultPerPicture = (items, showQty) => (pictureSize(items, { showQty }) > MAX_PICTURE_HEIGHT ? CARDS_PER_PICTURE : 0);

/**
 * Draw the pictures of `items` (already in order), `per` cards each (0: one picture). Returns
 * [{ blob (PNG), name, count, value, size }], or null when `cancelled()` turns true on the way.
 */
async function makePictures({ kind, items, priceDate, showQty, title, subtitle, showPrices, per, load, onProgress, cancelled = () => false }) {
  const groups = splitItems(items, per);
  await preload(load, items.map(it => it.product_id), onProgress);
  const today = localToday();
  const fileStem = `${kind.toLowerCase()}-${today}`;
  const dateLabel = `TCGplayer market · ${fmtDate(priceDate) === '—' ? fmtDate(today) : fmtDate(priceDate)}`;
  const grandTotal = { copies: copiesOf(items, showQty), value: valueOf(items, showQty) };
  const made = [];
  for (let i = 0; i < groups.length; i++) {
    const canvas = await drawPicture(groups[i], {
      title: title || kind,
      subtitle,
      dateLabel,
      showQty,
      showPrices,
      part: { index: i + 1, count: groups.length },
      grandTotal,
      load,
    });
    const blob = await canvasBlob(canvas);
    if (cancelled()) return null;
    made.push({
      blob,
      name: groups.length > 1 ? `${fileStem}-${i + 1}-of-${groups.length}.png` : `${fileStem}.png`,
      count: copiesOf(groups[i], showQty),
      value: valueOf(groups[i], showQty),
      size: `${canvas.width} × ${canvas.height}`,
    });
  }
  return made;
}

function download(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** A finished PNG picture as a JPEG page for the PDF: { jpeg: Uint8Array, width, height }. */
async function jpegPage(png) {
  const bitmap = await createImageBitmap(png);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  const jpeg = await canvasBlob(canvas, 'image/jpeg', 0.9);
  return { jpeg: new Uint8Array(await jpeg.arrayBuffer()), width: canvas.width, height: canvas.height };
}

/** Save the pictures as one PDF, a page each. Returns the number of pages. */
async function savePdf(pictures, { kind, title }) {
  const pages = [];
  for (const p of pictures) pages.push(await jpegPage(p.blob));
  const today = localToday();
  const blob = pdfFromJpegs(pages, { title: `${title || kind} · ${fmtDate(today)}` });
  const url = URL.createObjectURL(blob);
  download(url, `${kind.toLowerCase()}-${today}.pdf`);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return pages.length;
}

/**
 * Straight to a PDF with the dialog's defaults: most expensive first, prices shown, split into
 * pages of 12 when one picture would be too tall. `onProgress(done, total)` while images load.
 * Returns the number of pages.
 */
export async function exportPdf({ kind, items, priceDate, showQty, onProgress }) {
  const sorted = byPriceDesc(items);
  const pictures = await makePictures({
    kind, items: sorted, priceDate, showQty, title: kind, subtitle: '', showPrices: true,
    per: defaultPerPicture(sorted, showQty), load: imageLoader(400), onProgress,
  });
  return savePdf(pictures, { kind, title: kind });
}

/**
 * items: [{ product_id, name, number, rarity, set_abbr, sub_type, price, quantity, is_card }].
 * kind: 'WTS' | 'WTB' (default title, file names). showQty: draw "×N" and multiply totals.
 */
export function openShareDialog({ kind, items: given, priceDate, showQty }) {
  // Pictures (and the PDF) list the most expensive cards first.
  const items = byPriceDesc(given);
  const dialog = document.getElementById('share-dialog');
  const split = defaultPerPicture(items, showQty) > 0;
  dialog.innerHTML = html`
    <form method="dialog" class="dialog-form share-form">
      <div class="share-head">
        <h2>${kind} picture</h2>
        <button type="button" class="icon-btn" value="close" aria-label="Close">✕</button>
      </div>
      <div class="share-options">
        <label>Title <input name="title" maxlength="40" value="${kind}"></label>
        <label>Line under the title <input name="subtitle" maxlength="90" placeholder="optional, e.g. DM me / prices negotiable"></label>
        <label class="check"><input type="checkbox" name="prices" checked> Show prices</label>
        <span class="split-control">
          <label class="check"><input type="checkbox" name="split" ${split ? raw('checked') : ''}> Split into pictures of</label>
          <select name="per" aria-label="Cards per picture">${SPLIT_SIZES.map(n => html`<option value="${n}" ${n === CARDS_PER_PICTURE ? raw('selected') : ''}>${n} cards</option>`)}</select>
        </span>
      </div>
      <p class="share-note small" aria-live="polite"></p>
      <div class="share-previews" aria-live="polite"></div>
      <div class="dialog-actions">
        <button type="button" class="btn secondary" data-act="share" hidden>Share…</button>
        <button type="button" class="btn secondary" data-act="pdf" title="All the pictures in one PDF, a page each">Download PDF</button>
        <button type="button" class="btn" data-act="download-all">Download</button>
      </div>
    </form>`;

  const form = dialog.querySelector('form');
  const note = form.querySelector('.share-note');
  const previews = form.querySelector('.share-previews');
  const shareBtn = form.querySelector('[data-act="share"]');
  const pdfBtn = form.querySelector('[data-act="pdf"]');
  const downloadAll = form.querySelector('[data-act="download-all"]');
  const load = imageLoader(400);
  let pictures = []; // [{ blob, url, name, count, value, size }]
  let renderToken = 0;

  const TOO_TALL =
    'WhatsApp shrinks photos to about 1,600 px on the long side, so the text gets hard to read: split into smaller pictures, or send in HD or as a document.';
  const describe = groups => {
    const opts = { showQty, showPrices: form.prices.checked };
    const tallest = Math.max(...groups.map(g => pictureSize(g, opts)));
    const size = `${PICTURE_WIDTH} × ${tallest.toLocaleString()} px`;
    const warn = tallest > MAX_PICTURE_HEIGHT ? ` ${TOO_TALL}` : '';
    if (groups.length > 1) {
      return `${groups.length} pictures, each up to ${size}. Send them together; each says "1 / ${groups.length}", "2 / ${groups.length}"… and the last line of each gives the total of all.${warn}`;
    }
    return warn ? `One picture of ${size}.${warn}` : `One picture of ${size}, readable on WhatsApp.`;
  };

  const clear = () => {
    pictures.forEach(p => URL.revokeObjectURL(p.url));
    pictures = [];
  };

  async function render() {
    const token = ++renderToken;
    const per = form.split.checked ? Number(form.per.value) : 0;
    note.textContent = describe(splitItems(items, per));
    previews.innerHTML = html`<p class="muted small">Loading card images…</p>`;
    downloadAll.disabled = true;
    pdfBtn.disabled = true;
    shareBtn.hidden = true;
    const made = await makePictures({
      kind,
      items,
      priceDate,
      showQty,
      title: form.title.value.trim(),
      subtitle: form.subtitle.value.trim(),
      showPrices: form.prices.checked,
      per,
      load,
      onProgress: (done, total) => {
        if (token === renderToken && done < total) previews.innerHTML = html`<p class="muted small">Loading card images ${done}/${total}…</p>`;
      },
      cancelled: () => token !== renderToken,
    });
    if (!made || token !== renderToken) return; // a newer render took over; no URLs were made yet
    clear();
    // Object URLs only for the render that is shown, so a cancelled one leaves nothing behind.
    pictures = made.map(p => ({ ...p, url: URL.createObjectURL(p.blob) }));
    previews.classList.toggle('single', pictures.length === 1);
    previews.innerHTML = html`${pictures.map(
      (p, i) => html`
        <figure class="share-preview">
          <a href="${p.url}" target="_blank" rel="noopener" title="Open full size"><img src="${p.url}" alt="${kind} picture ${i + 1} of ${pictures.length}"></a>
          <figcaption>
            <span>${pictures.length > 1 ? `${i + 1} / ${pictures.length} · ` : ''}${p.count} card${p.count === 1 ? '' : 's'}${form.prices.checked ? ` · ${moneyAndNis(p.value)}` : ''}<span class="muted"> · ${p.size} px</span></span>
            <span class="share-buttons">
              <button type="button" class="link-btn" data-copy="${i}">Copy</button>
              <button type="button" class="link-btn" data-download="${i}">Download</button>
            </span>
          </figcaption>
        </figure>`,
    )}`;
    downloadAll.disabled = false;
    pdfBtn.disabled = false;
    downloadAll.textContent = pictures.length > 1 ? `Download all ${pictures.length}` : 'Download';
    const files = pictures.map(p => new File([p.blob], p.name, { type: 'image/png' }));
    shareBtn.hidden = !(navigator.canShare && navigator.canShare({ files }));
  }

  previews.addEventListener('click', async e => {
    const copy = e.target.closest('[data-copy]');
    const dl = e.target.closest('[data-download]');
    if (dl) {
      const p = pictures[Number(dl.dataset.download)];
      download(p.url, p.name);
    }
    if (copy) {
      const p = pictures[Number(copy.dataset.copy)];
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': p.blob })]);
        toast('Picture copied. Paste it into WhatsApp (Ctrl+V).', 'success');
      } catch (err) {
        toast(`Could not copy: ${err.message}. Use Download instead.`, 'error');
      }
    }
  });
  downloadAll.addEventListener('click', () => pictures.forEach(p => download(p.url, p.name)));
  pdfBtn.addEventListener('click', async () => {
    const shown = pictures;
    if (!shown.length) return;
    pdfBtn.disabled = true;
    const label = pdfBtn.textContent;
    pdfBtn.textContent = 'Making PDF…';
    try {
      const pages = await savePdf(shown, { kind, title: form.title.value.trim() });
      toast(`PDF saved: ${pages} page${pages === 1 ? '' : 's'}.`, 'success');
    } catch (err) {
      toast(`Could not make the PDF: ${err.message}`, 'error');
    } finally {
      pdfBtn.textContent = label;
      pdfBtn.disabled = false;
    }
  });
  shareBtn.addEventListener('click', async () => {
    try {
      await navigator.share({ files: pictures.map(p => new File([p.blob], p.name, { type: 'image/png' })), title: kind });
    } catch (err) {
      if (err.name !== 'AbortError') toast(`Could not share: ${err.message}`, 'error');
    }
  });

  let t;
  form.addEventListener('input', e => {
    if (e.target.name === 'per' && !form.split.checked) form.split.checked = true;
    clearTimeout(t);
    t = setTimeout(render, e.target.type === 'text' ? 400 : 0);
  });
  form.addEventListener('submit', e => e.preventDefault());
  form.querySelector('[value="close"]').addEventListener('click', () => dialog.close());
  dialog.addEventListener(
    'close',
    () => {
      renderToken++;
      clearTimeout(t);
      clear();
      dialog.innerHTML = '';
    },
    { once: true },
  );
  dialog.showModal();
  render().catch(err => {
    previews.innerHTML = '';
    toast(err.message, 'error');
  });
}
