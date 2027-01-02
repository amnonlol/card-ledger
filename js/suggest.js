// The dropdown of the card search box (Explore and set pages): recent searches, and completions of
// what is being typed. Recent searches are kept on this device, like the theme.
import { html } from './util.js';

// ---------- matching ----------

/** Lower-case words without accents or punctuation: "Monkey.D.Luffy" -> ['monkey', 'd', 'luffy']. */
const wordsOf = text =>
  String(text)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** The text from each of its words on, run together: ['monkeydluffy', 'dluffy', 'luffy']. */
const startsOf = text => wordsOf(text).map((_, i, all) => all.slice(i).join(''));

/** 0 when a word of the text starts with `key` ("luf", "monkey d l"), 1 when it is inside one, else null. */
function rankOf(starts, key) {
  if (starts.some(s => s.startsWith(key))) return 0;
  return key.length >= 3 && starts[0]?.includes(key) ? 1 : null;
}

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Prepare the answer of /api/search-terms for `completions`. The order within each kind is kept. */
export function indexTerms(terms) {
  const index = (rows, detail) => rows.map(([text, extra]) => ({ text, detail: detail(extra), starts: startsOf(text) }));
  return {
    names: index(terms.names, () => ''),
    types: index(terms.types, () => 'Type'),
    sealed: index(terms.sealed, () => 'Sealed product'),
    numbers: index(terms.numbers, name => name),
  };
}

// How many of each kind to offer, by the product type searched.
const OFFER = {
  cards: [['names', 6], ['types', 3], ['numbers', 8]],
  sealed: [['sealed', 8]],
  all: [['names', 4], ['types', 2], ['sealed', 4], ['numbers', 8]],
};

/** Up to `limit` terms ({ text, detail }) that complete `query`, whatever its punctuation: "monkey d lu". */
export function completions(index, query, { type = 'cards', limit = 8 } = {}) {
  const key = wordsOf(query).join('');
  if (!key) return [];
  const hits = [];
  let whole = false; // the text is a term itself
  for (const [kind, max] of OFFER[type] ?? OFFER.cards) {
    // "op" would only list the first cards of OP01.
    if (kind === 'numbers' && !/\d/.test(key)) continue;
    const found = [];
    for (const term of index[kind]) {
      if (same(term.text, query)) {
        whole = true;
        continue;
      }
      const rank = rankOf(term.starts, key);
      if (rank === 0 || (rank === 1 && kind !== 'numbers')) found.push({ ...term, rank });
    }
    hits.push(...found.sort((a, b) => a.rank - b.rank).slice(0, max));
  }
  // The middle of a word only counts when nothing starts with the text: "uta" is not after "Haruta".
  const starting = hits.filter(t => t.rank === 0);
  return (starting.length || whole ? starting : hits)
    .slice(0, limit)
    .map(({ text, detail }) => ({ text, detail }));
}

// ---------- recent searches ----------

const RECENT_KEY = 'recentSearches';
const RECENT_MAX = 10;

/** `list` with `text` first, once whatever its case. Single letters are not worth keeping. */
export function withRecent(list, text) {
  const q = text.trim();
  return q.length < 2 ? list : [q, ...list.filter(r => !same(r, q))].slice(0, RECENT_MAX);
}

export function recentSearches() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY));
    return Array.isArray(list) ? list.filter(r => typeof r === 'string') : [];
  } catch {
    return [];
  }
}

function saveRecent(list) {
  try {
    if (list.length) localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    else localStorage.removeItem(RECENT_KEY);
  } catch {
    // Storage full or blocked: searching works the same without it.
  }
}

// ---------- the dropdown ----------

const ICONS = {
  recent: html`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M8 4.6V8l2.4 1.6"/></svg>`,
  term: html`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.7"/><path d="m10.6 10.6 3.2 3.2"/></svg>`,
};

let nextId = 0;

/**
 * Put the dropdown under `input` (inside a .search-box). `terms()` resolves to the index to complete
 * from, or null; `type()` is the product type searched. `onPick()` runs once a pick is in the box, and
 * `onDone()` when a search is finished: a pick, Enter, or leaving the box. The caller decides which of
 * those to `record(text)`.
 */
