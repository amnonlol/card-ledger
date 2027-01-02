// WTB (want to buy): your own list. "Missing playset" holds the base version of every card number
// you are short of a playset of, by set; "All" every other card on the list, at any price (2026-12-18);
// "Missing alt leaders" every alternate-art leader of a booster or starter deck you don't own; the
// price tabs hold the cards you put on the list (the WTB button on any card, and your Collectr
// favorites). Cards suggested by the collecting rules are on S2B (buy.js).
import { api } from '../api.js';
import { navigate } from '../app.js';
import { debounce, fmtDate, html, imageUrl, inShekels, money, moneyAndNis, priceDateNote, priceTitle, raw } from '../util.js';
import { loadWtbState, wtbButton } from '../wtbtoggle.js';
import { openShareDialog } from './share.js';
import { bindQuickAdd, copyControls } from './components.js';

const BANDS = [
  ['bulk', 'Under $5 (bulk)', p => p != null && p < 5],
  ['mid', '$5–$150', p => p != null && p >= 5 && p < 150],
  ['high', '$150–$1,000', p => p != null && p >= 150 && p < 1000],
  ['top', '$1,000+', p => p != null && p >= 1000],
  ['none', 'No price', p => p == null],
];
const TABS = ['playset', 'all', 'leaders', ...BANDS.map(([b]) => b), 'off'];
const byPrice = (a, b) => (b.price ?? -1) - (a.price ?? -1) || a.name.localeCompare(b.name);

function tile(it, { playset = false } = {}) {
  // A playset card shows have/need; the others the copies owned (copyControls' default).
  const badge = playset
    ? html`<span class="owned-badge" title="Copies of this version you have, of the ${it.need} a playset needs">${it.have}/${it.need}</span>`
    : null;
  return html`
    <div class="tile wtb-tile" data-id="${it.product_id}">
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
          ${playset && it.short ? html`<span class="sell-count">Need ${it.short}${it.price != null && it.short > 1 ? html` · ${money(it.price * it.short)} ${inShekels(it.price * it.short)}` : ''}</span>` : ''}
          <span class="sell-reason">${it.reason}</span>
        </span>
      </a>
      ${wtbButton(it)}
      ${copyControls(it, { badge })}
    </div>`;
}

const query = (tab, set, q) => Object.fromEntries(Object.entries({ tab, set, q }).filter(([, v]) => v));

