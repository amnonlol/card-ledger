// S2S (suggested to sell): cards worth selling, picked onto the WTS list with a click.
// A click adds 1 copy; "All" puts every copy on the list, "All−1" all but one (3+ copies).
import { api } from '../api.js';
import { navigate, paintWtsCount, rerenderTradePage } from '../app.js';
import { debounce, HIDDEN_VALUE, html, imageUrl, inShekels, money, moneyAndNis, priceDateNote, priceTitle, raw, toast, valuesHidden } from '../util.js';
import { loadWtbState, wtbButton } from '../wtbtoggle.js';
import { bindQuickAdd, copyControls } from './components.js';
import { bindRulesPanel, rulesPanel } from './tradeinfo.js';

const TABS = [
  ['all', 'All suggestions'],
  ['mid', '$10–$50'],
  ['high', '$50+'],
  ['owned', 'Everything I own'],
  ['kept', 'Kept'],
];
const SORTS = [
  ['price', 'Price each'],
  ['value', 'Value to sell'],
  ['name', 'Name'],
  ['set', 'Set & number'],
];
const PAGE = 120;
const HIGH = 50;

const keyOf = it => `${it.product_id}|${it.sub_type}`;

/** Suggested, but already on the WTS list (when the list was fetched) or the WTB list. */
const listedAlready = it => it.suggested && (it.on_wts || it.on_wtb);

function inTab(it, tab, min) {
  if (tab === 'owned') return true;
  if (tab === 'kept') return it.kept;
  if (!it.suggested || listedAlready(it)) return false;
  if (tab === 'mid') return it.price < HIGH;
  if (tab === 'high') return it.price >= HIGH;
  return it.price >= min;
}

const SORTERS = {
  price: (a, b) => (b.price ?? -1) - (a.price ?? -1),
  value: (a, b) => (b.price ?? 0) * b.sellable - (a.price ?? 0) * a.sellable || (b.price ?? -1) - (a.price ?? -1),
  name: (a, b) => a.name.localeCompare(b.name),
  set: (a, b) => String(a.set_abbr ?? a.set_name).localeCompare(String(b.set_abbr ?? b.set_name)) || String(a.number).localeCompare(String(b.number)),
};

