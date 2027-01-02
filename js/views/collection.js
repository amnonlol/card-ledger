import { api } from '../api.js';
import { navigate, refreshPortfolios, rerender, state } from '../app.js';
import { lineChart } from '../chart.js';
import { debounce, delta, eur, fmtDate, HIDDEN_VALUE, html, imageUrl, inShekels, mine, money, moneyAndNis, raw, setValuesHidden, toast, usdPerEur, valuesHidden } from '../util.js';
import { basisLabel, bindConfirmDelete, editItemDialog, gradeLabel } from './itemform.js';

const RANGES = [['30d', '30D'], ['90d', '90D'], ['1y', '1Y'], ['all', 'All']];
const SORTS = [['value', 'Value'], ['gain', 'Gain'], ['name', 'Name'], ['set', 'Set & number'], ['added', 'Recently added']];

const EYE = '<path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12Z"/><circle cx="12" cy="12" r="3.2"/>';

/** Collectr's eye button: hide or show what the collection is worth. */
function eyeButton() {
  const hidden = valuesHidden();
  const label = hidden ? 'Show what your collection is worth' : 'Hide what your collection is worth';
  return html`<button type="button" class="icon-btn eye-btn" data-action="hide-values" aria-pressed="${hidden}" aria-label="${label}" title="${label}">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">${raw(EYE)}${hidden ? raw('<path d="M4 20 20 4"/>') : ''}</svg>
  </button>`;
}