export function mountSuggest(input, { terms, type, onPick, onDone }) {
  const id = `suggest-${++nextId}`;
  const panel = document.createElement('div');
  panel.className = 'suggest';
  panel.hidden = true;
  input.after(panel);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', id);
  input.setAttribute('aria-expanded', 'false');

  let items = [];
  let active = -1;
  let typed = false; // typing asks for completions; only opening the box lists the recent searches
  let token = 0;

  function close() {
    token++;
    panel.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function paint(next, { recentOnly }) {
    items = next;
    if (!items.length) return close();
    active = -1;
    input.removeAttribute('aria-activedescendant');
    panel.innerHTML = html`
      ${recentOnly
        ? html`<div class="suggest-head"><span>Recent searches</span><button type="button" class="link-btn" data-clear>Clear all</button></div>`
        : ''}
      <ul role="listbox" id="${id}" aria-label="${recentOnly ? 'Recent searches' : 'Suggestions'}">${items.map(
        (it, i) => html`
          <li role="option" class="suggest-item" id="${id}-${i}" data-i="${i}" aria-selected="false">
            ${it.recent ? ICONS.recent : ICONS.term}
            <span class="suggest-text">${it.text}</span>
            ${it.recent
              ? html`<button type="button" class="suggest-remove" data-remove tabindex="-1" title="Remove from recent searches (Shift+Delete)" aria-label="Remove ${it.text} from recent searches">✕</button>`
              : it.detail
                ? html`<span class="suggest-detail">${it.detail}</span>`
                : ''}
          </li>`,
      )}</ul>`;
    panel.scrollTop = 0;
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  async function open() {
    const run = ++token;
    const text = input.value.trim();
    const asRecent = r => ({ text: r, recent: true });
    const others = recentSearches().filter(r => !same(r, text));
    if (!typed || !text) {
      terms(); // have them ready for the first letter
      return paint(others.map(asRecent), { recentOnly: true });
    }
    const key = wordsOf(text).join('');
    const recent = key ? others.filter(r => rankOf(startsOf(r), key) === 0).slice(0, 3) : [];
    const index = await terms();
    if (run !== token || document.activeElement !== input) return;
    const more = index ? completions(index, text, { type: type() }).filter(t => !recent.some(r => same(r, t.text))) : [];
    paint([...recent.map(asRecent), ...more].slice(0, 8), { recentOnly: false });
  }

  function highlight(i) {
    active = i;
    for (const li of panel.querySelectorAll('[data-i]')) li.setAttribute('aria-selected', String(Number(li.dataset.i) === i));
    const li = panel.querySelector(`[data-i="${i}"]`);
    if (li) input.setAttribute('aria-activedescendant', li.id);
    else input.removeAttribute('aria-activedescendant');
    li?.scrollIntoView({ block: 'nearest' });
  }

  function pick(i) {
    input.value = items[i].text;
    typed = false;
    close();
    onPick();
    // On a phone, put the keyboard away so the results show. Leaving the box also calls onDone.
    if (matchMedia('(hover: none)').matches) input.blur();
    else onDone();
  }

  function forget(i) {
    saveRecent(recentSearches().filter(r => !same(r, items[i].text)));
    open();
  }

  input.addEventListener('focus', () => {
    typed = false;
    open();
  });
  input.addEventListener('click', () => {
    if (panel.hidden) open();
  });
  input.addEventListener('input', () => {
    typed = true;
    open();
  });
  input.addEventListener('blur', () => {
    close();
    onDone();
  });
  input.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (panel.hidden) return void open();
      // One step past either end is the box itself.
      const step = e.key === 'ArrowDown' ? 1 : -1;
      highlight(((active + 1 + step + items.length + 1) % (items.length + 1)) - 1);
    } else if (e.key === 'Enter') {
      if (!panel.hidden && active >= 0) {
        e.preventDefault();
        pick(active);
      } else {
        close();
        onDone();
      }
    } else if (e.key === 'Escape' && !panel.hidden) {
      e.preventDefault(); // the first Escape closes the list, the next one empties the box
      close();
    } else if (e.key === 'Delete' && e.shiftKey && !panel.hidden && items[active]?.recent) {
      e.preventDefault();
      forget(active);
    }
  });
  // Pressing in the list must not take the focus out of the box, which would close it before the click.
  panel.addEventListener('mousedown', e => e.preventDefault());
  panel.addEventListener('click', e => {
    if (e.target.closest('[data-clear]')) {
      saveRecent([]);
      return close();
    }
    const li = e.target.closest('[data-i]');
    if (!li) return;
    if (e.target.closest('[data-remove]')) forget(Number(li.dataset.i));
    else pick(Number(li.dataset.i));
  });

  return {
    /** Remember a finished search. */
    record: text => saveRecent(withRecent(recentSearches(), text)),
  };
}