function sellTile(it, tab) {
  const variant = it.sub_type && it.sub_type !== 'Normal' ? it.sub_type : '';
  const full = it.wts >= it.owned;
  const showReason = it.who || it.kept || (tab === 'owned' && it.suggested);
  return html`
    <div class="tile sell-tile ${it.wts ? 'in-wts' : ''}" data-key="${keyOf(it)}" data-id="${it.product_id}">
      <button type="button" class="tile-hit" data-act="add" ${full ? raw('aria-disabled="true"') : ''}
        title="${full ? 'Every copy is on your WTS list' : 'Add 1 copy to your WTS list'}"
        aria-label="${full ? `All ${it.owned} copies of ${it.name} are on your WTS list` : `Add 1 copy of ${it.name}${variant ? ` (${variant})` : ''} to your WTS list`}">
        <span class="tile-img ${it.is_card ? 'card' : 'sealed'}">
          ${it.image_url ? html`<img loading="lazy" src="${imageUrl(it.image_url, 400)}" alt="">` : html`<span class="noimg">No image</span>`}
          ${it.wts ? html`<span class="wts-badge">WTS ${it.wts}${it.owned > 1 ? `/${it.owned}` : ''}</span>` : ''}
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
            ${variant ? html`<span class="subtype">${variant}</span>` : ''}
          </span>
          ${it.suggested && it.sellable < it.owned ? html`<span class="sell-count">Sell ${it.sellable} of ${it.owned}, keep ${it.keep}</span>` : ''}
          ${showReason ? html`<span class="sell-reason">${it.reason}</span>` : ''}
        </span>
      </button>
      ${wtbButton(it)}
      ${copyControls(it)}
      <div class="sell-actions">
        ${it.owned >= 2 ? html`<button type="button" class="qa" data-act="all" title="Put all ${it.owned} copies on the WTS list">All</button>` : ''}
        ${it.owned >= 3 ? html`<button type="button" class="qa" data-act="all-1" title="Put ${it.owned - 1} copies on the WTS list and keep 1">All−1</button>` : ''}
        ${it.wts ? html`<button type="button" class="qa" data-act="minus" title="Take 1 copy off the WTS list" aria-label="Take 1 copy of ${it.name} off the WTS list">WTS −1</button>` : ''}
        <span class="sell-actions-end">
          ${it.kept
            ? html`<button type="button" class="link-btn" data-act="unkeep" title="Let the rules decide again">Don't keep</button>`
            : html`<button type="button" class="link-btn" data-act="keep" title="Never suggest selling this card">Keep</button>`}
          <a class="link-btn" href="#/card/${it.product_id}" title="Card details" aria-label="Details of ${it.name}">Details</a>
        </span>
      </div>
    </div>`;
}

export async function renderSell(main, { query, isCurrent }) {
  let [data] = await Promise.all([api.sell(), loadWtbState()]);
  if (!isCurrent()) return;
  const tab = TABS.some(([t]) => t === query.tab) ? query.tab : 'all';
  const sort = SORTS.some(([s]) => s === query.sort) ? query.sort : 'price';
  let q = query.q || '';
  let limit = PAGE;
  const min = data.min_price;

  main.innerHTML = html`
    <header class="page-head row">
      <div>
        <h1>S2S <span class="muted h1-sub">suggested to sell</span></h1>
        <p class="muted">Cards worth ${money(min, { whole: true })} or more that you don't collect, and extra copies of the ones you do.
          Click a card to put a copy on your WTS list.</p>
      </div>
      <a class="btn wts-summary" href="#/wts"></a>
    </header>
    <div class="tabs sell-tabs" role="tablist" aria-label="Price range"></div>
    <div class="filters sell-filters">
      <input class="search" type="search" placeholder="Filter by name, number or set…" value="${q}" aria-label="Filter cards">
      <select aria-label="Sort by" data-sort>${SORTS.map(([v, l]) => html`<option value="${v}" ${v === sort ? raw('selected') : ''}>${l}</option>`)}</select>
    </div>
    <div class="results-head"><span class="count" aria-live="polite"></span></div>
    <p class="muted small listed-note"></p>
    <div class="grid sell-grid"></div>
    <div class="more"></div>
    ${rulesPanel({ minPrice: min })}`;

  const tabsEl = main.querySelector('.sell-tabs');
  const grid = main.querySelector('.sell-grid');
  const count = main.querySelector('.count');
  const more = main.querySelector('.more');
  const summary = main.querySelector('.wts-summary');
  const listedNote = main.querySelector('.listed-note');
  bindRulesPanel(main);

  let byKey = new Map(data.items.map(it => [keyOf(it), it]));
  let wts = null;

  const paintSummary = async () => {
    wts = await api.wts().catch(() => null);
    if (!wts) return;
    summary.textContent = wts.items.length
      ? `WTS list: ${wts.items.length} card${wts.items.length === 1 ? '' : 's'} · ${moneyAndNis(wts.total)} →`
      : 'WTS list is empty';
    paintWtsCount({ count: wts.items.length });
  };

  const matches = it => {
    const needle = q.trim().toLowerCase();
    return !needle || `${it.name} ${it.number} ${it.set_name} ${it.set_abbr} ${it.rarity}`.toLowerCase().includes(needle);
  };

  function paintTabs() {
    tabsEl.innerHTML = html`${TABS.map(([t, label]) => {
      const n = data.items.filter(it => inTab(it, t, min)).length;
      const href = `#/sell?${new URLSearchParams({ tab: t, ...(sort !== 'price' ? { sort } : {}), ...(q ? { q } : {}) })}`;
      return html`<a role="tab" href="${href}" aria-selected="${t === tab}" class="${t === tab ? 'active' : ''}" data-tab="${t}">${label} <span class="muted small">${n.toLocaleString()}</span></a>`;
    })}`;
  }

  function paintListedNote() {
    const listed = tab === 'owned' || tab === 'kept' ? [] : data.items.filter(it => listedAlready(it) && it.price >= min && matches(it));
    const wts = listed.filter(it => it.on_wts).length;
    const wtb = listed.filter(it => !it.on_wts).length;
    const parts = [wts ? `${wts} on your WTS list` : '', wtb ? `${wtb} on your WTB list` : ''].filter(Boolean);
    listedNote.innerHTML = parts.length
      ? html`Not shown: ${parts.join(' and ')} already (${raw(`<a href="#/sell?tab=owned">Everything I own</a>`)} has them).`
      : '';
  }

  function paint() {
    paintListedNote();
    const list = data.items.filter(it => inTab(it, tab, min) && matches(it)).sort(SORTERS[sort]);
    const shown = list.slice(0, limit);
    // These two tabs add up the collection itself, so hiding its value hides their total.
    const whole = tab === 'owned' || tab === 'kept';
    const copies = list.reduce((s, it) => s + (whole ? it.owned : it.sellable), 0);
    const value = list.reduce((s, it) => s + (it.price ?? 0) * (whole ? it.owned : it.sellable), 0);
    const amount = whole && valuesHidden() ? HIDDEN_VALUE : moneyAndNis(value);
    count.textContent = list.length
      ? `${list.length.toLocaleString()} card${list.length === 1 ? '' : 's'} · ${copies.toLocaleString()} cop${copies === 1 ? 'y' : 'ies'} · ${amount} at TCGplayer market${whole ? '' : ' (copies suggested for sale)'}`
      : '';
    grid.innerHTML = shown.length
      ? shown.map(it => sellTile(it, tab)).join('')
      : html`<p class="empty">${q ? `Nothing here matches “${q}”.` : tab === 'kept' ? 'Nothing marked Keep. Use Keep on a suggested card to stop it being suggested.' : 'Nothing to suggest here.'}</p>`;
    more.innerHTML = list.length > shown.length
      ? html`<button type="button" class="btn secondary" data-more>Show ${Math.min(PAGE, list.length - shown.length)} more of ${(list.length - shown.length).toLocaleString()}</button>`
      : '';
  }

  /** Redraw one tile; keyboard focus goes back to the button that was pressed (or the card). */
  function repaintTile(it, act) {
    const selector = `.sell-tile[data-key="${CSS.escape(keyOf(it))}"]`;
    const tile = grid.querySelector(selector);
    if (!tile) return;
    const hadFocus = tile.contains(document.activeElement);
    tile.outerHTML = String(sellTile(it, tab));
    if (!hadFocus) return;
    const fresh = grid.querySelector(selector);
    (fresh.querySelector(`[data-act="${act}"]`) ?? fresh.querySelector('.tile-hit'))?.focus();
  }

  async function setQty(it, quantity, act) {
    const res = await api.setWts(it.product_id, it.sub_type, quantity);
    it.wts = res.quantity;
    repaintTile(it, act);
    summary.textContent = res.count
      ? `WTS list: ${res.count} card${res.count === 1 ? '' : 's'} · ${moneyAndNis(res.total)} →`
      : 'WTS list is empty';
    paintWtsCount({ count: res.count });
    return res;
  }

  async function reload() {
    // An Undo from the toast can come after this page was left (or another tab opened).
    if (!isCurrent()) return rerenderTradePage();
    data = await api.sell();
    byKey = new Map(data.items.map(it => [keyOf(it), it]));
    paintTabs();
    paint();
  }

  async function mark(it, on) {
    await api.mark(it.product_id, 'keep', on);
    await reload();
    toast(on ? `Keeping ${it.name}: it won't be suggested again.` : `${it.name} is back to the rules.`, 'success', {
      action: {
        label: 'Undo',
        onClick: async () => {
          try {
            await api.mark(it.product_id, 'keep', !on);
            await reload();
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
    });
  }

  grid.addEventListener('click', async e => {
    const button = e.target.closest('[data-act]');
    if (!button) return;
    const tile = button.closest('.sell-tile');
    const it = byKey.get(tile?.dataset.key);
    if (!it) return;
    const act = button.dataset.act;
    if (button.dataset.busy) return;
    button.dataset.busy = '1';
    try {
      if (act === 'add') {
        if (it.wts >= it.owned) {
          toast(`All ${it.owned} cop${it.owned === 1 ? 'y' : 'ies'} of ${it.name} ${it.owned === 1 ? 'is' : 'are'} already on your WTS list.`);
          return;
        }
        await setQty(it, it.wts + 1, act);
      } else if (act === 'all') await setQty(it, it.owned, act);
      else if (act === 'all-1') await setQty(it, it.owned - 1, act);
      else if (act === 'minus') await setQty(it, Math.max(0, it.wts - 1), act);
      else if (act === 'keep') await mark(it, true);
      else if (act === 'unkeep') await mark(it, false);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      delete button.dataset.busy;
    }
  });

  // +1 / +4 / −1 change what you own, and so the suggestions: fetch them again. −1 takes from the
  // tile's variant, since a tile here is one variant.
  bindQuickAdd(grid, tile => byKey.get(tile.dataset.key), { onChange: () => reload().catch(err => toast(err.message, 'error')), perVariant: true });

  more.addEventListener('click', e => {
    if (!e.target.closest('[data-more]')) return;
    limit += PAGE;
    paint();
  });
  main.querySelector('.sell-filters .search').addEventListener(
    'input',
    debounce(e => {
      q = e.target.value;
      limit = PAGE;
      navigate('/sell', { ...query, tab, sort, q }, { replace: true });
      paintTabs();
      paint();
    }, 150),
  );
  main.querySelector('[data-sort]').addEventListener('change', e => navigate('/sell', { ...query, tab, q, sort: e.target.value }));

  // A card put on the WTB list (its WTB button) leaves the suggestions; Undo brings it back.
  const onWtb = debounce(() => reload().catch(err => toast(err.message, 'error')), 150);
  window.addEventListener('ledger:wtb', onWtb);

  paintTabs();
  paint();
  await paintSummary();
  return () => window.removeEventListener('ledger:wtb', onWtb);
}
