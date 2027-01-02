// S2B (suggested to buy): the cards you collect but don't own (Uta, Boa Hancock, Koby, Vivi, DON!! and
// one Luffy per product), by price range.
// (This was the WTB page until 2026-12-15.) The WTB button on each card puts it on your WTB list.
import { api } from '../api.js';
import { navigate, rerenderTradePage } from '../app.js';
import { debounce, html, imageUrl, inShekels, money, moneyAndNis, priceDateNote, priceTitle, raw, toast } from '../util.js';
import { openShareDialog } from './share.js';
import { loadWtbState, wtbButton } from '../wtbtoggle.js';
import { bindQuickAdd, copyControls } from './components.js';
import { bindRulesPanel, rulesPanel } from './tradeinfo.js';

const BANDS = [
  ['bulk', 'Under $5 (bulk)', p => p != null && p < 5],
  ['mid', '$5–$150', p => p != null && p >= 5 && p < 150],
  ['high', '$150–$1,000', p => p != null && p >= 150 && p < 1000],
  ['top', '$1,000+', p => p != null && p >= 1000],
  ['none', 'No price', p => p == null],
];
const WHO = [
  ['', 'Everyone'],
  ['uta', 'Uta'],
  ['hancock', 'Boa Hancock'],
  ['koby', 'Koby'],
  ['vivi', 'Vivi'],
  ['don', 'DON!!'],
  ['luffy', 'Luffy'],
];

function buyTile(it, hidden) {
  return html`
    <div class="tile wtb-tile buy-tile" data-id="${it.product_id}">
      <a class="tile-link" href="#/card/${it.product_id}">
        <span class="tile-img card">
          ${it.image_url ? html`<img loading="lazy" src="${imageUrl(it.image_url, 400)}" alt="">` : html`<span class="noimg">No image</span>`}
        </span>
        <span class="tile-body">
          <span class="tile-name">${it.name}</span>
          <span class="tile-meta">
            ${it.number ? html`<span>${it.number}</span>` : ''}
            ${it.rarity ? html`<span class="rarity">${it.rarity}</span>` : ''}
            <span class="set-abbr" title="${it.set_name}">${it.set_abbr || it.set_name}</span>
          </span>
          <span class="tile-price">
            <strong title="${priceTitle(it)}">${money(it.price)}</strong>
            ${inShekels(it.price)}
            ${priceDateNote(it)}
            ${it.sub_type && it.sub_type !== 'Normal' ? html`<span class="subtype">${it.sub_type}</span>` : ''}
          </span>
          <span class="sell-reason">${it.reason}</span>
        </span>
      </a>
      ${wtbButton(it)}
      ${copyControls(it)}
      <div class="sell-actions">
        <span class="sell-actions-end">
          ${hidden
            ? html`<button type="button" class="link-btn" data-act="want">Want again</button>`
            : html`<button type="button" class="link-btn" data-act="unwanted" title="Stop suggesting this card">Not wanted</button>`}
        </span>
      </div>
    </div>`;
}

