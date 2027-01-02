import { api } from '../api.js';
import { navigate } from '../app.js';
import { fmtDate, html, imageUrl, inShekels, money, raw, valuesHidden } from '../util.js';
import { mountExplorer } from './components.js';

function bar(value, max, { name, label, text, cls = '' }) {
  const pctDone = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return html`
    <div class="progress ${cls}" role="img" aria-label="${label}">
      <span class="progress-label" aria-hidden="true">${name}</span>
      <div class="bar"><span style="width:${pctDone}%"></span></div>
      <span class="progress-text">${text}</span>
    </div>`;
}

/** Different cards owned, and copies toward a playset of every card number. */
export function setProgress(s) {
  return html`
    ${bar(s.owned_unique, s.card_count, {
      name: 'Cards',
      label: `${s.owned_unique} of ${s.card_count} cards collected`,
      text: `${s.owned_unique}/${s.card_count}`,
    })}
    ${s.playset_cards
      ? bar(s.playset_owned, s.playset_target, {
          name: 'Playset',
          cls: 'playset',
          label: `Playset: ${s.playset_owned} of ${s.playset_target} copies; ${s.playset_complete} of ${s.playset_cards} card numbers complete`,
          text: `${s.playset_owned}/${s.playset_target}`,
        })
      : ''}`;
}

/**
 * What a set costs, as [label, amount, tooltip]: All (one of every card), Playset (4 of each ordinary
 * card, 1 of each leader) and Owned (your copies). Owned is left out while values are hidden.
 */
function setCosts(s) {
  const at = s.kind === 'unlisted' ? "at Collectr's prices" : 'at TCGplayer market';
  const costs = [];
  if (s.set_value) costs.push(['All', s.set_value, `One of every card in the set, alternate arts and parallels included, ${at}`]);
  if (s.playset_cost) {
    costs.push(['Playset', s.playset_cost, `4 copies of the ordinary print of every card and 1 of each leader, ${at}. Alternate arts, parallels, SPs and DON!! cards are left out.`]);
  }
  if (s.owned_value != null && s.card_count && !valuesHidden()) costs.push(['Owned', s.owned_value, `The cards of this set in your collection, every copy counted, ${at}`]);
  return costs;
}

const shortName = name => name.replace(/^[A-Z0-9-]+(?: [A-Z]+)?: /, '');

// Shown on the page of each product-line category.
const LINE_NOTE =
  'One set per product or promo source: the cards TCGplayer names after it, such as “Ain (Premium Card Collection -Best Selection Vol. 3-)”, and the sealed product itself. The cards also stay in the TCGplayer set that lists them.';
const KIND_NOTES = {
  tournament: `${LINE_NOTE} Events without a sealed product, such as the Treasure Cup or regionals, gather every card tagged with that event.`,
  campaign: `${LINE_NOTE} Sources without a sealed product gather every card tagged with that promotion.`,
  unlisted:
    'Cards in your collection that TCGplayer does not list, such as Japanese and Chinese promos. They come from your Collectr portfolio, with Collectr’s price on the date shown; those prices do not update by themselves.',
  promo: 'TCGplayer’s promo groups, and “Promos (P-XXX)”, which gathers every P- numbered card from whichever group lists it.',
};

function setMeta(s) {
  if (s.kind === 'unlisted') return html`<span class="muted">Priced by Collectr</span>`;
  if (s.line) {
    const sealed = s.sealed?.[0];
    return sealed
      ? html`Sealed product<span class="muted"> · ${money(sealed.price)} ${inShekels(sealed.price)}</span>`
      : html`<span class="muted">Promo cards</span>`;
  }
  return html`${s.abbreviation || ''}${s.published_on ? html`<span class="muted"> · ${fmtDate(s.published_on)}</span>` : html`<span class="muted"> · all sets</span>`}`;
}

function setTile(s) {
  return html`
    <a class="set-tile${s.virtual ? ' virtual' : ''}" href="#/sets/${s.group_id}">
      <div class="set-cover">${s.cover_image ? html`<img loading="lazy" src="${imageUrl(s.cover_image, 200)}" alt="">` : ''}</div>
      <div class="set-body">
        <div class="set-abbr-line">${setMeta(s)}</div>
        <div class="set-name">${shortName(s.name)}</div>
        ${s.card_count ? setProgress(s) : html`<div class="muted small">${s.sealed_count} sealed products</div>`}
        <div class="muted small set-costs">${setCosts(s).map(([label, amount, title]) => html`<span title="${title}">${label}: <b>${money(amount, { whole: true })}</b> ${inShekels(amount, { whole: true })}</span>`)}</div>
      </div>
    </a>`;
}

