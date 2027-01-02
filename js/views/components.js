import { api } from '../api.js';
import { navigate, parseHash, state } from '../app.js';
import { indexTerms, mountSuggest } from '../suggest.js';
import { COLOR_SWATCH, debounce, delta, eur, html, imageUrl, inShekels, money, priceDateNote, priceTitle, raw, toast } from '../util.js';
import { loadWtbState, wtbButton } from '../wtbtoggle.js';
import { addContents, quickAdd, removeOne } from './quickadd.js';

export function cardTile(c) {
  const colors = (c.color || '').split(';').filter(Boolean);
  return html`
    <div class="tile" data-id="${c.product_id}">
      <a class="tile-link" href="#/card/${c.product_id}">
        <div class="tile-img ${c.is_card ? 'card' : 'sealed'}">
          ${c.image_url ? html`<img loading="lazy" src="${imageUrl(c.image_url, 400)}" alt="">` : html`<span class="noimg">No image</span>`}
        </div>
        <div class="tile-body">
          <div class="tile-name">${c.name}</div>
          <div class="tile-meta">
            ${colors.map(col => html`<span class="swatch" style="background:${COLOR_SWATCH[col] || '#888'}" title="${col}"></span>`)}
            ${c.number ? html`<span>${c.number}</span>` : ''}
            ${c.rarity ? html`<span class="rarity">${c.rarity}</span>` : ''}
            <span class="set-abbr" title="${c.set_name}">${c.set_abbr || c.set_name}</span>
          </div>
          <div class="tile-price">
            <strong title="${priceTitle(c)}">${money(c.price)}</strong>
            ${inShekels(c.price)}
            ${priceDateNote(c)}
            ${c.sub_type && c.sub_type !== 'Normal' ? html`<span class="subtype">${c.sub_type}</span>` : ''}
            ${c.cm_trend != null ? html`<span class="price-other cm-price" title="Cardmarket trend price">${eur(c.cm_trend)}</span>` : ''}
          </div>
          <div class="tile-change">${delta(c.change_7d, c.change_7d_pct, { suffix: ' 7d' })}</div>
        </div>
      </a>
      ${wtbButton(c)}
      ${copyControls(c, { contents: true })}
    </div>`;
}

/**
 * The collection buttons over a tile's art (the tile needs data-id, or what `bindQuickAdd`'s `find`
 * reads): +1 / +4 top left (and Contents for a sealed product, with `contents`), and at the bottom
 * left the copies owned with −1. `badge` replaces the "×N" badge (the WTB page shows have/need).
 */
export function copyControls(it, { contents = false, badge = null } = {}) {
  const variant = it.sub_type && it.sub_type !== 'Normal' ? ` (${it.sub_type})` : '';
  return html`
    <div class="tile-art-overlay">${ownedGroup(it.owned, it.name, { badge })}</div>
    <div class="tile-actions">
      <button type="button" class="qa" data-qa="1" title="Add 1 copy${variant} to your collection" aria-label="Add 1 copy of ${it.name}${variant}">+1</button>
      <button type="button" class="qa" data-qa="4" title="Add 4 copies${variant} to your collection" aria-label="Add 4 copies of ${it.name}${variant}">+4</button>
      ${contents && !it.is_card ? html`<button type="button" class="qa" data-qa="contents" title="Add the cards that come in it" aria-label="Add the cards that come in ${it.name}">Contents</button>` : ''}
    </div>`;
}

/** Bottom left of the art: copies owned, and −1 (shown on hover, like +1 / +4) when there are any. */
function ownedGroup(owned, name, { badge = null } = {}) {
  return html`<div class="tile-owned" data-owned="${owned || 0}">${
    badge ?? (owned > 0 ? html`<span class="owned-badge" title="In your collection">×${owned}</span>` : '')
  }${
    owned > 0
      ? html`<button type="button" class="qa qa-minus" data-qa="-1" title="Remove 1 copy from your collection (from the lot you added to or changed last)" aria-label="Remove 1 copy of ${name}">−1</button>`
      : ''
  }</div>`;
}

