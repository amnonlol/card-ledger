// The WTB button on the top left of a card's art: on when the card is on your WTB list (in its
// main part, or in "Missing playset" or "Missing alt leaders"), and a click turns it on or off. Every page with cards uses
// it; the state is loaded once and kept up to date here, so every button on screen agrees.
import { api } from './api.js';
import { html, toast } from './util.js';

let state = null; // { on: Set, playset: Set, leaders: Set }
let loading = null;

/** Load which cards are on the WTB list (once; again with `fresh`). */
export function loadWtbState({ fresh = false } = {}) {
  if (state && !fresh) return Promise.resolve(state);
  if (!loading || fresh) {
    loading = api
      .wtbState()
      .then(s => {
        state = { on: new Set(s.on), playset: new Set(s.playset), leaders: new Set(s.leaders) };
        // Adding copies can complete a playset (or fill in a missing leader), which takes a card off by itself.
        for (const b of document.querySelectorAll('.wtb-toggle[data-wtb]')) paint(Number(b.dataset.wtb));
        return state;
      })
      .catch(() => (state ??= { on: new Set(), playset: new Set(), leaders: new Set() }))
      .finally(() => (loading = null));
  }
  return loading;
}

/** 'playset' | 'leaders' | 'wtb' | null, for a product id. */
export function wtbListOf(id) {
  if (!state) return null;
  if (state.playset.has(id)) return 'playset';
  if (state.leaders.has(id)) return 'leaders';
  return state.on.has(id) ? 'wtb' : null;
}

function title(list, name) {
  if (list === 'playset') return `On your WTB list: you are short of a playset of ${name}. Click to take it off.`;
  if (list === 'leaders') return `On your WTB list: ${name} is an alternate-art leader you don't own. Click to take it off.`;
  if (list === 'wtb') return `On your WTB list. Click to take ${name} off.`;
  return `Put ${name} on your WTB list`;
}

/** The button, for a card (nothing for sealed products). */
export function wtbButton(card) {
  if (!card.is_card) return '';
  const list = wtbListOf(card.product_id);
  return html`<button type="button" class="wtb-toggle" data-wtb="${card.product_id}" data-name="${card.name}" aria-pressed="${!!list}"
    title="${title(list, card.name)}" aria-label="WTB: ${card.name}">WTB</button>`;
}

function paint(id) {
  const list = wtbListOf(id);
  for (const b of document.querySelectorAll(`.wtb-toggle[data-wtb="${id}"]`)) {
    b.setAttribute('aria-pressed', String(!!list));
    b.title = title(list, b.dataset.name);
  }
}

function remember(res) {
  state.on.delete(res.product_id);
  state.playset.delete(res.product_id);
  state.leaders.delete(res.product_id);
  if (res.list === 'playset') state.playset.add(res.product_id);
  if (res.list === 'leaders') state.leaders.add(res.product_id);
  if (res.list === 'wtb') state.on.add(res.product_id);
  paint(res.product_id);
}

/** Turn a card on or off; returns the API's answer ({ product_id, on, list }). */
export async function setWtb(id, on) {
  await loadWtbState();
  const res = await api.setWtb(id, on);
  remember(res);
  return res;
}

const changed = res => window.dispatchEvent(new CustomEvent('ledger:wtb', { detail: res }));

/**
 * One click handler for every WTB button in the page, set up once. After each change (and its
 * undo) a `ledger:wtb` event on window carries the API's answer, for pages that list WTB cards.
 */
export function initWtbToggles() {
  const onChange = changed;
  document.addEventListener('click', async e => {
    const button = e.target.closest?.('.wtb-toggle[data-wtb]');
    if (!button) return;
    e.preventDefault();
    e.stopPropagation();
    if (button.dataset.busy) return;
    button.dataset.busy = '1';
    const id = Number(button.dataset.wtb);
    const name = button.dataset.name;
    const on = button.getAttribute('aria-pressed') !== 'true';
    try {
      const res = await setWtb(id, on);
      onChange?.(res);
      const where = { playset: ' (missing playset)', leaders: ' (missing alt leaders)' }[res.list] ?? '';
      toast(on ? `${name} is on your WTB list${where}.` : `${name} is off your WTB list.`, 'success', {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              const back = await setWtb(id, !on);
              onChange?.(back);
            } catch (err) {
              toast(err.message, 'error');
            }
          },
        },
      });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      delete button.dataset.busy;
    }
  });
}
