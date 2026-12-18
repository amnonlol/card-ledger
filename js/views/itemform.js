import { api } from '../api.js';
import { state } from '../app.js';
import { html, money, moneyAndNis, raw, shortDate, toast } from '../util.js';

/** Fields for adding or editing a lot of copies. `subTypes` lists the variants TCGplayer prices. */
export function itemFields({ item = {}, subTypes = ['Normal'], showPortfolio = true }) {
  const { conditions, graders } = state.settings;
  const graded = !!item.grader;
  const portfolioId = item.portfolio_id ?? state.portfolioId;
  const variants = [...new Set([...(item.sub_type ? [item.sub_type] : []), ...subTypes])];
  return html`
    <div class="form-grid">
      ${showPortfolio
        ? html`<label>Portfolio
            <select name="portfolio_id">${state.portfolios.map(p => html`<option value="${p.id}" ${p.id === portfolioId ? raw('selected') : ''}>${p.name}</option>`)}</select>
          </label>`
        : ''}
      <label>Variant
        <select name="sub_type">${variants.map(v => html`<option ${v === item.sub_type ? raw('selected') : ''}>${v}</option>`)}</select>
      </label>
      <label>Quantity
        <input name="quantity" type="number" min="1" step="1" required value="${item.quantity ?? 1}">
      </label>
      <label class="check"><input type="checkbox" name="graded" ${graded ? raw('checked') : ''}> Graded copy</label>
      <label data-raw ${graded ? raw('hidden') : ''}>Condition
        <select name="condition">${conditions.map(c => html`<option value="${c.code}" ${c.code === (item.condition || 'NM') ? raw('selected') : ''}>${c.label}</option>`)}</select>
      </label>
      <label data-graded ${graded ? '' : raw('hidden')}>Grader
        <select name="grader">${graders.map(g => html`<option ${g === item.grader ? raw('selected') : ''}>${g}</option>`)}</select>
      </label>
      <label data-graded ${graded ? '' : raw('hidden')}>Grade
        <input name="grade" maxlength="10" placeholder="10" value="${item.grade ?? ''}">
      </label>
      <label>Price paid (each)
        <input name="purchase_price" type="number" min="0" step="0.01" inputmode="decimal" placeholder="optional" value="${item.purchase_price ?? ''}">
      </label>
      <label>Date bought
        <input name="purchase_date" type="date" value="${item.purchase_date ?? ''}">
      </label>
      <label>Your value (each)
        <input name="price_override" type="number" min="0" step="0.01" inputmode="decimal" placeholder="use market" value="${item.price_override ?? ''}">
        <span class="hint" data-graded-hint ${graded ? '' : raw('hidden')}>TCGplayer has no graded prices — enter what this slab is worth to you.</span>
      </label>
      <label class="wide">Note
        <input name="note" maxlength="500" value="${item.note ?? ''}">
      </label>
    </div>`;
}

export function bindItemFields(form) {
  const toggle = () => {
    const graded = form.graded.checked;
    form.querySelectorAll('[data-graded], [data-graded-hint]').forEach(el => (el.hidden = !graded));
    form.querySelectorAll('[data-raw]').forEach(el => (el.hidden = graded));
  };
  form.graded.addEventListener('change', toggle);
}

export function readItemFields(form) {
  const data = Object.fromEntries(new FormData(form));
  const graded = form.graded.checked;
  return {
    portfolio_id: data.portfolio_id ? Number(data.portfolio_id) : undefined,
    sub_type: data.sub_type,
    quantity: Number(data.quantity),
    condition: graded ? 'NM' : data.condition,
    grader: graded ? data.grader : null,
    grade: graded ? data.grade : null,
    purchase_price: data.purchase_price === '' ? null : Number(data.purchase_price),
    purchase_date: data.purchase_date || null,
    price_override: data.price_override === '' ? null : Number(data.price_override),
    note: data.note || '',
  };
}

export function basisLabel(item) {
  switch (item.value_basis) {
    case 'override':
      return 'your value';
    case 'market':
      return 'market';
    case 'last-market':
      return `market, ${shortDate(item.value_date)}`;
    case 'collectr':
      return `Collectr, ${shortDate(item.value_date)}`;
    case 'graded-raw':
      return 'raw market (no graded price)';
    default:
      return 'no market price';
  }
}

export function gradeLabel(item) {
  return item.grader ? `${item.grader} ${item.grade}` : item.condition;
}

/** Edit an item in a modal dialog. Resolves true when saved. */
export function editItemDialog(item, { subTypes }) {
  const dialog = document.getElementById('item-dialog');
  dialog.innerHTML = html`
    <form method="dialog" class="dialog-form">
      <h2>Edit ${item.name}</h2>
      <p class="muted">${item.number || ''} · ${item.set_name || ''} · now ${moneyAndNis(item.unit_value)} each</p>
      ${itemFields({ item, subTypes })}
      <div class="dialog-actions">
        <button type="button" class="btn secondary" value="cancel">Cancel</button>
        <button type="submit" class="btn">Save</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  bindItemFields(form);
  return new Promise(resolve => {
    form.querySelector('[value="cancel"]').addEventListener('click', () => {
      dialog.close();
      resolve(false);
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api.updateItem(item.id, readItemFields(form));
        dialog.close();
        toast('Saved.', 'success');
        resolve(true);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    dialog.addEventListener('cancel', () => resolve(false), { once: true });
    dialog.showModal();
  });
}

/** A delete button that asks for a second click instead of a browser confirm dialog. */
export function bindConfirmDelete(button, onConfirm) {
  let armed = false;
  let timer;
  const label = button.textContent;
  button.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      button.textContent = 'Click again to delete';
      button.classList.add('danger');
      timer = setTimeout(() => {
        armed = false;
        button.textContent = label;
        button.classList.remove('danger');
      }, 4000);
      return;
    }
    clearTimeout(timer);
    button.disabled = true;
    await onConfirm();
  });
}