/** Change the "owned" badges of tiles in `root` by the copies just added (or taken back). */
export function bumpOwned(root, perProduct) {
  for (const [productId, change] of perProduct) {
    const tile = root.querySelector(`.tile[data-id="${productId}"]`);
    const group = tile?.querySelector('.tile-owned');
    if (!group) continue;
    const owned = Math.max(0, (Number(group.dataset.owned) || 0) + change);
    const hadFocus = group.contains(document.activeElement);
    group.outerHTML = String(ownedGroup(owned, tile.querySelector('.tile-name')?.textContent ?? ''));
    if (hadFocus) tile.querySelector('.qa-minus')?.focus();
  }
}

/**
 * One click handler for the +1 / +4 / −1 / Contents buttons of every tile in `grid`. `find(tile)`
 * gives the tile's product. After a change (and its undo) `onChange(Map productId -> copies)` runs;
 * by default it updates the tile's count. With `perVariant`, −1 takes from the tile's variant only.
 */
export function bindQuickAdd(grid, find, { onChange = perProduct => bumpOwned(grid, perProduct), perVariant = false } = {}) {
  grid.addEventListener('click', async e => {
    const button = e.target.closest('.tile [data-qa]');
    if (!button || !grid.contains(button)) return;
    const product = find(button.closest('.tile'));
    if (!product) return;
    button.disabled = true;
    try {
      if (button.dataset.qa === 'contents') await addContents(product, { onChange });
      else if (button.dataset.qa === '-1') await removeOne(product, { onChange, subType: perVariant ? product.sub_type : null });
      else await quickAdd(product, Number(button.dataset.qa), { subType: product.sub_type, onChange });
    } finally {
      button.disabled = false;
    }
  });
}

export function setSelectOptions(sets, kinds, selected) {
  return kinds
    .map(k => {
      const inKind = sets.filter(s => s.kind === k.kind);
      if (!inKind.length) return '';
      return html`<optgroup label="${k.label}">${inKind.map(
        s => html`<option value="${s.group_id}" ${String(selected) === String(s.group_id) ? raw('selected') : ''}>${s.abbreviation ? `${s.abbreviation} · ` : ''}${s.name.replace(/^[A-Z0-9-]+(?: [A-Z]+)?: /, '')}</option>`,
      )}</optgroup>`;
    })
    .join('');
}

const SORT_OPTIONS = [
  ['added', 'Recently added'],
  ['price', 'Price'],
  ['change', '7-day change ($)'],
  ['change_pct', '7-day change (%)'],
  ['number', 'Card number'],
  ['name', 'Name'],
  ['release', 'Release date'],
];

/**
 * Search + filters + results grid. `fixedSet` pins the view to one set. Without it (Explore) the
 * newest products on TCGplayer come first, and the ordinary prints of boosters and starter decks
 * are hidden until the checkbox is cleared (`base=show` in the address).
 */
