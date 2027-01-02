// The Luffy binder on a card's page: which pockets hold the card, and adding it (or a pocket that was
// removed) to the binder. Any card can go in: some show Luffy without being one.
import { api } from '../api.js';
import { navigate } from '../app.js';
import { html, raw, toast } from '../util.js';
import { pocketDate } from './luffys.js';

/** Fill `el` on the page of `card`. Left empty when the server is older than the binder. */
export async function mountLuffyPlace(el, card) {
  let places;
  try {
    places = await api.luffyPlaces(card.product_id);
  } catch {
    return; // the Luffys tab itself says what is wrong
  }
  if (!el.isConnected) return;
  const back = places.in.length ? null : places.removed[0];
  el.innerHTML = html`
    ${places.in.length
      ? html`<p class="luffy-in small">In <a href="#/luffys">Luffys</a>: ${places.in.map(
          (p, i) => html`${i ? ', ' : ''}<a href="#/luffys?at=${encodeURIComponent(p.key)}">${p.label}</a>${p.main ? '' : ' (other version)'}`,
        )}</p>`
      : ''}
    ${back ? html`<button type="button" class="btn secondary block" id="luffy-back" title="${back.label}">Put back in Luffys</button>` : ''}
    ${places.in.length || back
      ? html`<button type="button" class="link-btn small" id="luffy-add">Add to another Luffy pocket…</button>`
      : html`<button type="button" class="btn secondary block" id="luffy-add">Add to Luffys…</button>`}`;

  const send = async (body, message) => {
    try {
      const { key, before } = await api.setLuffy(body);
      if (el.isConnected) mountLuffyPlace(el, card);
      toast(message, 'success', {
        action: { label: 'Open', onClick: () => navigate('/luffys', { at: key }) },
      });
      return before;
    } catch (err) {
      toast(err.message, 'error');
      return null;
    }
  };
  el.querySelector('#luffy-back')?.addEventListener('click', () => send({ key: back.key, removed: false }, `Put back ${back.label}.`));
  el.querySelector('#luffy-add').addEventListener('click', () => addDialog(card, places, send));
}

function addDialog(card, places, send) {
  const dialog = document.getElementById('item-dialog');
  const match = places.pockets.find(p => p.key === places.match);
  const held = new Set(places.in.map(p => p.key));
  const start = match && !held.has(match.key) ? (match.empty ? 'main' : 'alt') : 'own';
  const option = p => html`<option value="${p.key}" ${p.key === match?.key ? raw('selected') : ''}>${p.label}${p.date ? ` (${pocketDate(p.date)})` : ''}</option>`;
  const group = (label, list) => (list.length ? html`<optgroup label="${label}">${list.map(option)}</optgroup>` : '');
  const radio = (value, label) => html`<label class="check"><input type="radio" name="how" value="${value}" ${value === start ? raw('checked') : ''}> ${label}</label>`;

  dialog.innerHTML = html`
    <form method="dialog" class="dialog-form narrow luffy-add-form">
      <h2>Add to Luffys</h2>
      <p class="muted">${card.name}</p>
      <div class="luffy-how" role="radiogroup" aria-label="How to add it">
        ${radio('alt', 'As another version in a pocket')}
        ${radio('main', 'As the Luffy of a pocket')}
        ${radio('own', 'In a new pocket')}
      </div>
      <label data-for="alt main">Pocket
        <select name="key">
          ${group('Question marks', places.pockets.filter(p => p.empty && !p.removed))}
          ${group('Removed', places.pockets.filter(p => p.removed))}
          ${group('In the binder', places.pockets.filter(p => !p.empty && !p.removed))}
        </select>
      </label>
      <label data-for="own">Product, set or event <input name="label" maxlength="120" value="${places.own.label}"></label>
      <label data-for="own">Date (its place in the binder; the end without one) <input name="date" type="date" value="${places.own.date}"></label>
      <label data-for="main own">Sentence <input name="note" maxlength="160" autocomplete="off" placeholder="Why this one"></label>
      <div class="dialog-actions">
        <button type="button" class="btn secondary" id="luffy-cancel">Cancel</button>
        <button type="submit" class="btn">Add</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const sync = () => {
    for (const el of form.querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(form.how.value);
    form.label.required = form.how.value === 'own';
  };
  sync();
  form.addEventListener('change', sync);
  dialog.querySelector('#luffy-cancel').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', e => {
    e.preventDefault();
    const how = form.how.value;
    const note = form.note.value.trim() || 'Your own pick.';
    dialog.close();
    if (how === 'own') {
      send({ key: places.own.key, card: card.product_id, label: form.label.value, date: form.date.value, note }, `Added ${form.label.value} to Luffys.`);
      return;
    }
    const pocket = places.pockets.find(p => p.key === form.key.value);
    const body = { key: pocket.key, removed: false };
    send(how === 'alt' ? { ...body, add_alt: card.product_id } : { ...body, card: card.product_id, note }, `Added to ${pocket.label}.`);
  });
  dialog.showModal();
}
