// One-click adds: N copies of a product, or everything that comes in a sealed product; and −1.
// Every one can be undone from the toast that reports it.
import { api } from '../api.js';
import { refreshPortfolios, state } from '../app.js';
import { html, inShekels, money, moneyAndNis, raw, toast } from '../util.js';
import { loadWtbState } from '../wtbtoggle.js';

const portfolioLabel = id =>
  state.portfolios.length > 1 ? ` to ${state.portfolios.find(p => p.id === id)?.name ?? 'your collection'}` : '';

/** Copies added per product, from addCopies' changes; `sign` -1 for an undo. */
function perProduct(changes, sign = 1) {
  const out = new Map();
  for (const c of changes) out.set(c.product_id, (out.get(c.product_id) || 0) + sign * c.quantity);
  return out;
}

/**
 * Add the lines, report it with an Undo button. `onChange(Map productId -> copies)` runs after the
 * add and again (with negative counts) after an undo, so the page can update what it shows.
 */
async function addWithUndo({ portfolioId, lines, note = '', message, onChange }) {
  const res = await api.addCopies({ portfolio_id: portfolioId, lines, note });
  refreshPortfolios().catch(() => {});
  loadWtbState({ fresh: true }); // the copies can complete a playset, which takes a card off WTB
  onChange?.(perProduct(res.changes));
  toast(`${message(res)}${portfolioLabel(portfolioId)}.`, 'success', {
    action: {
      label: 'Undo',
      onClick: async () => {
        try {
          const undone = await api.undoAdd(res.changes);
          refreshPortfolios().catch(() => {});
          loadWtbState({ fresh: true });
          onChange?.(perProduct(res.changes, -1));
          toast(`Undone: ${undone.copies} card${undone.copies === 1 ? '' : 's'} taken back out.`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      },
    },
  });
  return res;
}

/** Add `quantity` copies of a product (raw, near mint, no price paid) to the current portfolio. */
export async function quickAdd(product, quantity, { subType = null, onChange } = {}) {
  const variant = subType && subType !== 'Normal' ? ` (${subType})` : '';
  try {
    return await addWithUndo({
      portfolioId: state.portfolioId,
      lines: [{ product_id: product.product_id, quantity, ...(subType ? { sub_type: subType } : {}) }],
      message: () => `Added ${quantity} × ${product.name}${variant}`,
      onChange,
    });
  } catch (err) {
    toast(err.message, 'error');
    return null;
  }
}

/**
 * Take one copy of a product out of the collection, from the lot changed last (the server picks it;
 * a lot that runs out is deleted). With `subType`, only lots of that variant. `onChange` as for quickAdd.
 */
export async function removeOne(product, { subType = null, onChange } = {}) {
  let res;
  try {
    res = await api.removeOne(product.product_id, subType);
  } catch (err) {
    toast(err.message, 'error');
    return null;
  }
  refreshPortfolios().catch(() => {});
  loadWtbState({ fresh: true }); // falling short of a playset puts the card back on WTB
  onChange?.(new Map([[product.product_id, -1]]));
  const variant = res.lot.sub_type && res.lot.sub_type !== 'Normal' ? ` (${res.lot.sub_type})` : '';
  const wts = res.wts_before && res.wts_after < res.wts_before.quantity ? ' 1 off the WTS list too.' : '';
  toast(
    `Removed 1 × ${product.name}${variant}${res.deleted ? ' (its lot is gone)' : ''}: ${res.owned} left.${wts}`,
    'success',
    {
      action: {
        label: 'Undo',
        onClick: async () => {
          try {
            const back = await api.undoRemove(res);
            refreshPortfolios().catch(() => {});
            loadWtbState({ fresh: true });
            onChange?.(new Map([[product.product_id, 1]]));
            toast(`Undone: ${product.name} is back (${back.owned} owned).`, 'success');
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
    },
  );
  return res;
}

/**
 * Add what comes in a sealed product. A booster box (4 of each common) is added at once; anything
 * else opens a dialog listing the cards, where counts can be changed before confirming.
 */
export async function addContents(product, { onChange } = {}) {
  let contents;
  try {
    contents = await api.contents(product.product_id);
  } catch (err) {
    toast(err.message, 'error');
    return null;
  }
  if (!contents.confirm && contents.lines.length) {
    try {
      return await addWithUndo({
        portfolioId: state.portfolioId,
        lines: contents.lines.map(l => ({ product_id: l.product_id, sub_type: l.sub_type, quantity: l.quantity })),
        note: `From ${contents.product.name}`,
        message: res => `Added ${res.copies} cards from ${contents.product.name}: 4 of each of its ${contents.lines.length} commons`,
        onChange,
      });
    } catch (err) {
      toast(err.message, 'error');
      return null;
    }
  }
  return contentsDialog(contents, { onChange });
}

function contentsRow(line, i) {
  return html`
    <tr>
      <td class="thumb">${line.image_url ? html`<img loading="lazy" src="${line.image_url}" alt="">` : ''}</td>
      <td>${line.name}<div class="muted tiny">${[line.number, line.rarity].filter(Boolean).join(' · ')}</div></td>
      <td>${line.sub_type}</td>
      <td class="num">${money(line.price)} ${inShekels(line.price)}</td>
      <td class="num"><input class="qty" name="q${i}" type="number" min="0" max="999" step="1" value="${line.quantity}" aria-label="Copies of ${line.name}"></td>
    </tr>`;
}

/** The confirmation dialog for a sealed product's contents. Resolves with the add, or null. */
function contentsDialog(c, { onChange }) {
  const dialog = document.getElementById('item-dialog');
  const isContainer = c.unit.product_id !== c.product.product_id;
  const hasLines = c.lines.length > 0;
  dialog.innerHTML = html`
    <form method="dialog" class="dialog-form contents-form">
      <h2>Add what comes in ${c.product.name}</h2>
      ${c.rule ? html`<p class="muted small">${c.rule}</p>` : ''}
      ${c.parts?.length ? html`<p class="muted small">Holds: ${c.parts.join(' · ')}</p>` : ''}
      ${isContainer ? html`<p class="small">${c.note} <span class="muted">(${c.unit.name})</span></p>` : ''}
      ${hasLines
        ? html`
          <div class="form-grid contents-controls">
            <label>${isContainer ? `Number of ${c.unit_label}` : 'How many did you open?'}
              <input name="units" type="number" min="1" max="999" step="1" required value="${c.units ?? ''}" ${c.units ? '' : raw('placeholder="enter a number" autofocus')}>
            </label>
            ${state.portfolios.length > 1
              ? html`<label>Portfolio
                  <select name="portfolio_id">${state.portfolios.map(p => html`<option value="${p.id}" ${p.id === state.portfolioId ? raw('selected') : ''}>${p.name}</option>`)}</select>
                </label>`
              : ''}
          </div>
          <div class="contents-scroll">
            <table class="contents-table">
              <thead><tr><th></th><th>Card</th><th>Variant</th><th class="num">Market</th><th class="num">Copies${isContainer ? ' in one' : ''}</th></tr></thead>
              <tbody>${c.lines.map(contentsRow)}</tbody>
            </table>
          </div>
          <p class="contents-total" aria-live="polite"></p>`
        : html`<p>${c.empty}</p>`}
      <div class="dialog-actions">
        <button type="button" class="btn secondary" value="cancel">${hasLines ? 'Cancel' : 'Close'}</button>
        ${hasLines ? html`<button type="submit" class="btn">Add</button>` : ''}
      </div>
    </form>`;

  const form = dialog.querySelector('form');
  const submit = form.querySelector('[type="submit"]');
  const total = form.querySelector('.contents-total');

  // Copies per line times the number of units; null while the number of units is not valid.
  const read = () => {
    const units = Number(form.units?.value);
    const lines = c.lines
      .map((l, i) => ({ line: l, each: Math.max(0, Math.floor(Number(form[`q${i}`].value) || 0)) }))
      .filter(x => x.each > 0);
    return Number.isInteger(units) && units >= 1 ? { units, lines } : { units: null, lines };
  };
  const paint = () => {
    if (!hasLines) return;
    const { units, lines } = read();
    if (!units) {
      total.textContent = isContainer ? `Enter the number of ${c.unit_label}.` : 'Enter how many you opened.';
      submit.disabled = true;
      return;
    }
    const perUnit = lines.reduce((s, x) => s + x.each, 0);
    const copies = perUnit * units;
    const value = lines.reduce((s, x) => s + x.each * units * (x.line.price ?? 0), 0);
    const unpriced = lines.some(x => x.line.price == null);
    total.textContent = copies
      ? `Adds ${units > 1 ? `${units} × ${perUnit} = ` : ''}${copies.toLocaleString()} card${copies === 1 ? '' : 's'} ` +
        `(${lines.length} different), ${moneyAndNis(value)} at TCGplayer market${unpriced ? ' (some have no price)' : ''}.`
      : 'Nothing to add: every count is 0.';
    submit.disabled = !copies;
    submit.textContent = copies ? `Add ${copies.toLocaleString()} card${copies === 1 ? '' : 's'}` : 'Add';
  };
  form.addEventListener('input', paint);
  paint();

  return new Promise(resolve => {
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      if (dialog.open) dialog.close();
      resolve(value);
    };
    form.querySelector('[value="cancel"]').addEventListener('click', () => finish(null));
    dialog.addEventListener('close', () => finish(null), { once: true });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const { units, lines } = read();
      if (!units || !lines.length) return;
      const portfolioId = form.portfolio_id ? Number(form.portfolio_id.value) : state.portfolioId;
      submit.disabled = true;
      try {
        const res = await addWithUndo({
          portfolioId,
          lines: lines.map(x => ({ product_id: x.line.product_id, sub_type: x.line.sub_type, quantity: x.each * units })),
          note: `From ${c.product.name}`,
          message: r => `Added ${r.copies.toLocaleString()} cards from ${c.product.name}`,
          onChange,
        });
        finish(res);
      } catch (err) {
        toast(err.message, 'error');
        submit.disabled = false;
      }
    });
    dialog.showModal();
  });
}
