// The Luffys tab: the owner's binder of one Luffy per product, set or event (src/luffys.js), shown as
// 3x3 pages, one at a time. Cards not owned are grey, a card the catalog does not have is a question
// mark, and a pocket's other versions come up on hover (or from its "+2" button).
// Pockets are removed and changed here; cards are added from their own page (luffyplace.js).
import { api } from '../api.js';
import { navigate, parseHash, rerender } from '../app.js';
import { debounce, fmtDate, html, imageUrl, money, priceTitle, raw, toast } from '../util.js';
import { loadWtbState, wtbButton } from '../wtbtoggle.js';

const PER_PAGE = 9;
const MONTH = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', timeZone: 'UTC' });

/** "Dec 2, 2022", or "Dec 2022" when only the month is known. */
export const pocketDate = date => (/^\d{4}-\d{2}$/.test(date ?? '') ? MONTH.format(new Date(`${date}-01T00:00:00Z`)) : date ? fmtDate(date) : '');

/** What a server started before this tab existed answers; the page then says to restart it. */
export const isOldServer = err => /No such endpoint/.test(err.message);

/** What tells a version apart: "Alternate Art · Manga" of "Monkey.D.Luffy (119) (Alternate Art) (Manga)". */
export function versionName(card) {
  const name = card.name.replace(/\[([^\]]*)\]/g, '($1)');
  const tags = [...name.matchAll(/\(([^()]*)\)/g)].map(m => m[1].trim()).filter(t => t && !/^\d+$/.test(t) && t !== card.number);
  const plain = name.replace(/\s*(?:\(|\s-\s*[A-Z]+\d*-\d+).*$/, '');
  return [...(plain === 'Monkey.D.Luffy' ? [] : [plain]), ...tags].join(' · ') || card.number || card.name;
}

const art = (card, size) => (card.image_url ? html`<img loading="lazy" src="${imageUrl(card.image_url, size)}" alt="${card.name}">` : html`<span class="noimg">${card.name}<br>No image</span>`);
const cardTitle = card => `${card.name}${card.number && !card.name.includes(card.number) ? ` (${card.number})` : ''}\n${card.owned ? `You have ${card.owned}` : 'Not in your collection'}${card.price == null ? '' : `, ${money(card.price)}`}`;

/** The WTB button. The binder only takes cards, never sealed products, so its API does not say is_card. */
const wtb = card => wtbButton({ ...card, is_card: true });

function pocket(slot) {
  const { card, alts } = slot;
  const missing = card && !card.owned;
  const altOwned = missing && alts.some(a => a.owned > 0);
  return html`
    <article class="lb-pocket ${missing ? 'is-missing' : ''} ${card ? '' : 'is-unknown'}" data-key="${slot.key}">
      <div class="lb-art">
        ${card
          ? html`<a class="lb-card" href="#/card/${card.product_id}" title="${cardTitle(card)}">${art(card, 400)}</a>`
          : html`<div class="lb-card lb-question" title="This card is not in the catalog"><span aria-hidden="true">?</span><span class="lb-question-number">${slot.number ?? ''}</span><span class="visually-hidden">Card not found</span></div>`}
        ${card ? wtb(card) : ''}
        ${alts.length
          ? html`<button type="button" class="lb-more ${altOwned ? 'has-owned' : ''}" data-act="alts" aria-expanded="false" title="${altOwned ? 'You have another version' : 'Other versions'}" aria-label="${alts.length} other version${alts.length === 1 ? '' : 's'}${altOwned ? ', one of them yours' : ''}">${altOwned ? '✓ ' : ''}+${alts.length}</button>`
          : ''}
        <div class="lb-actions">
          <button type="button" class="qa" data-act="change" aria-label="Change the Luffy of ${slot.label}">Change</button>
          <button type="button" class="qa" data-act="remove" aria-label="Remove ${slot.label} from the binder">Remove</button>
        </div>
      </div>
      <div class="lb-text">
        <h3 class="lb-label">${slot.label}</h3>
        <p class="lb-date">${pocketDate(slot.date)}</p>
        <p class="lb-note">${slot.note}</p>
      </div>
    </article>`;
}

