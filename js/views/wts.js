// The WTS (want to sell) list: how many of each card, at TCGplayer market. Finalize makes the
// picture to post.
import { api } from '../api.js';
import { paintWtsCount, rerenderTradePage } from '../app.js';
import { fmtDate, html, inShekels, money, moneyAndNis, shortDate, toast } from '../util.js';
import { exportPdf, openShareDialog } from './share.js';
import { thumb } from './tradeinfo.js';

export async function renderWts(main, { isCurrent }) {
  let list = await api.wts();
  if (!isCurrent()) return;
  paintWtsCount({ count: list.items.length });
  // Listeners go on this wrapper, which the next page replaces, not on <main>, which stays.
  const root = document.createElement('div');
  main.replaceChildren(root);

  function paint() {
    const { items } = list;
    root.innerHTML = html`
      <header class="page-head row">
        <div>
          <h1>WTS <span class="muted h1-sub">want to sell</span></h1>
          <p class="muted">${items.length
            ? `${items.length} card${items.length === 1 ? '' : 's'}, ${list.copies} cop${list.copies === 1 ? 'y' : 'ies'}, ${moneyAndNis(list.total)} at TCGplayer market (${fmtDate(list.price_date)}).`
            : 'Your WTS list is empty.'}</p>
        </div>
        <div class="head-actions">
          ${items.length ? html`<button type="button" class="btn secondary" data-act="clear">Clear list</button>` : ''}
          ${items.length ? html`<button type="button" class="btn secondary" data-act="export-pdf" title="The WTS pictures in one PDF, most expensive first">Export PDF</button>` : ''}
          ${items.length ? html`<button type="button" class="btn" data-act="finalize">Finalize</button>` : ''}
        </div>
      </header>
      ${items.length
        ? html`
          <section class="panel">
            <div class="table-scroll">
              <table class="items-table wts-table">
                <thead><tr><th></th><th>Card</th><th>Variant</th><th class="num">Copies</th><th class="num">Market each</th><th class="num">Total</th><th></th></tr></thead>
                <tbody>${items.map(
                  it => html`<tr data-key="${it.product_id}|${it.sub_type}">
                    <td class="thumb">${thumb(it)}</td>
                    <td><a href="#/card/${it.product_id}">${it.name}</a><div class="muted tiny">${[it.number, it.rarity, it.set_abbr || it.set_name].filter(Boolean).join(' · ')}</div></td>
                    <td>${it.sub_type}</td>
                    <td class="num">
                      <span class="stepper">
                        <button type="button" class="qa" data-act="minus" aria-label="One copy fewer of ${it.name}" ${it.quantity <= 1 ? 'disabled' : ''}>−</button>
                        <strong aria-live="polite">${it.quantity}</strong>
                        <button type="button" class="qa" data-act="plus" aria-label="One copy more of ${it.name}" ${it.quantity >= it.owned ? 'disabled' : ''}>+</button>
                      </span>
                      <div class="muted tiny">of ${it.owned} owned</div>
                    </td>
                    <td class="num">${money(it.price)} ${inShekels(it.price)}${it.price_as_of ? html`<div class="muted tiny">${it.unlisted ? 'Collectr,' : 'market'} ${shortDate(it.price_as_of)}</div>` : ''}</td>
                    <td class="num"><strong>${money(it.total)}</strong> ${inShekels(it.total)}</td>
                    <td class="actions"><button type="button" class="link-btn" data-act="remove">Remove</button></td>
                  </tr>`,
                )}</tbody>
                <tfoot><tr><td></td><td colspan="2"><strong>Total</strong></td><td class="num"><strong>${list.copies}</strong></td><td></td><td class="num"><strong>${money(list.total)}</strong> ${inShekels(list.total)}</td><td></td></tr></tfoot>
              </table>
            </div>
            ${list.unpriced ? html`<p class="muted small">${list.unpriced} card${list.unpriced === 1 ? ' has' : 's have'} no TCGplayer market price and count as $0.</p>` : ''}
          </section>`
        : html`
          <section class="panel welcome">
            <p>Pick cards on <a href="#/sell">Suggested to sell</a>: each click puts a copy on this list.
              Then come back here and press <strong>Finalize</strong> for a picture to post on WhatsApp.</p>
          </section>`}`;

    root.querySelector('[data-act="finalize"]')?.addEventListener('click', () =>
      openShareDialog({ kind: 'WTS', items: list.items, priceDate: list.price_date, showQty: true }),
    );
    root.querySelector('[data-act="export-pdf"]')?.addEventListener('click', async e => {
      const button = e.currentTarget;
      const label = button.textContent;
      button.disabled = true;
      button.textContent = 'Making PDF…';
      try {
        const pages = await exportPdf({
          kind: 'WTS',
          items: list.items,
          priceDate: list.price_date,
          showQty: true,
          onProgress: (done, total) => {
            if (done < total) button.textContent = `Loading images ${done}/${total}…`;
            else button.textContent = 'Making PDF…';
          },
        });
        toast(`PDF saved: ${pages} page${pages === 1 ? '' : 's'}.`, 'success');
      } catch (err) {
        toast(`Could not make the PDF: ${err.message}`, 'error');
      } finally {
        button.textContent = label;
        button.disabled = false;
      }
    });
    root.querySelector('[data-act="clear"]')?.addEventListener('click', async e => {
      e.currentTarget.disabled = true;
      const before = list.items.map(it => ({ product_id: it.product_id, sub_type: it.sub_type, quantity: it.quantity }));
      try {
        await api.clearWts();
        await refresh();
        toast('WTS list cleared.', 'success', {
          action: {
            label: 'Undo',
            onClick: async () => {
              try {
                for (const it of before) await api.setWts(it.product_id, it.sub_type, it.quantity);
                await refresh();
              } catch (err) {
                toast(err.message, 'error');
              }
            },
          },
        });
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  async function refresh() {
    list = await api.wts();
    paintWtsCount({ count: list.items.length });
    if (isCurrent()) paint();
    else rerenderTradePage();
  }

  /** After a repaint, put keyboard focus back on the stepper button that was pressed. */
  function refocus(key, act) {
    const row = root.querySelector(`tr[data-key="${CSS.escape(key)}"]`);
    if (!row) return;
    const other = act === 'plus' ? 'minus' : 'plus';
    const target = [act, other].map(a => row.querySelector(`[data-act="${a}"]`)).find(b => b && !b.disabled);
    target?.focus();
  }

  root.addEventListener('click', async e => {
    const button = e.target.closest('[data-act]');
    const row = button?.closest('tr[data-key]');
    if (!row) return;
    const it = list.items.find(x => `${x.product_id}|${x.sub_type}` === row.dataset.key);
    if (!it || button.disabled) return;
    const act = button.dataset.act;
    const next = act === 'plus' ? it.quantity + 1 : act === 'minus' ? it.quantity - 1 : 0;
    button.disabled = true;
    try {
      await api.setWts(it.product_id, it.sub_type, next);
      await refresh();
      if (act !== 'remove') refocus(row.dataset.key, act);
      if (act === 'remove') {
        toast(`Took ${it.name} off the list.`, 'success', {
          action: {
            label: 'Undo',
            onClick: async () => {
              try {
                await api.setWts(it.product_id, it.sub_type, it.quantity);
                await refresh();
              } catch (err) {
                toast(err.message, 'error');
              }
            },
          },
        });
      }
    } catch (err) {
      toast(err.message, 'error');
      button.disabled = false;
    }
  });

  paint();
}
