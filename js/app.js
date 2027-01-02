import { api } from './api.js';
import { debounce, fmtDate, handleImageErrors, setShekelRate, timeAgo, toast } from './util.js';
import { renderBuy } from './views/buy.js';
import { renderCard } from './views/card.js';
import { renderChangelist } from './views/changelist.js';
import { renderCollection } from './views/collection.js';
import { renderExplore } from './views/explore.js';
import { renderLuffys } from './views/luffys.js';
import { renderSet, renderSetKind, renderSets } from './views/sets.js';
import { renderSell } from './views/sell.js';
import { renderSettings } from './views/settings.js';
import { renderWtb } from './views/wtb.js';
import { renderWts } from './views/wts.js';
import { initWtbToggles, loadWtbState } from './wtbtoggle.js';

// ---------- shared state ----------

export const state = {
  status: null,
  settings: null,
  portfolios: [],
  get portfolioId() {
    const stored = Number(localStorage.getItem('portfolioId'));
    return this.portfolios.some(p => p.id === stored) ? stored : this.portfolios[0]?.id ?? null;
  },
  set portfolioId(id) {
    localStorage.setItem('portfolioId', String(id));
  },
};

export async function refreshPortfolios() {
  state.portfolios = await api.portfolios();
  return state.portfolios;
}

/** Show how many cards are on the WTS list in the nav. `summary` is { count } from the API, else fetched. */
export async function paintWtsCount(summary = null) {
  const el = document.getElementById('wts-count');
  try {
    const count = summary ? summary.count : (await api.wts()).items.length;
    el.textContent = count ? String(count) : '';
    el.hidden = !count;
    el.title = count ? `${count} card${count === 1 ? '' : 's'} on your WTS list` : '';
  } catch {
    // The count is a convenience; the WTS page shows the list itself.
  }
}

/**
 * The Changelist count in the nav: in the web copy, the changes on this phone not on the PC yet;
 * on the PC, the changes from the phone waiting for a decision (conflicts).
 */
export async function paintChangelistCount() {
  const el = document.getElementById('changelist-count');
  try {
    const data = await api.changelist();
    const count = api.readOnly ? data.ops.length : data.waiting;
    el.textContent = count ? String(count) : '';
    el.hidden = !count;
    el.classList.toggle('warn', !api.readOnly && count > 0);
    el.title = !count ? '' : api.readOnly ? `${count} change${count === 1 ? '' : 's'} not on the PC yet` : `${count} change${count === 1 ? '' : 's'} from the phone waiting for you`;
  } catch {
    // The count is a convenience; the Changelist page shows the list itself.
  }
}

// ---------- routing ----------

const routes = [
  [/^\/?$/, renderExplore, 'explore'],
  [/^\/sets\/?$/, renderSets, 'sets'],
  [/^\/sets\/kind\/([a-z-]+)$/, renderSetKind, 'sets'],
  // A TCGplayer group id, "promos", or a product line such as "premium-card-collection-uta".
  [/^\/sets\/([a-z0-9-]+)$/, renderSet, 'sets'],
  [/^\/card\/(\d+)$/, renderCard, 'explore'],
  [/^\/collection(?:\/(\d+))?$/, renderCollection, 'collection'],
  [/^\/luffys$/, renderLuffys, 'luffys'],
  [/^\/sell$/, renderSell, 'sell'],
  [/^\/wts$/, renderWts, 'wts'],
  [/^\/buy$/, renderBuy, 'buy'],
  [/^\/wtb$/, renderWtb, 'wtb'],
  [/^\/changelist$/, renderChangelist, 'changelist'],
  [/^\/settings$/, renderSettings, 'settings'],
];

let cleanup = null;
let renderToken = 0;

export function parseHash() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = hash.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(query)) };
}

export function navigate(path, query = {}, { replace = false } = {}) {
  const qsPart = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null)).toString();
  const target = `#${path}${qsPart ? `?${qsPart}` : ''}`;
  if (replace) history.replaceState(null, '', target);
  else location.hash = target;
}

async function route() {
  const token = ++renderToken;
  const { path, query } = parseHash();
  const main = document.getElementById('main');
  if (typeof cleanup === 'function') cleanup();
  cleanup = null;

  const match = routes.find(([re]) => re.test(path));
  if (!match) {
    main.innerHTML = '<section class="panel"><h1>Page not found</h1><p><a href="#/">Back to search</a></p></section>';
    return;
  }
  const [re, view, nav] = match;
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === nav));
  const params = re.exec(path).slice(1);
  try {
    const result = await view(main, { params, query, isCurrent: () => token === renderToken });
    if (token === renderToken) cleanup = result || null;
  } catch (err) {
    if (token !== renderToken) return;
    console.error(err);
    main.innerHTML = '';
    const p = document.createElement('section');
    p.className = 'panel error';
    p.innerHTML = '<h1>Something went wrong</h1>';
    const msg = document.createElement('p');
    msg.textContent = err.message;
    p.appendChild(msg);
    main.appendChild(p);
  }
  if (token === renderToken) window.scrollTo({ top: 0 });
}