export async function renderLuffys(main, { query, isCurrent }) {
  let binder;
  try {
    [binder] = await Promise.all([api.luffys(), loadWtbState()]);
  } catch (err) {
    if (!isOldServer(err)) throw err;
    if (isCurrent()) main.innerHTML = '<section class="panel"><h1>Luffys</h1><p>Restart Card Ledger to open this tab: the one running started before it was added.</p></section>';
    return null;
  }
  if (!isCurrent()) return null;

  const pageOf = index => Math.floor(index / PER_PAGE) + 1;
  const pages = () => Math.max(1, Math.ceil(binder.slots.length / PER_PAGE));
  const inRange = page => Math.min(Math.max(1, Math.floor(page) || 1), pages());
  const pageSlots = page => binder.slots.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const target = query.at ? binder.slots.findIndex(s => s.key === query.at) : -1;
  let at = inRange(target >= 0 ? pageOf(target) : Number(query.page)); // the page shown, from 1

  main.innerHTML = html`
    <header class="page-head lb-head">
      <h1>Luffys</h1>
      <p class="muted" id="lb-count"></p>
      <p class="muted lb-legend">Grey: not in your collection. <b class="lb-more is-sample">+2</b> other versions, ✓ when one of them is yours: point at the card to see them. To add a card, open its page.</p>
    </header>
    <div class="lb-binder">
      <div class="lb-pager" data-pager></div>
      <div id="lb-page"></div>
      <div class="lb-pager" data-pager></div>
      <div class="lb-pop" id="lb-pop" hidden></div>
    </div>`;
  const pageEl = main.querySelector('#lb-page');
  const pop = main.querySelector('#lb-pop');

  const slotOf = el => binder.slots.find(s => s.key === el.closest('.lb-pocket')?.dataset.key);

  function paint() {
    hidePop();
    at = inRange(at);
    const shown = pageSlots(at);
    main.querySelector('#lb-count').textContent =
      `You have ${binder.owned} of ${binder.slots.length}${binder.other ? `, and another version of ${binder.other} more` : ''}.${binder.unknown ? ` ${binder.unknown} ${binder.unknown === 1 ? 'is a question mark' : 'are question marks'}: cards the catalog does not have.` : ''}`;
    pageEl.innerHTML = html`
      <section class="lb-page" aria-label="Page ${at}">
        ${shown.map(pocket)}
        ${Array.from({ length: PER_PAGE - shown.length }, () => html`<div class="lb-pocket is-empty" aria-hidden="true"><div class="lb-art"></div></div>`)}
      </section>`;

    const years = page => {
      const dates = pageSlots(page).map(x => x.date).filter(Boolean);
      const [a, b] = [dates[0]?.slice(0, 7), dates.at(-1)?.slice(0, 7)].map(pocketDate);
      return a && b ? (a === b ? a : `${a} to ${b}`) : '';
    };
    for (const el of main.querySelectorAll('[data-pager]')) {
      el.innerHTML = html`
        <button type="button" class="btn secondary" data-flip="-1" ${at === 1 ? raw('disabled') : ''}>← Back</button>
        <select aria-label="Go to page">${Array.from({ length: pages() }, (_, i) => i + 1).map(p => html`<option value="${p}" ${p === at ? raw('selected') : ''}>Page ${p}: ${years(p)}</option>`)}</select>
        <button type="button" class="btn secondary" data-flip="1" ${at === pages() ? raw('disabled') : ''}>Next →</button>`;
    }
    // The next page's pictures, so a flip shows them at once.
    for (const s of pageSlots(at + 1)) if (s.card?.image_url) new Image().src = imageUrl(s.card.image_url, 400);
  }

  function go(page, { focus = null } = {}) {
    const next = inRange(page);
    if (next === at) return;
    at = next;
    paint();
    navigate('/luffys', at > 1 ? { page: at } : {}, { replace: true });
    const top = main.querySelector('.lb-binder').getBoundingClientRect().top;
    if (top < 0) window.scrollTo({ top: window.scrollY + top - 70 });
    focus?.();
  }

  async function reload() {
    if (!isCurrent()) {
      // The toast that asked for this outlived the page: show the change where it can be seen.
      if (/^\/(luffys|card\/\d+)$/.test(parseHash().path)) rerender();
      return;
    }
    binder = await api.luffys();
    if (isCurrent()) paint();
  }

  const run = async fn => {
    try {
      await fn();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  /** Send a change, show it, and offer to undo it. */
  const change = (body, message) =>
    run(async () => {
      const { key, before } = await api.setLuffy(body);
      await reload();
      toast(message, 'success', {
        action: {
          label: 'Undo',
          onClick: () =>
            run(async () => {
              await api.undoLuffy(key, before);
              await reload();
              toast('Undone.', 'success');
            }),
        },
      });
    });

  // ----- other versions, on hover -----

  let popTimer = null;
  let popFor = null;

  function hidePop() {
    clearTimeout(popTimer);
    popFor?.querySelector('.lb-more')?.setAttribute('aria-expanded', 'false');
    popFor = null;
    pop.hidden = true;
  }

  function showPop(el) {
    clearTimeout(popTimer);
    if (popFor === el) return;
    hidePop();
    const slot = slotOf(el);
    if (!slot?.alts.length) return;
    popFor = el;
    el.querySelector('.lb-more').setAttribute('aria-expanded', 'true');
    pop.innerHTML = html`${slot.alts.map(
      a => html`<div class="lb-alt">
        <a class="lb-alt-link ${a.owned ? '' : 'is-missing'}" href="#/card/${a.product_id}" title="${cardTitle(a)}">
          <span class="lb-alt-art">${art(a, 200)}</span>
          <span class="lb-alt-name">${versionName(a)}</span>
          <span class="muted">${a.owned ? `×${a.owned}` : money(a.price)}</span>
        </a>
        ${wtb(a)}
      </div>`,
    )}`;
    pop.hidden = false;
    // Above the card, or below it where there is no room; never past the sides of the window.
    const box = el.querySelector('.lb-art').getBoundingClientRect();
    const parent = pop.offsetParent.getBoundingClientRect();
    const bar = document.querySelector('.topbar').getBoundingClientRect().bottom;
    const left = Math.min(Math.max(8, box.left + box.width / 2 - pop.offsetWidth / 2), document.documentElement.clientWidth - pop.offsetWidth - 8);
    const above = box.top - pop.offsetHeight + 6;
    pop.style.left = `${left - parent.left}px`;
    pop.style.top = `${(above > bar ? above : box.bottom - 6) - parent.top}px`;
  }

  const later = (fn, ms) => {
    clearTimeout(popTimer);
    popTimer = setTimeout(fn, ms);
  };
  pageEl.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest('.lb-art')?.closest('.lb-pocket');
    if (el && el === popFor) clearTimeout(popTimer);
    else if (el && slotOf(el)?.alts.length) later(() => showPop(el), popFor ? 60 : 140);
    else later(hidePop, 160);
  });
  pageEl.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'touch') later(hidePop, 160);
  });
  pop.addEventListener('pointerenter', () => clearTimeout(popTimer));
  pop.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'touch') later(hidePop, 160);
  });

  // ----- buttons -----

  pageEl.addEventListener('click', e => {
    const button = e.target.closest('[data-act]');
    const el = e.target.closest('.lb-pocket');
    if (!button) return;
    const slot = slotOf(el);
    if (button.dataset.act === 'alts') {
      if (popFor === el && e.detail === 0) hidePop();
      else showPop(el);
      if (e.detail === 0) pop.querySelector('a')?.focus(); // opened with the keyboard
    } else if (button.dataset.act === 'remove') {
      change({ key: slot.key, removed: true }, `Removed ${slot.label}. Add it back from its card's page.`);
    } else {
      hidePop();
      run(() => changeDialog(slot, body => change(body, `Changed ${slot.label}.`)));
    }
  });
  main.addEventListener('click', e => {
    const flip = e.target.closest('[data-flip]');
    if (!flip) return;
    const pager = [...main.querySelectorAll('[data-pager]')].indexOf(flip.closest('[data-pager]'));
    go(at + Number(flip.dataset.flip), {
      focus: () => main.querySelectorAll('[data-pager]')[pager].querySelector(`[data-flip="${flip.dataset.flip}"]`).focus({ preventScroll: true }),
    });
  });
  main.addEventListener('change', e => {
    if (e.target.matches('[data-pager] select')) go(Number(e.target.value));
  });
  const onKey = e => {
    if (e.key === 'Escape') hidePop();
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (document.querySelector('dialog[open]') || e.target.closest?.('input, select, textarea')) return;
    go(at + (e.key === 'ArrowRight' ? 1 : -1));
  };
  const onDown = e => {
    if (popFor && !pop.contains(e.target) && !popFor.contains(e.target)) hidePop();
  };
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onDown);

  paint();
  if (target >= 0) {
    const el = pageEl.querySelector(`[data-key="${CSS.escape(query.at)}"]`);
    el?.classList.add('is-target');
    setTimeout(() => el?.scrollIntoView({ block: 'center' }), 50); // after the router's scroll to the top
  }
  return () => {
    clearTimeout(popTimer);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onDown);
  };
}