/** A category on the Sets page: its newest cover, how many sets, and cards collected across them. */
function kindTile(kind, sets) {
  const counted = sets.filter(s => !s.virtual);
  const owned = counted.reduce((n, s) => n + s.owned_unique, 0);
  const total = counted.reduce((n, s) => n + s.card_count, 0);
  // An unreleased set often has no picture yet: take the cover of the newest released one.
  const today = new Date().toISOString().slice(0, 10);
  const released = s => !s.published_on || s.published_on.slice(0, 10) <= today;
  const cover = (sets.find(s => s.cover_image && released(s)) ?? sets.find(s => s.cover_image))?.cover_image;
  const newest = counted[0] ?? sets[0];
  return html`
    <a class="set-tile kind-tile" href="#/sets/kind/${kind.kind}">
      <div class="set-cover">${cover ? html`<img loading="lazy" src="${imageUrl(cover, 200)}" alt="">` : ''}</div>
      <div class="set-body">
        <div class="set-name">${kind.label}</div>
        <div class="muted small">${sets.length} set${sets.length === 1 ? '' : 's'}</div>
        ${total ? bar(owned, total, { name: 'Cards', label: `${owned} of ${total} cards collected`, text: `${owned}/${total}` }) : ''}
        <div class="muted small kind-newest">${newest.kind === 'unlisted' ? 'Priced by Collectr' : `Newest: ${shortName(newest.name)}`}</div>
      </div>
    </a>`;
}

const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Every word of `q` in the set's code or name, ignoring case and punctuation: "op 01", "treasure cup 25". */
export function setMatcher(q) {
  const words = String(q || '').split(/\s+/).map(norm).filter(Boolean);
  return s => {
    const hay = norm(`${s.abbreviation || ''} ${s.name}`);
    return words.every(w => hay.includes(w));
  };
}

function toolbar({ q, placeholder, hiddenSealed, showSealed }) {
  return html`
    <div class="filters set-search" role="search">
      <input class="search" type="search" placeholder="${placeholder}" value="${q || ''}" aria-label="Search sets" autocomplete="off">
      ${hiddenSealed
        ? html`<label class="check"><input type="checkbox" data-action="sealed" ${showSealed ? raw('checked') : ''}> Show sets with only sealed products (${hiddenSealed})</label>`
        : ''}
    </div>
    <div class="results-head"><span class="count" aria-live="polite"></span></div>
    <div class="set-results"></div>`;
}

/**
 * Search box, sealed-only checkbox and the tiles below them. On the Sets page (no `kind`) an
 * empty search shows the categories; a search shows matching sets from every category.
 */
function mountSetBrowser(main, data, { path, kind = null }) {
  const input = main.querySelector('.set-search .search');
  const sealedBox = main.querySelector('[data-action="sealed"]');
  const results = main.querySelector('.set-results');
  const count = main.querySelector('.results-head .count');
  const kinds = kind ? [kind] : data.kinds;

  function paint() {
    const q = input.value.trim();
    const showSealed = !!sealedBox?.checked;
    const pool = data.sets.filter(s => (!kind || s.kind === kind.kind) && (showSealed || s.card_count));
    if (!kind && !q) {
      const tiles = kinds.map(k => [k, pool.filter(s => s.kind === k.kind)]).filter(([, sets]) => sets.length);
      count.textContent = `${tiles.length} kinds of set`;
      results.innerHTML = html`<div class="set-grid">${tiles.map(([k, sets]) => kindTile(k, sets))}</div>`;
      return;
    }
    const hits = q ? pool.filter(setMatcher(q)) : pool;
    count.textContent = `${hits.length} set${hits.length === 1 ? '' : 's'}${q ? ` matching “${q}”` : ''}`;
    if (!hits.length) {
      results.innerHTML = html`<p class="empty">No sets match “${q}”.</p>`;
      return;
    }
    if (kind) {
      results.innerHTML = html`<div class="set-grid">${hits.map(setTile)}</div>`;
      return;
    }
    results.innerHTML = kinds
      .map(k => {
        const sets = hits.filter(s => s.kind === k.kind);
        if (!sets.length) return '';
        return html`
          <section class="set-section">
            <h2><a href="#/sets/kind/${k.kind}">${k.label}</a> <span class="muted small">${sets.length}</span></h2>
            <div class="set-grid">${sets.map(setTile)}</div>
          </section>`;
      })
      .join('');
  }

  // Keep the search in the address, so Back returns to it, without re-rendering the page.
  const remember = () => navigate(path, { q: input.value.trim(), sealed: sealedBox?.checked ? '1' : '' }, { replace: true });
  input.addEventListener('input', () => {
    remember();
    paint();
  });
  sealedBox?.addEventListener('change', () => {
    remember();
    paint();
  });
  paint();
}