export async function renderWtb(main, { query: params, isCurrent }) {
  let [data] = await Promise.all([api.wtb(), loadWtbState()]);
  if (!isCurrent()) return;
  const tab = TABS.includes(params.tab) ? params.tab : 'playset';
  let set = params.set || '';
  let q = params.q || '';
  // The two parts that fill themselves are shown set by set.
  const bySet = tab === 'playset' || tab === 'leaders';
  const setTabs = bySet || tab === 'off';
  const today = new Date().toISOString().slice(0, 10);
  const partOf = t => (t === 'leaders' ? data.leaders ?? [] : data.playset);
  /** The "All" tab: every card on the list but the missing playset (the alt leaders and the price tabs), most valuable first. */
  const notPlayset = () => [...partOf('leaders').flatMap(s => s.cards), ...data.items].sort(byPrice);
  const copiesOf = it => (tab === 'playset' ? it.short : 1);
  /** What buying `cards` costs, and how many of them have no price yet (sets not out yet, mostly). */
  const costText = cards => {
    const unpriced = cards.filter(c => c.price == null).length;
    if (unpriced === cards.length) return 'no prices yet';
    return `${moneyAndNis(cards.reduce((n, c) => n + copiesOf(c) * (c.price ?? 0), 0))}${unpriced ? ` + ${unpriced} without a price` : ''}`;
  };

  main.innerHTML = html`
    <header class="page-head row">
      <div>
        <h1>WTB <span class="muted h1-sub">want to buy</span></h1>
        <p class="muted"><strong>Missing playset</strong>: the base version of each card you have fewer than 4 of (1 of a leader).
          Other versions don't count toward it. <strong>All</strong>: everything else on the list, at any price.
          <strong>Missing alt leaders</strong>: the alternate-art leaders from boosters and
          starter decks you don't own. The price tabs: cards you put on the list with <strong>WTB</strong> on any card, and your
          Collectr favorites. Prices are TCGplayer market.</p>
      </div>
      <div class="head-actions"><button type="button" class="btn" data-act="picture">Picture of this tab</button></div>
    </header>
    <div class="tabs wtb-tabs" role="tablist" aria-label="WTB list"></div>
    <div class="filters">
      <input class="search" type="search" placeholder="Filter by name, number or set…" value="${q}" aria-label="Filter cards">
      ${setTabs ? html`<select data-set aria-label="Set"></select>` : ''}
    </div>
    <div class="results-head"><span class="count" aria-live="polite"></span></div>
    <div class="wtb-body"></div>
    <details class="panel rules-panel">
      <summary><h2>How these lists are worked out</h2></summary>
      <ul class="rules">
        <li>A playset is 4 copies of a card's <strong>base version</strong>, 1 of a leader. Two base prints and two alternate arts are not a playset.
          Copies of a plain "(Reprint)" of the base card count. DON!! cards are left out. Sets not out yet count as soon as TCGplayer lists their cards.</li>
        <li>The base version is the print from the booster set or starter deck whose code the card number carries (OP01-016 from OP01).
          For promos (P- numbers): of the printings without a prize or special tag, the one you own most of; when you own none, the cheapest.</li>
        <li>Missing alt leaders holds every alternate art, parallel, SP, Heroine Leader and Super Leader print of a leader from booster sets,
          extra boosters, premium boosters and starter decks, whatever its price. Promo sets are left out. Adding a copy takes the card off.</li>
        <li>Turn <strong>WTB</strong> off on a card here to take it off these two lists (it stays off; find it in the "Turned off" tab).
          When you reach a playset the card leaves the list by itself; turn WTB on again (for a 5th copy, say) and it moves to the price tabs.</li>
      </ul>
    </details>`;

  const tabsEl = main.querySelector('.wtb-tabs');
  const body = main.querySelector('.wtb-body');
  const count = main.querySelector('.count');
  const pictureBtn = main.querySelector('[data-act="picture"]');
  const setSelect = main.querySelector('[data-set]');

  const matches = it => {
    const needle = q.trim().toLowerCase();
    return !needle || `${it.name} ${it.number} ${it.set_name} ${it.set_abbr} ${it.reason ?? ''}`.toLowerCase().includes(needle);
  };
  const inBand = (it, b) => BANDS.find(([k]) => k === b)[2](it.price);
  const sections = () =>
    partOf(tab)
      .filter(s => !set || s.key === set)
      .map(s => ({ ...s, cards: s.cards.filter(matches) }))
      .filter(s => s.cards.length);
  const shownList = () => {
    if (bySet) return sections().flatMap(s => s.cards);
    if (tab === 'off') return data.off.filter(it => (!set || it.section === set) && matches(it));
    if (tab === 'all') return notPlayset().filter(matches);
    return data.items.filter(it => inBand(it, tab) && matches(it));
  };
  const link = changes => `#/wtb?${new URLSearchParams(query(changes.tab ?? tab, changes.tab && changes.tab !== tab ? '' : set, q))}`;

  function paintSetSelect() {
    if (!setSelect) return;
    const named = k => [...data.playset, ...partOf('leaders')].find(s => s.key === k) ?? { key: k, name: data.off.find(it => it.section === k).set_name };
    const source = tab === 'off' ? [...new Set(data.off.map(it => it.section))].map(k => ({ ...named(k), count: 0 })) : partOf(tab);
    setSelect.innerHTML = html`<option value="">All sets</option>${source.map(
      s => html`<option value="${s.key}" ${s.key === set ? raw('selected') : ''}>${s.abbr ? `${s.abbr} · ` : ''}${s.name}${s.count ? ` (${s.count})` : ''}</option>`,
    )}`;
  }

  function paint() {
    const inPart = t => partOf(t).reduce((n, s) => n + s.cards.filter(matches).length, 0);
    const tabs = [
      ['playset', 'Missing playset', inPart('playset')],
      ['all', 'All', notPlayset().filter(matches).length],
      ['leaders', 'Missing alt leaders', inPart('leaders')],
    ];
    for (const [b, label] of BANDS) {
      const n = data.items.filter(it => inBand(it, b) && matches(it)).length;
      if (b !== 'none' || n || tab === 'none') tabs.push([b, label, n]);
    }
    const offCount = data.off.filter(matches).length;
    if (offCount || tab === 'off') tabs.push(['off', 'Turned off', offCount]);
    tabsEl.innerHTML = html`${tabs.map(
      ([b, label, n]) => html`<a role="tab" href="${link({ tab: b })}" aria-selected="${b === tab}" class="${b === tab ? 'active' : ''}">${label} <span class="muted small">${n.toLocaleString()}</span></a>`,
    )}`;

    const list = shownList();
    const copies = list.reduce((s, it) => s + copiesOf(it), 0);
    count.textContent = list.length
      ? `${list.length.toLocaleString()} card${list.length === 1 ? '' : 's'}${tab === 'playset' ? ` · ${copies.toLocaleString()} copies to buy` : ''}${tab === 'none' || tab === 'off' ? '' : ` · ${costText(list)}`}`
      : '';
    const empty = q ? 'Nothing here matches.' : set && bySet ? 'Nothing missing from this set.' : tab === 'playset' ? 'You have a playset of every card.' : tab === 'leaders' ? 'You have every alternate-art leader.' : tab === 'all' ? 'Nothing on the list besides the missing playset. WTB on any card puts it here.' : tab === 'off' ? 'Nothing turned off.' : 'Nothing in this price range. WTB on any card puts it here.';
    if (!list.length) body.innerHTML = html`<p class="empty">${empty}</p>`;
    else if (bySet) {
      body.innerHTML = sections()
        .map(
          s => html`
            <section class="wtb-set">
              <h2 class="wtb-set-head"><a href="#/sets/${s.key}">${s.name}</a>
                <span class="muted small">${s.cards.length} card${s.cards.length === 1 ? '' : 's'}${tab === 'playset' ? ` · ${s.cards.reduce((n, c) => n + c.short, 0)} copies` : ''} · ${costText(s.cards)}${String(s.published_on ?? '').slice(0, 10) > today ? ` · out ${fmtDate(s.published_on.slice(0, 10))}` : ''}</span></h2>
              <div class="grid wtb-grid">${raw(s.cards.map(it => tile(it, { playset: tab === 'playset' })).join(''))}</div>
            </section>`,
        )
        .join('');
    } else {
      body.innerHTML = html`<div class="grid wtb-grid">${raw(list.map(it => tile(it, { playset: tab === 'off' && it.need != null })).join(''))}</div>`;
    }
    pictureBtn.disabled = !list.length || tab === 'off';
  }

  const reload = debounce(async () => {
    if (!isCurrent()) return;
    data = await api.wtb();
    if (!isCurrent()) return;
    paintSetSelect();
    paint();
  }, 150);
  window.addEventListener('ledger:wtb', reload);
  // +1 / +4 / −1 change what is missing: fetch the list again.
  const allCards = () => [...[...data.playset, ...partOf('leaders')].flatMap(s => s.cards), ...data.items, ...data.off];
  bindQuickAdd(body, tile => allCards().find(x => x.product_id === Number(tile.dataset.id)), { onChange: () => reload() });

  main.querySelector('.filters .search').addEventListener(
    'input',
    debounce(e => {
      q = e.target.value;
      navigate('/wtb', query(tab, set, q), { replace: true });
      paint();
    }, 150),
  );
  setSelect?.addEventListener('change', e => {
    set = e.target.value;
    navigate('/wtb', query(tab, set, q), { replace: true });
    paint();
  });
  pictureBtn.addEventListener('click', () => {
    const list = shownList();
    if (!list.length) return;
    const playset = tab === 'playset';
    openShareDialog({
      kind: 'WTB',
      items: list.map(it => ({ ...it, quantity: playset ? it.short : 1 })),
      priceDate: data.price_date,
      showQty: playset,
    });
  });

  paintSetSelect();
  paint();
  return () => window.removeEventListener('ledger:wtb', reload);
}