// ---------- changing a pocket ----------

const OWN_NOTE = 'Your own pick.';

/** The dialog behind Change: pick the pocket's card and its other versions, from suggestions or a search. */
async function changeDialog(slot, save) {
  const { items, original } = await api.luffySuggestions(slot.key);
  const dialog = document.getElementById('item-dialog');
  const known = new Map([slot.card, ...slot.alts, ...items].filter(Boolean).map(c => [c.product_id, c]));
  const now = { card: slot.card, alts: [...slot.alts] };
  let found = null; // search results; null while the suggestions show
  let noteTouched = false;

  dialog.innerHTML = html`
    <form method="dialog" class="dialog-form luffy-form">
      <h2>${slot.label}</h2>
      <h3>In this pocket</h3>
      <div class="lb-picks" id="lb-now"></div>
      <label class="lb-note-field">Sentence <input name="note" maxlength="160" autocomplete="off" value="${slot.note}"></label>
      <div class="lb-suggest-head">
        <h3 id="lb-list-title">Suggestions</h3>
        <input type="search" id="lb-search" placeholder="Search any card…" aria-label="Search any card" autocomplete="off">
      </div>
      <div class="lb-picks lb-scroll" id="lb-list"></div>
      <div class="dialog-actions">
        ${original ? html`<button type="button" class="btn secondary" id="lb-reset">Back to the first pick</button><span class="spacer"></span>` : ''}
        <button type="button" class="btn secondary" id="lb-cancel">Cancel</button>
        <button type="submit" class="btn">Save</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const nowEl = dialog.querySelector('#lb-now');
  const listEl = dialog.querySelector('#lb-list');

  const pick = (c, label, buttons) => html`
    <div class="lb-pick ${c.owned ? '' : 'is-missing'}" data-id="${c.product_id}">
      <span class="lb-pick-art" title="${cardTitle(c)}">${art(c, 200)}</span>
      <span class="lb-pick-name">${versionName(c)}</span>
      <span class="muted">${label}</span>
      <span class="lb-pick-buttons">${buttons.map(([act, text, title]) => html`<button type="button" class="btn secondary small" data-pick="${act}" title="${title}">${text}</button>`)}</span>
    </div>`;

  function paint() {
    nowEl.innerHTML = html`
      ${now.card
        ? pick(now.card, 'The Luffy', [['out', 'Take out', now.alts.length ? 'Take it out; the next version takes its place' : 'Take it out and leave a question mark']])
        : html`<div class="lb-pick"><span class="lb-pick-art lb-question" aria-hidden="true">?</span><span class="muted">No card</span></div>`}
      ${now.alts.map(c => pick(c, 'Other version', [['main', 'Make it the Luffy', 'Show this one in the pocket'], ['out', 'Take out', 'Take this version out']]))}`;
    const inside = new Set([now.card, ...now.alts].filter(Boolean).map(c => c.product_id));
    const list = (found ?? items).filter(c => !inside.has(c.product_id));
    dialog.querySelector('#lb-list-title').textContent = found ? 'Found' : 'Suggestions';
    listEl.innerHTML = list.length
      ? html`${list.map(c => pick(c, c.why ?? c.set_abbr ?? c.set_name, [['use', 'Use this', 'Put this one in the pocket instead'], ...(now.card ? [['add', '+ Version', 'Add it as another version, shown on hover']] : [])]))}`
      : html`<p class="muted">${found ? 'No card found.' : 'Nothing to suggest for this one. Search for the card above.'}</p>`;
  }

  /** The sentence was about the card it came with: another card gets another one, unless it was edited. */
  function syncNote() {
    if (noteTouched) return;
    const id = now.card?.product_id ?? null;
    form.note.value = id === (slot.card?.product_id ?? null) ? slot.note : id === original?.card ? original.note : id == null ? '' : OWN_NOTE;
  }

  form.addEventListener('click', e => {
    const button = e.target.closest('[data-pick]');
    if (!button) return;
    const card = known.get(Number(button.closest('[data-id]').dataset.id));
    const rest = now.alts.filter(c => c !== card);
    switch (button.dataset.pick) {
      case 'use':
        now.card = card;
        break;
      case 'add':
        now.alts.push(card);
        break;
      case 'main':
        now.alts = [now.card, ...rest];
        now.card = card;
        break;
      case 'out':
        if (card === now.card) now.card = now.alts.shift() ?? null;
        else now.alts = rest;
        break;
    }
    syncNote();
    paint();
  });
  form.note.addEventListener('input', () => {
    noteTouched = true;
  });

  const search = dialog.querySelector('#lb-search');
  const runSearch = debounce(async () => {
    const q = search.value.trim();
    if (!q) {
      found = null;
      paint();
      return;
    }
    try {
      const res = await api.cards({ q, type: 'cards', sort: 'release' });
      if (search.value.trim() !== q || !dialog.open) return;
      found = res.items.map(c => known.get(c.product_id) ?? c);
      for (const c of found) known.set(c.product_id, c);
      paint();
    } catch (err) {
      toast(err.message, 'error');
    }
  }, 250);
  search.addEventListener('input', runSearch);
  search.addEventListener('keydown', e => {
    if (e.key === 'Enter') e.preventDefault(); // searching, not saving
  });

  dialog.querySelector('#lb-cancel').addEventListener('click', () => dialog.close());
  dialog.querySelector('#lb-reset')?.addEventListener('click', () => {
    dialog.close();
    save({ key: slot.key, reset: true });
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    dialog.close();
    const ids = list => list.map(c => c.product_id).join();
    const note = form.note.value.trim();
    const sameCards = ids([now.card, ...now.alts].filter(Boolean)) === ids([slot.card, ...slot.alts].filter(Boolean));
    if (sameCards && note === slot.note) return;
    save({ key: slot.key, card: now.card?.product_id ?? null, alts: now.alts.map(c => c.product_id), note });
  });

  paint();
  dialog.showModal();
}