export async function mountExplorer(root, { query, fixedSet = null, setsData = null, isCurrent = () => true }) {
  const [filters, sets] = await Promise.all([api.filters(fixedSet), setsData ? Promise.resolve(setsData) : api.sets(), loadWtbState()]);
  if (!isCurrent()) return;
  const q = { sort: fixedSet ? 'number' : 'added', ...query };

  root.innerHTML = html`
    <form class="filters" role="search" autocomplete="off">
      <div class="search-box">
        <input class="search" type="search" name="q" placeholder="Search name, number (OP01-120) or type…" value="${q.q || ''}" aria-label="Search" autocomplete="off">
      </div>
      ${fixedSet ? '' : html`<select name="set" aria-label="Set"><option value="">All sets</option>${raw(setSelectOptions(sets.sets, sets.kinds, q.set))}</select>`}
      <select name="type" aria-label="Product type">
        ${[['cards', 'Cards'], ['sealed', 'Sealed products'], ['all', 'Cards & sealed']].map(([v, l]) => html`<option value="${v}" ${(q.type || 'cards') === v ? raw('selected') : ''}>${l}</option>`)}
      </select>
      <select name="rarity" aria-label="Rarity">
        <option value="">Any rarity</option>
        ${filters.rarities.map(r => html`<option ${q.rarity === r ? raw('selected') : ''}>${r}</option>`)}
      </select>
      <select name="color" aria-label="Color">
        <option value="">Any color</option>
        ${filters.colors.map(c => html`<option ${q.color === c ? raw('selected') : ''}>${c}</option>`)}
      </select>
      <select name="card_type" aria-label="Card type">
        <option value="">Any card type</option>
        ${filters.card_types.map(c => html`<option ${q.card_type === c ? raw('selected') : ''}>${c}</option>`)}
      </select>
      <select name="owned" aria-label="Collection">
        ${[['', 'Owned or not'], ['yes', 'In my collection'], ['no', 'Not in my collection'], ['short', 'Short of a playset']].map(([v, l]) => html`<option value="${v}" ${q.owned === v ? raw('selected') : ''}>${l}</option>`)}
      </select>
      <span class="sort-group">
        <select name="sort" aria-label="Sort by">
          ${SORT_OPTIONS.map(([v, l]) => html`<option value="${v}" ${q.sort === v ? raw('selected') : ''}>${l}</option>`)}
        </select>
        <button type="button" class="icon-btn order" aria-label="Toggle sort direction" title="Toggle sort direction"></button>
      </span>
      ${fixedSet
        ? ''
        : html`<label class="check hide-base" title="Leaves out the ordinary print of every card in booster sets and starter decks. Alternate arts, parallels, SPs, DON!! cards and promos stay.">
            <input type="checkbox" data-hide-base ${q.base === 'show' ? '' : raw('checked')}> Hide base cards</label>`}
    </form>
    <div class="results-head"><span class="count" aria-live="polite"></span><span class="base-note"></span></div>
    <div class="grid"></div>
    <div class="more"><span class="more-status muted small" role="status"></span></div>`;

  const form = root.querySelector('form');
  const grid = root.querySelector('.grid');
  const count = root.querySelector('.count');
  const baseNote = root.querySelector('.base-note');
  const hideBase = root.querySelector('[data-hide-base]');
  const more = root.querySelector('.more');
  const moreStatus = root.querySelector('.more-status');
  const orderBtn = root.querySelector('.order');
  let order = q.order || '';
  let offset = 0;
  let total = 0;
  let loadToken = 0;
  let busy = false;
  let failed = false;
  const itemsById = new Map();
  bindQuickAdd(grid, tile => itemsById.get(Number(tile.dataset.id)));

  // The box's dropdown. What it can complete is loaded once per set, when the box is first used.
  const termsBySet = new Map();
  const suggest = mountSuggest(form.q, {
    terms: () => {
      const set = fixedSet ?? form.set.value;
      // A PC server started before this route existed answers 404: then there are only recent searches.
      if (!termsBySet.has(set)) termsBySet.set(set, api.searchTerms(set).then(indexTerms).catch(() => null));
      return termsBySet.get(set);
    },
    type: () => form.type.value,
    onPick: () => load(true),
    onDone: remember,
  });

  // A search is remembered once you are done typing it (Enter, a pick, or leaving the box), and only
  // when it found something, so half-typed words and typos stay out of the recent searches.
  let answered = null; // the last search that came back: { q, found }
  let awaited = null; // a finished search whose answer is not here yet
  function remember() {
    const text = form.q.value.trim();
    if (answered?.q !== text) awaited = text;
    else if (answered.found) suggest.record(text);
  }

  const defaultDesc = () => ['price', 'change', 'change_pct', 'release', 'added'].includes(form.sort.value);
  const isDesc = () => (order ? order === 'desc' : defaultDesc());
  const paintOrder = () => {
    orderBtn.textContent = isDesc() ? '↓' : '↑';
    orderBtn.title = isDesc() ? 'Descending' : 'Ascending';
  };

  function params() {
    const p = Object.fromEntries(new FormData(form));
    if (fixedSet) p.set = fixedSet;
    if (order) p.order = order;
    if (hideBase?.checked) p.hide_base = '1';
    return p;
  }

  async function load(reset) {
    const token = ++loadToken;
    busy = true;
    if (reset) {
      offset = 0;
      failed = false;
    }
    const p = params();
    if (reset) {
      const { path } = parseHash();
      const urlQuery = { ...p };
      delete urlQuery.hide_base;
      if (hideBase && !hideBase.checked) urlQuery.base = 'show';
      if (fixedSet) delete urlQuery.set;
      navigate(path, urlQuery, { replace: true });
      grid.classList.add('loading');
    } else {
      moreStatus.textContent = 'Loading more…';
    }
    try {
      const res = await api.cards({ ...p, offset, limit: 60 });
      if (token !== loadToken || !isCurrent()) return;
      total = res.total;
      if (reset) {
        answered = { q: p.q.trim(), found: res.total + (res.hidden_base || 0) > 0 };
        if (awaited === answered.q && answered.found) suggest.record(awaited);
        awaited = null;
      }
      if (reset) itemsById.clear();
      for (const item of res.items) itemsById.set(item.product_id, item);
      const tiles = res.items.map(cardTile).join('');
      if (reset) grid.innerHTML = tiles || '<p class="empty">No products match these filters.</p>';
      else grid.insertAdjacentHTML('beforeend', tiles);
      offset += res.items.length;
      count.textContent = `${total.toLocaleString()} result${total === 1 ? '' : 's'}`;
      baseNote.innerHTML = res.hidden_base
        ? html` · ${res.hidden_base.toLocaleString()} base card${res.hidden_base === 1 ? '' : 's'} hidden <button type="button" class="link-btn" data-show-base>Show</button>`
        : '';
      moreStatus.textContent = '';
    } catch (err) {
      if (token !== loadToken) return;
      toast(err.message, 'error');
      if (!reset) {
        // Stop loading on scroll until asked, so a failing request is not retried in a loop.
        failed = true;
        moreStatus.innerHTML = 'Could not load more. <button type="button" class="link-btn">Try again</button>';
        moreStatus.querySelector('button').addEventListener('click', () => {
          failed = false;
          load(false);
        });
      }
    } finally {
      if (token === loadToken) {
        busy = false;
        grid.classList.remove('loading');
        // The page may still end above the fold (tall screen, short results): keep filling it.
        if (isCurrent()) requestAnimationFrame(loadMoreIfNear);
      }
    }
  }

  // Load the next page when the end of the grid comes within this distance of the viewport.
  const NEAR_PX = 800;
  function loadMoreIfNear() {
    if (busy || failed || offset >= total || !more.isConnected) return;
    if (more.getBoundingClientRect().top < window.innerHeight + NEAR_PX) load(false);
  }
  const observer = new IntersectionObserver(entries => entries.some(e => e.isIntersecting) && loadMoreIfNear(), {
    rootMargin: `0px 0px ${NEAR_PX}px 0px`,
  });
  observer.observe(more);

  form.addEventListener('submit', e => {
    e.preventDefault();
    load(true);
  });
  form.addEventListener('change', e => {
    // The box searches as you type. Searching again as it loses focus would redraw the grid under a click on a card.
    if (e.target === form.q) return;
    if (e.target.name === 'sort') order = '';
    paintOrder();
    load(true);
  });
  baseNote.addEventListener('click', e => {
    if (!e.target.closest('[data-show-base]')) return;
    hideBase.checked = false;
    load(true);
  });
  form.q.addEventListener('input', debounce(() => load(true), 250));
  orderBtn.addEventListener('click', () => {
    order = isDesc() ? 'asc' : 'desc';
    paintOrder();
    load(true);
  });
  paintOrder();
  await load(true);
  return () => observer.disconnect();
}

export function emptyCatalogNotice() {
  const s = state.status;
  const running = s?.jobs?.running;
  return html`
    <section class="panel welcome">
      <h1>Welcome</h1>
      <p>This app tracks your One Piece Card Game collection with TCGplayer prices. It needs to download the catalog first
      (about 8,000 products, under a minute).</p>
      ${running
        ? html`<p class="muted">Downloading now — this page refreshes when it finishes.</p>`
        : html`<button class="btn" type="button" data-action="first-sync">Download catalog</button>`}
    </section>`;
}

export function bindFirstSync(root, after) {
  root.querySelector('[data-action="first-sync"]')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      await api.sync(true);
      after();
    } catch (err) {
      toast(err.message, 'error');
      e.target.disabled = false;
    }
  });
}