export async function renderBuy(main, { query, isCurrent }) {
  let [data] = await Promise.all([api.buy(), loadWtbState()]);
  if (!isCurrent()) return;
  const band = [...BANDS.map(([b]) => b), 'hidden'].includes(query.tab) ? query.tab : 'mid';
  const who = WHO.some(([w]) => w === query.who) ? query.who : '';
  let q = query.q || '';

  main.innerHTML = html`
    <header class="page-head row">
      <div>
        <h1>S2B <span class="muted h1-sub">suggested to buy</span></h1>
        <p class="muted">Uta, Boa Hancock, Koby, Vivi and DON!! cards you don't own yet, and each product's Luffy you don't have yet. Prices are TCGplayer market.
          <strong>WTB</strong> on a card puts it on your <a href="#/wtb">WTB list</a>.</p>
      </div>
      <div class="head-actions"><button type="button" class="btn" data-act="picture">Picture of this tab</button></div>
    </header>
    <div class="tabs wtb-tabs" role="tablist" aria-label="Price range"></div>
    <div class="filters">
      <input class="search" type="search" placeholder="Filter by name, number or set…" value="${q}" aria-label="Filter cards">
      <div class="segmented who" role="group" aria-label="Character">
        ${WHO.map(([w, label]) => html`<button type="button" data-who="${w}" aria-pressed="${w === who}">${label}</button>`)}
      </div>
    </div>
    <div class="results-head"><span class="count" aria-live="polite"></span></div>
    <p class="muted small listed-note"></p>
    <div class="grid wtb-grid"></div>
    ${rulesPanel()}`;

  const tabsEl = main.querySelector('.wtb-tabs');
  const grid = main.querySelector('.wtb-grid');
  const count = main.querySelector('.count');
  const pictureBtn = main.querySelector('[data-act="picture"]');
  bindRulesPanel(main);

  const matches = it => {
    if (who && it.who !== who) return false;
    const needle = q.trim().toLowerCase();
    return !needle || `${it.name} ${it.number} ${it.set_name} ${it.set_abbr} ${it.reason}`.toLowerCase().includes(needle);
  };
  const inBand = (it, b) => BANDS.find(([k]) => k === b)[2](it.price);
  const shownList = () => (band === 'hidden' ? data.hidden : data.items.filter(it => inBand(it, band))).filter(matches);
  const link = changes => `#/buy?${new URLSearchParams(Object.entries({ tab: band, who, q, ...changes }).filter(([, v]) => v))}`;

  function paint() {
    const tabs = BANDS.map(([b, label]) => [b, label, data.items.filter(it => inBand(it, b) && matches(it)).length])
      .filter(([b, , n]) => b !== 'none' || n || band === 'none');
    const hiddenCount = data.hidden.filter(matches).length;
    if (hiddenCount || band === 'hidden') tabs.push(['hidden', 'Hidden', hiddenCount]);
    tabsEl.innerHTML = html`${tabs.map(
      ([b, label, n]) => html`<a role="tab" href="${link({ tab: b })}" aria-selected="${b === band}" class="${b === band ? 'active' : ''}">${label} <span class="muted small">${n}</span></a>`,
    )}`;
    const list = shownList();
    const value = list.reduce((s, it) => s + (it.price ?? 0), 0);
    count.textContent = list.length ? `${list.length} card${list.length === 1 ? '' : 's'}${band === 'none' ? '' : ` · ${moneyAndNis(value)} in all`}` : '';
    grid.innerHTML = list.length
      ? list.map(it => buyTile(it, band === 'hidden')).join('')
      : html`<p class="empty">${q || who ? 'Nothing here matches.' : band === 'hidden' ? 'Nothing hidden.' : 'Nothing in this price range.'}</p>`;
    pictureBtn.disabled = !list.length || band === 'hidden';
    const parts = [data.on_wtb ? `${data.on_wtb} on your <a href="#/wtb">WTB list</a>` : '', data.on_wts ? `${data.on_wts} on your <a href="#/wts">WTS list</a>` : ''].filter(Boolean);
    main.querySelector('.listed-note').innerHTML = parts.length ? html`Not shown: ${raw(parts.join(' and '))} already (all price ranges).` : '';
  }

  async function setUnwanted(it, on) {
    await api.mark(it.product_id, 'unwanted', on);
    // An Undo from the toast can come after this page was left (or another tab opened).
    if (!isCurrent()) return rerenderTradePage();
    data = await api.buy();
    paint();
  }

  // +1 / +4 / −1: a card you now own leaves the suggestions, so fetch them again.
  bindQuickAdd(grid, tile => [...data.items, ...data.hidden].find(x => x.product_id === Number(tile.dataset.id)), {
    onChange: async () => {
      if (!isCurrent()) return rerenderTradePage();
      data = await api.buy();
      if (isCurrent()) paint();
    },
  });

  grid.addEventListener('click', async e => {
    const button = e.target.closest('[data-act]');
    if (!button) return;
    const id = Number(button.closest('.wtb-tile').dataset.id);
    const it = [...data.items, ...data.hidden].find(x => x.product_id === id);
    if (!it) return;
    button.disabled = true;
    try {
      const on = button.dataset.act === 'unwanted';
      await setUnwanted(it, on);
      toast(on ? `${it.name} won't be suggested.` : `${it.name} is suggested again.`, 'success', {
        action: {
          label: 'Undo',
          onClick: () => setUnwanted(it, !on).catch(err => toast(err.message, 'error')),
        },
      });
    } catch (err) {
      toast(err.message, 'error');
      button.disabled = false;
    }
  });
  main.querySelectorAll('[data-who]').forEach(b =>
    b.addEventListener('click', () => navigate('/buy', Object.fromEntries(Object.entries({ tab: band, who: b.dataset.who, q }).filter(([, v]) => v)))),
  );
  main.querySelector('.filters .search').addEventListener(
    'input',
    debounce(e => {
      q = e.target.value;
      navigate('/buy', Object.fromEntries(Object.entries({ tab: band, who, q }).filter(([, v]) => v)), { replace: true });
      paint();
    }, 150),
  );
  pictureBtn.addEventListener('click', () => {
    const list = shownList();
    if (!list.length) return;
    openShareDialog({ kind: 'WTB', items: list.map(it => ({ ...it, quantity: 1 })), priceDate: data.price_date, showQty: false });
  });

  // A card put on the WTB list (its WTB button) leaves the suggestions; Undo brings it back.
  const onWtb = debounce(async () => {
    if (!isCurrent()) return;
    data = await api.buy();
    if (isCurrent()) paint();
  }, 150);
  window.addEventListener('ledger:wtb', onWtb);

  paint();
  return () => window.removeEventListener('ledger:wtb', onWtb);
}