export function rerender() {
  route();
}

/**
 * An Undo pressed in a toast can outlive the page that showed it. When that page is gone, redraw
 * the S2S, WTS, S2B or WTB page now showing, if any, so it reflects the change.
 */
export function rerenderTradePage() {
  if (/^\/(sell|wts|wtb|buy)$/.test(parseHash().path)) rerender();
}

// ---------- sync status ----------

let pollTimer;
let wasRunning = false;

/** Changes from the phone come in by themselves: say so, and show them unless the page is being used. */
async function noticePhoneChanges(before, now) {
  const came = (now?.received ?? 0) - (before?.received ?? 0);
  if (!before || came <= 0) return;
  const clash = now.waiting - before.waiting;
  if (clash > 0) {
    toast(`${clash} change${clash === 1 ? '' : 's'} from your phone clash${clash === 1 ? 'es' : ''} with the PC: choose a side.`, 'error', {
      action: { label: 'Open Changelist', onClick: () => navigate('/changelist') },
    });
  } else toast(`${came} change${came === 1 ? '' : 's'} came in from your phone.`, 'success');
  paintWtsCount();
  paintChangelistCount();
  loadWtbState({ fresh: true });
  if (document.querySelector('dialog[open]') || document.activeElement?.matches('input, select, textarea')) return;
  const top = window.scrollY;
  await route();
  window.scrollTo({ top });
}

export async function refreshStatus() {
  const before = state.status?.phone;
  try {
    state.status = await api.status();
  } catch {
    return;
  }
  noticePhoneChanges(before, state.status.phone);
  setShekelRate(state.status.catalog.shekel);
  renderStatus();
  const running = !!state.status.jobs.running;
  if (wasRunning && !running) {
    const last = state.status.jobs.last;
    if (last?.ok) {
      const r = last.result || {};
      if (last.kind === 'sync') {
        toast(r.status === 'skipped' ? 'Prices are already up to date.' : `Catalog updated: ${r.products ?? 0} products, prices for ${r.priceDate ?? ''}.`, 'success');
      } else {
        toast(`Price history: ${r.imported ?? 0} days added.`, 'success');
      }
      if (r.status !== 'skipped') rerender();
    } else if (last) {
      toast(`${last.kind === 'sync' ? 'Update' : 'Backfill'} failed: ${last.error}`, 'error');
    }
  }
  wasRunning = running;
  clearTimeout(pollTimer);
  pollTimer = setTimeout(refreshStatus, running ? 2000 : 60000);
}

function renderStatus() {
  const el = document.getElementById('sync-status');
  const s = state.status;
  if (!s) return;
  const job = s.jobs.running;
  el.textContent = '';
  const text = document.createElement('span');
  if (job) {
    const p = job.progress;
    el.dataset.state = 'running';
    text.textContent =
      job.kind === 'backfill'
        ? `Loading history ${p?.current ?? 0}/${p?.total ?? '?'}…`
        : p?.phase === 'downloading'
          ? `Updating ${p.current}/${p.total}…`
          : p?.phase === 'cardmarket'
            ? 'Updating Cardmarket prices…'
            : p?.phase === 'exchange rate'
              ? 'Updating the euro rate…'
              : 'Checking for new prices…';
  } else {
    el.dataset.state = s.catalog.price_date ? 'idle' : 'empty';
    text.textContent = s.catalog.price_date ? `Prices ${fmtDate(s.catalog.price_date)}` : 'No data yet';
    el.title = s.lastSync ? `Last update ${timeAgo(s.lastSync.finished_at)}. TCGplayer data via TCGCSV.` : '';
  }
  el.appendChild(text);
}

export function startPolling() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(refreshStatus, 500);
}

// ---------- theme ----------

function initTheme() {
  const saved = localStorage.getItem('theme');
  if (saved) document.documentElement.dataset.theme = saved;
  document.getElementById('theme-toggle').addEventListener('click', () => {
    const dark =
      document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('theme', next);
    rerender();
  });
}

// ---------- boot ----------

async function boot() {
  initTheme();
  handleImageErrors();
  document.getElementById('sync-status').addEventListener('click', () => navigate('/settings'));
  [state.settings] = await Promise.all([api.settings(), refreshPortfolios()]);
  await refreshStatus();
  initWtbToggles();
  loadWtbState();
  paintWtsCount();
  paintChangelistCount();
  window.addEventListener('ledger:changed', debounce(() => paintChangelistCount(), 300));
  window.addEventListener('hashchange', route);
  route();
}

boot().catch(err => {
  document.getElementById('main').textContent = `Could not start: ${err.message}`;
});