export async function renderSets(main, { query, isCurrent }) {
  const data = await api.sets();
  if (!isCurrent()) return;
  main.innerHTML = html`
    <header class="page-head">
      <h1>Sets</h1>
      <p class="muted">Every One Piece Card Game set on TCGplayer, and the product lines it files under promos: premium card collections,
        tins and double packs, gift sets, illustration boxes, tournament and event packs. <strong>Cards</strong> counts the different cards you own,
        each version separately. <strong>Playset</strong> counts copies toward 4 of every card number (1 of each leader), where any version or
        reprint of that number counts. DON!! cards are left out. At market price, <strong>All</strong> is one of every card,
        <strong>Playset</strong> is 4 of every ordinary card and 1 of each leader${valuesHidden() ? '' : html`, and <strong>Owned</strong> is what your copies are worth`}.</p>
    </header>
    ${toolbar({
      q: query.q,
      placeholder: 'Search all sets: OP01, Romance Dawn, Treasure Cup…',
      hiddenSealed: data.sets.filter(s => !s.card_count).length,
      showSealed: query.sealed === '1',
    })}`;
  mountSetBrowser(main, data, { path: '/sets' });
}

export async function renderSetKind(main, { params, query, isCurrent }) {
  const data = await api.sets();
  if (!isCurrent()) return;
  const kind = data.kinds.find(k => k.kind === params[0]);
  if (!kind) {
    main.innerHTML = html`
      <nav class="crumbs"><a href="#/sets">Sets</a></nav>
      <p class="empty">There is no kind of set called “${params[0]}”. <a href="#/sets">See all sets</a>.</p>`;
    return;
  }
  const sets = data.sets.filter(s => s.kind === kind.kind);
  main.innerHTML = html`
    <nav class="crumbs"><a href="#/sets">Sets</a> / <span>${kind.label}</span></nav>
    <header class="page-head">
      <h1>${kind.label}</h1>
      ${KIND_NOTES[kind.kind] || kind.line ? html`<p class="muted">${KIND_NOTES[kind.kind] || LINE_NOTE}</p>` : ''}
    </header>
    ${toolbar({
      q: query.q,
      placeholder: `Search ${kind.label[0].toLowerCase()}${kind.label.slice(1)}…`,
      hiddenSealed: sets.filter(s => !s.card_count).length,
      showSealed: query.sealed === '1',
    })}`;
  mountSetBrowser(main, data, { path: `/sets/kind/${kind.kind}`, kind });
}

function setSubtitle(set) {
  if (set.virtual) return 'Every P- numbered promo, from whichever TCGplayer set lists it';
  if (set.kind === 'unlisted') return 'Your cards that TCGplayer does not list, at Collectr’s prices';
  if (set.line) return html`The cards TCGplayer names after “${set.name}”`;
  return html`Released ${fmtDate(set.published_on)}`;
}

export async function renderSet(main, { params, query, isCurrent }) {
  const id = /^\d+$/.test(params[0]) ? Number(params[0]) : params[0];
  const [set, setsData] = await Promise.all([api.set(id), api.sets()]);
  if (!isCurrent()) return;
  const kind = setsData.kinds.find(k => k.kind === set.kind);
  const playsetPct = set.playset_target ? Math.floor((set.playset_owned / set.playset_target) * 100) : 0;
  main.innerHTML = html`
    <nav class="crumbs"><a href="#/sets">Sets</a> /
      ${kind ? html`<a href="#/sets/kind/${kind.kind}">${kind.label}</a> / ` : ''}<span>${set.abbreviation || shortName(set.name)}</span></nav>
    <header class="set-head">
      <div>
        <h1>${set.name}</h1>
        <p class="muted">${setSubtitle(set)}
          · ${set.card_count} cards${set.sealed_count ? html` · ${set.sealed_count} sealed products (choose “Sealed products” below to see them)` : ''}</p>
        ${set.sealed?.length
          ? html`<p class="small set-sealed">Sealed: ${raw(
              set.sealed.map(p => html`<a href="#/card/${p.product_id}">${p.name}</a> <span class="muted">${money(p.price)} ${inShekels(p.price)}</span>`).join(' · '),
            )}</p>`
          : ''}
      </div>
      <div class="stat-row">
        <div class="stat"><span class="stat-label">Collected</span><span class="stat-value">${set.owned_unique}/${set.card_count}</span></div>
        ${set.playset_cards
          ? html`<div class="stat" title="4 copies of every card number, 1 of each leader; any version counts"><span class="stat-label">Playset</span><span class="stat-value">${set.playset_owned}/${set.playset_target}</span>
              <span class="muted small">${playsetPct}% · ${set.playset_complete}/${set.playset_cards} card numbers complete</span></div>`
          : ''}
        ${setCosts(set).length
          ? html`<dl class="stat set-cost-list">${setCosts(set).map(([label, amount, title]) => html`<div title="${title}"><dt>${label}:</dt><dd>${money(amount)} ${inShekels(amount)}</dd></div>`)}</dl>`
          : ''}
      </div>
    </header>
    <div id="explorer"></div>`;
  return mountExplorer(main.querySelector('#explorer'), { query, fixedSet: id, setsData, isCurrent });
}