export async function renderCollection(main, { params, query, isCurrent }) {
  await refreshPortfolios();
  const id = params[0] ? Number(params[0]) : state.portfolioId;
  if (!state.portfolios.some(p => p.id === id)) {
    navigate(`/collection/${state.portfolioId}`, {}, { replace: true });
    return renderCollection(main, { params: [String(state.portfolioId)], query, isCurrent });
  }
  state.portfolioId = id;
  const range = RANGES.some(([r]) => r === query.range) ? query.range : '90d';
  const sort = SORTS.some(([s]) => s === query.sort) ? query.sort : 'value';
  const [detail, history] = await Promise.all([api.portfolio(id, { sort }), api.portfolioHistory(id, range)]);
  if (!isCurrent()) return;
  const { portfolio, summary, by_set: bySet, items } = detail;
  // Cardmarket's euros share the dollar scale through one exchange rate, so the line needs one.
  const fx = history.fx;
  const cmLine = !!(fx && history.cardmarket?.points.length && history.points.length);
  // Sealed products are kept apart from cards and start folded away.
  const cardItems = items.filter(it => it.is_card);
  const sealedItems = items.filter(it => !it.is_card);

  main.innerHTML = html`
    <header class="page-head row">
      <div>
        <h1>Collection</h1>
        <div class="tabs" role="tablist" aria-label="Portfolios">
          ${state.portfolios.map(p => html`<a role="tab" href="#/collection/${p.id}" aria-selected="${p.id === id}" class="${p.id === id ? 'active' : ''}">${p.name}</a>`)}
          <button type="button" class="tab-add" data-action="new" title="New portfolio" aria-label="New portfolio">+</button>
        </div>
      </div>
      <div class="head-actions">
        <a class="btn secondary" href="${api.exportUrl(id)}" download>Export CSV</a>
        <label class="btn secondary file-btn">Import CSV<input type="file" accept=".csv,text/csv" data-action="import" hidden></label>
        <button type="button" class="btn secondary" data-action="rename">Rename</button>
        ${state.portfolios.length > 1 ? html`<button type="button" class="btn secondary" data-action="delete">Delete portfolio</button>` : ''}
      </div>
    </header>

    <section class="stat-tiles">
      <div class="stat-tile">
        <span class="stat-label with-eye"><span>Total value <span class="muted">TCGplayer market</span></span>${eyeButton()}</span>
        <span class="stat-hero">${mine(money(summary.total_value))} ${inShekels(summary.total_value, { own: true })}</span>
        <span class="muted small">${summary.cards.toLocaleString()} card${summary.cards === 1 ? '' : 's'} ${mine(moneyAndNis(summary.cards_value, { whole: true }))}${summary.sealed ? html` · ${summary.sealed} sealed ${mine(moneyAndNis(summary.sealed_value, { whole: true }))}` : ''}</span>
      </div>
      <div class="stat-tile">
        <span class="stat-label">Cardmarket</span>
        <span class="stat-value">${summary.cm_copies ? mine(eur(summary.cm_value, { whole: true })) : '—'}</span>
        <span class="muted small">${summary.cm_copies
          ? `trend price for ${summary.cm_copies.toLocaleString()} of ${(summary.cards + summary.sealed).toLocaleString()} copies`
          : 'no Cardmarket prices yet: Settings → Update now'}</span>
      </div>
      <div class="stat-tile">
        <span class="stat-label">Paid</span>
        <span class="stat-value">${summary.gain == null ? '—' : mine(money(summary.cost_basis))}</span>
        <span class="muted small">${summary.gain == null ? 'no purchase prices entered yet' : 'for lots with a purchase price'}</span>
      </div>
      <div class="stat-tile">
        <span class="stat-label">Gain / loss</span>
        <span class="stat-value">${summary.gain == null ? '—' : mine(delta(summary.gain, summary.gain_pct))}</span>
        <span class="muted small">current value vs. price paid</span>
      </div>
      ${summary.unpriced || summary.graded_raw || summary.last_market || summary.collectr
        ? html`<div class="stat-tile notice">
            <span class="stat-label">Worth knowing</span>
            ${summary.last_market ? html`<span class="small">${summary.last_market} cop${summary.last_market === 1 ? 'y has' : 'ies have'} no TCGplayer market price today and use${summary.last_market === 1 ? 's' : ''} the last one on record (date shown in the list).</span>` : ''}
            ${summary.collectr ? html`<span class="small">${summary.collectr} cop${summary.collectr === 1 ? 'y is of a card' : 'ies are of cards'} <a href="#/sets/kind/unlisted">not on TCGplayer</a>, at Collectr's price (date shown in the list).</span>` : ''}
            ${summary.unpriced ? html`<span class="small">${summary.unpriced} cop${summary.unpriced === 1 ? 'y has' : 'ies have'} never had a TCGplayer market price.</span>` : ''}
            ${summary.graded_raw ? html`<span class="small">${summary.graded_raw} graded cop${summary.graded_raw === 1 ? 'y is' : 'ies are'} valued at the raw market price.</span>` : ''}
          </div>`
        : ''}
    </section>

    ${items.length || query.q
      ? html`
        <section class="panel">
          <div class="panel-head">
            <h2>Value of current holdings</h2>
            <div class="segmented" role="group" aria-label="Time range">
              ${RANGES.map(([r, label]) => html`<button type="button" data-range="${r}" aria-pressed="${r === range}">${label}</button>`)}
            </div>
          </div>
          <div id="value-chart"></div>
          <p class="muted small">What today's holdings were worth on each date with stored prices. It does not account for when you bought them.</p>
          ${cmLine
            ? html`<p class="muted small">Cardmarket covers the ${summary.cm_copies.toLocaleString()} of ${(summary.cards + summary.sealed).toLocaleString()} copies matched to a Cardmarket product.
                ${valuesHidden()
                  ? `The Cardmarket line is placed at the ECB rate of ${fmtDate(fx.date)}, 1 EUR = ${usdPerEur(fx)}.`
                  : `The right axis shows the left axis in euros at the ECB rate of ${fmtDate(fx.date)}, 1 EUR = ${usdPerEur(fx)}, and the Cardmarket line is placed with the same rate.`}
                ${history.cardmarket.points.length < 8 ? `Cardmarket publishes no price history, so its line starts on ${fmtDate(history.cardmarket.points[0].date)} and gains a point with each daily update.` : ''}</p>`
            : summary.cm_copies && !fx
              ? html`<p class="muted small">The Cardmarket line appears after the next update loads the euro exchange rate.</p>`
              : ''}
        </section>

        <div class="two-col">
          <div>
            <section class="panel">
              <div class="panel-head">
                <h2>Cards <span class="muted small">${cardItems.length.toLocaleString()} lot${cardItems.length === 1 ? '' : 's'}</span></h2>
                <div class="inline-controls">
                  <input type="search" class="search small" placeholder="Filter…" value="${query.q || ''}" data-action="filter" aria-label="Filter collection">
                  <select data-action="sort" aria-label="Sort">${SORTS.map(([v, l]) => html`<option value="${v}" ${v === sort ? raw('selected') : ''}>${l}</option>`)}</select>
                </div>
              </div>
              <div id="items"></div>
            </section>
            ${sealedItems.length
              ? html`<details class="panel sealed-panel" ${query.sealed === '1' ? raw('open') : ''}>
                  <summary><h2>Sealed products <span class="muted small">${sealedItems.length} lot${sealedItems.length === 1 ? '' : 's'} · ${mine(moneyAndNis(summary.sealed_value))}</span></h2></summary>
                  <div id="sealed-items"></div>
                </details>`
              : ''}
          </div>
          <section class="panel">
            <h2>By set</h2>
            ${bySetList(bySet, summary.total_value)}
          </section>
        </div>`
      : html`
        <section class="panel welcome">
          <h2>${portfolio.name} is empty</h2>
          <p>Find a card in <a href="#/">Explore</a> or <a href="#/sets">Sets</a> and use “Add to collection”, or import a CSV.</p>
        </section>`}`;

  let chart;
  const chartEl = main.querySelector('#value-chart');
  if (chartEl) {
    // Hidden: the line keeps its shape, without a number on the axes, in the tooltip or in a table.
    const hidden = valuesHidden();
    const series = [{
      label: cmLine ? 'TCGplayer' : 'Value',
      legend: hidden ? 'TCGplayer market' : 'TCGplayer market, USD (left axis)',
      color: 'var(--series-1)',
      points: history.points.map(p => ({ x: p.date, y: p.value })),
    }];
    if (cmLine) {
      series.push({
        label: 'Cardmarket',
        legend: hidden ? 'Cardmarket trend' : 'Cardmarket trend, EUR (right axis)',
        color: 'var(--series-2)',
        points: history.cardmarket.points.map(p => ({ x: p.date, y: p.value })),
        toLeft: v => v * fx.usd_per_eur,
        format: v => (hidden ? HIDDEN_VALUE : eur(v)),
      });
    }
    chart = lineChart(chartEl, {
      title: `${portfolio.name} value`,
      yFormat: v => (hidden ? HIDDEN_VALUE : money(v)),
      tickFormat: (v, step) => (hidden ? '' : money(v, { whole: step >= 1 })),
      dataTable: !hidden,
      rightAxis: cmLine && !hidden
        ? {
            fromLeft: v => v / fx.usd_per_eur,
            tickFormat: (v, step) => eur(v, { whole: step >= 1 }),
            description: `Left axis in US dollars, right axis the same scale in euros at 1 EUR = ${usdPerEur(fx)}`,
          }
        : null,
      emptyText: 'No price history yet.',
      series,
    });
  }
  const paintItems = q => {
    if (main.querySelector('#items')) renderItems(main.querySelector('#items'), cardItems, q, 'cards');
    if (main.querySelector('#sealed-items')) renderItems(main.querySelector('#sealed-items'), sealedItems, q, 'sealed products');
  };
  paintItems(query.q || '');

  main.querySelector('[data-action="hide-values"]').addEventListener('click', () => {
    setValuesHidden(!valuesHidden());
    rerender();
  });
  main.querySelectorAll('[data-range]').forEach(btn =>
    btn.addEventListener('click', () => navigate(`/collection/${id}`, { ...query, range: btn.dataset.range })),
  );
  main.querySelector('[data-action="sort"]')?.addEventListener('change', e => navigate(`/collection/${id}`, { ...query, sort: e.target.value }));
  main.querySelector('[data-action="filter"]')?.addEventListener(
    'input',
    debounce(e => {
      navigate(`/collection/${id}`, { ...query, q: e.target.value }, { replace: true });
      paintItems(e.target.value);
    }, 150),
  );

  main.querySelector('[data-action="new"]').addEventListener('click', () => promptName('New portfolio', '', async name => {
    const p = await api.createPortfolio(name);
    await refreshPortfolios();
    navigate(`/collection/${p.id}`);
  }));
  main.querySelector('[data-action="rename"]').addEventListener('click', () => promptName('Rename portfolio', portfolio.name, async name => {
    await api.renamePortfolio(id, name);
    await refreshPortfolios();
    rerender();
  }));
  const del = main.querySelector('[data-action="delete"]');
  if (del) {
    bindConfirmDelete(del, async () => {
      try {
        await api.deletePortfolio(id);
        await refreshPortfolios();
        navigate(`/collection/${state.portfolios[0].id}`);
        toast('Portfolio deleted.', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }
  main.querySelector('[data-action="import"]').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const res = await api.importCsv(id, await file.text());
      if (res.errors.length) {
        toast(`Nothing imported. ${res.errors.length} problem row(s): ${res.errors.slice(0, 3).map(x => `line ${x.line}: ${x.error}`).join('; ')}`, 'error');
      } else {
        toast(`Imported ${res.imported} lot(s).`, 'success');
        await refreshPortfolios();
        rerender();
      }
    } catch (err) {
      toast(err.message, 'error');
    }
    e.target.value = '';
  });

  return () => chart?.destroy();
}

function bySetList(bySet, total) {
  if (!bySet.length) return html`<p class="muted">Nothing yet.</p>`;
  return html`<ul class="by-set">${bySet.slice(0, 15).map(s => {
    const share = total ? (s.value / total) * 100 : 0;
    return html`<li>
      <a href="#/sets/${s.group_id}" title="${s.set_name}">${s.set_abbr || s.set_name}</a>
      <span class="by-set-bar" aria-hidden="true"><span style="width:${Math.max(share, 0.5).toFixed(1)}%"></span></span>
      <span class="num">${mine(money(s.value))} ${inShekels(s.value, { own: true, whole: true })}</span>
      <span class="muted small num">${s.quantity}</span>
    </li>`;
  })}</ul>${bySet.length > 15 ? html`<p class="muted small">+ ${bySet.length - 15} more sets</p>` : ''}`;
}

// Long collections render in pages so the table stays quick.
const PAGE = 200;

function renderItems(root, items, q, noun, limit = PAGE) {
  const needle = q.trim().toLowerCase();
  const matching = needle ? items.filter(it => `${it.name} ${it.number} ${it.set_name} ${it.note}`.toLowerCase().includes(needle)) : items;
  if (!matching.length) {
    root.innerHTML = needle ? html`<p class="muted">No ${noun} match “${q}”.</p>` : html`<p class="muted">No ${noun}.</p>`;
    return;
  }
  const shown = matching.slice(0, limit);
  root.innerHTML = html`
    <table class="items-table">
      <thead><tr>
        <th></th><th>Card</th><th>Variant</th><th>Cond.</th><th class="num">Qty</th>
        <th class="num">Value each</th><th class="num">Total</th><th class="num" title="Cardmarket trend price, EUR">Cardmarket</th><th class="num">Gain</th><th></th>
      </tr></thead>
      <tbody>${shown.map(
        it => html`<tr>
          <td class="thumb">${it.image_url ? html`<img loading="lazy" src="${imageUrl(it.image_url, 200)}" alt="">` : ''}</td>
          <td><a href="#/card/${it.product_id}">${it.name}</a><div class="muted tiny">${[it.number, it.set_abbr || it.set_name, it.note].filter(Boolean).join(' · ')}</div></td>
          <td>${it.sub_type}</td>
          <td>${gradeLabel(it)}</td>
          <td class="num">${it.quantity}</td>
          <td class="num">${money(it.unit_value)} ${inShekels(it.unit_value)}<div class="muted tiny">${basisLabel(it)}</div></td>
          <td class="num"><strong>${mine(money(it.total_value))}</strong> ${inShekels(it.total_value, { own: true })}</td>
          <td class="num">${it.cm_unit == null ? html`<span class="muted">—</span>` : eur(it.cm_unit)}</td>
          <td class="num">${it.gain == null ? html`<span class="muted">—</span>` : mine(delta(it.gain, it.cost ? (it.gain / it.cost) * 100 : null))}</td>
          <td class="actions">
            <button type="button" class="link-btn" data-edit="${it.id}">Edit</button>
            <button type="button" class="link-btn" data-delete="${it.id}">Delete</button>
          </td>
        </tr>`,
      )}</tbody>
    </table>
    ${matching.length > shown.length
      ? html`<div class="more"><button type="button" class="btn secondary" data-more>Show ${Math.min(PAGE, matching.length - shown.length)} more of ${(matching.length - shown.length).toLocaleString()}</button></div>`
      : ''}`;
  root.querySelector('[data-more]')?.addEventListener('click', () => renderItems(root, items, q, noun, limit + PAGE));
  root.querySelectorAll('[data-edit]').forEach(btn =>
    btn.addEventListener('click', async () => {
      const item = items.find(i => i.id === Number(btn.dataset.edit));
      const card = await api.card(item.product_id);
      if (await editItemDialog(item, { subTypes: card.prices.map(p => p.sub_type) })) {
        await refreshPortfolios();
        rerender();
      }
    }),
  );
  root.querySelectorAll('[data-delete]').forEach(btn =>
    bindConfirmDelete(btn, async () => {
      try {
        await api.deleteItem(Number(btn.dataset.delete));
        toast('Removed.', 'success');
        await refreshPortfolios();
        rerender();
      } catch (err) {
        toast(err.message, 'error');
      }
    }),
  );
}

/** Small name prompt in the shared dialog (no browser prompt()). */
function promptName(title, value, onSave) {
  const dialog = document.getElementById('item-dialog');
  dialog.innerHTML = html`
    <form method="dialog" class="dialog-form narrow">
      <h2>${title}</h2>
      <label>Name<input name="name" required maxlength="80" value="${value}"></label>
      <div class="dialog-actions">
        <button type="button" class="btn secondary" value="cancel">Cancel</button>
        <button type="submit" class="btn">Save</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  form.querySelector('[value="cancel"]').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await onSave(form.name.value.trim());
      dialog.close();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  dialog.showModal();
  form.name.select();
}
