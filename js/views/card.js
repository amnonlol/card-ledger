import { api } from '../api.js';
import { refreshPortfolios, rerender, state } from '../app.js';
import { lineChart } from '../chart.js';
import { delta, eur, fmtDate, html, imageUrl, inShekels, mine, money, raw, shekelRateNote, shortDate, toast, usdPerEur } from '../util.js';
import { basisLabel, bindConfirmDelete, bindItemFields, editItemDialog, gradeLabel, itemFields, readItemFields } from './itemform.js';
import { loadWtbState, wtbButton } from '../wtbtoggle.js';
import { addContents, quickAdd, removeOne } from './quickadd.js';
import { bindQuickAdd, cardTile } from './components.js';
import { mountLuffyPlace } from './luffyplace.js';

// Colour follows the variant, never its rank: Normal is always slot 1, Foil slot 2.
const VARIANT_SLOTS = ['Normal', 'Foil'];
// Slot 3: the only cards with another variant are ones TCGplayer does not list, which have no Cardmarket line.
const CARDMARKET_COLOR = 'var(--series-3)';
function variantColor(subType, extras) {
  const i = VARIANT_SLOTS.indexOf(subType);
  const slot = i >= 0 ? i + 1 : Math.min(3 + extras.indexOf(subType), 3);
  return `var(--series-${slot})`;
}

const RANGES = [['30d', '30D'], ['90d', '90D'], ['1y', '1Y'], ['all', 'All']];

function attr(label, value) {
  return value ? html`<div><dt>${label}</dt><dd>${value}</dd></div>` : '';
}

function change(now, then) {
  return delta(now != null && then != null ? now - then : null, then ? ((now - then) / then) * 100 : null);
}

function cardmarketBox(card) {
  const cm = card.cardmarket;
  if (!card.is_card) return '';
  if (!cm) return html`<p class="muted small cm-none">No Cardmarket match for this card.</p>`;
  const byPrice = /price/.test(cm.method);
  return html`
    <div class="cm-box">
      <h3>Cardmarket <span class="muted small">EUR${cm.price_date ? `, ${fmtDate(cm.price_date)}` : ''}</span></h3>
      <dl class="cm-prices">
        <div><dt>Trend</dt><dd><strong>${eur(cm.trend)}</strong></dd></div>
        <div><dt>From</dt><dd>${eur(cm.low)}</dd></div>
        <div><dt>7-day avg</dt><dd>${eur(cm.avg7)}</dd></div>
        <div><dt>30-day avg</dt><dd>${eur(cm.avg30)}</dd></div>
      </dl>
      <p class="muted tiny">Matched by set and card number${byPrice ? '. Cardmarket does not name versions, so parallels and alternate arts are paired by price' : ''}.
        <a href="${cm.search_url}" target="_blank" rel="noopener noreferrer">Find it on Cardmarket ↗</a></p>
    </div>`;
}

/**
 * Every other print of the card's number, as tiles. Nothing for sealed products and DON!! cards (no
 * number), nor from a server older than the list.
 */
function otherVersionsSection(card) {
  const others = card.other_versions;
  if (!card.is_card || !card.number || !others) return '';
  return html`
    <section class="other-versions" aria-labelledby="other-versions-title">
      <h2 id="other-versions-title">Other versions <span class="muted small">${card.number}${others.length ? ` · ${others.length}` : ''}</span></h2>
      ${others.length
        ? html`<div class="grid">${others.map(cardTile)}</div>`
        : html`<p class="muted">No other version of ${card.number}.</p>`}
    </section>`;
}

const shekelNote = () => {
  const note = shekelRateNote();
  return note ? html`<p class="muted tiny shekel-note">Market in shekels at ${note}.</p>` : '';
};

/** Prices of a card TCGplayer does not list: Collectr's, as of the day they were read. */
function collectrPrices(card, extras) {
  return html`
    <table class="price-table">
      <thead><tr><th>Variant</th><th class="num">Collectr</th><th class="num">7 days</th><th class="num">30 days</th></tr></thead>
      <tbody>${card.prices.map(
        p => html`<tr>
          <td><span class="line-key" style="background:${variantColor(p.sub_type, extras)}"></span>${p.sub_type}</td>
          <td class="num"><strong>${money(p.price)}</strong> ${inShekels(p.price)}</td>
          <td class="num">${change(p.price, p.market_7d)}</td>
          <td class="num">${change(p.price, p.market_30d)}</td>
        </tr>`,
      )}</tbody>
    </table>
    ${shekelNote()}
    <p class="muted small">TCGplayer does not list this card. This is Collectr's price for an ungraded copy on that day; it does not update by itself.</p>`;
}

export async function renderCard(main, { params, query, isCurrent }) {
  const id = Number(params[0]);
  const range = RANGES.some(([r]) => r === query.range) ? query.range : '90d';
  const [card, history] = await Promise.all([api.card(id), api.cardHistory(id, range), loadWtbState()]);
  if (!isCurrent()) return;

  const subTypes = card.prices.length ? card.prices.map(p => p.sub_type) : ['Normal'];
  const extras = subTypes.filter(s => !VARIANT_SLOTS.includes(s));
  const priceDate = card.prices[0]?.price_date;
  const fx = history.fx;
  const cmPoints = history.cardmarket?.points ?? [];
  const cmLine = !!(fx && cmPoints.length && history.series.length);

  main.innerHTML = html`
    <nav class="crumbs"><a href="#/sets">Sets</a> / <a href="#/sets/${card.group_id}">${card.set_abbr || card.set_name}</a> / <span>${card.number || card.name}</span></nav>
    <div class="card-page">
      <div class="card-art">
        <div class="card-art-img">
          ${card.image_url ? html`<img src="${imageUrl(card.image_url, 'large')}" alt="${card.name}">` : html`<div class="noimg">No image</div>`}
          ${wtbButton(card)}
        </div>
        ${card.url ? html`<a class="btn secondary block" href="${card.url}" target="_blank" rel="noopener noreferrer">View on ${card.unlisted ? 'Collectr' : 'TCGplayer'} ↗</a>` : ''}
        ${card.is_card ? html`<div id="luffy-place"></div>` : ''}
      </div>
      <div class="card-info">
        <h1>${card.name}</h1>
        <p class="muted">${card.number ? html`${card.number} · ` : ''}${card.rarity ? html`${card.rarity} · ` : ''}<a href="#/sets/${card.group_id}">${card.set_name}</a>${card.is_presale ? html` · <span class="pill">Presale</span>` : ''}</p>

        <section class="panel">
          <h2>Prices <span class="muted small">${card.unlisted ? 'Collectr, raw' : 'TCGplayer, near mint'}${priceDate ? `, ${fmtDate(priceDate)}` : ''}</span></h2>
          ${card.unlisted ? collectrPrices(card, extras) : card.prices.length
            ? html`<table class="price-table">
                <thead><tr><th>Variant</th><th class="num">Market</th><th class="num">Low</th><th class="num">Mid</th><th class="num">7 days</th><th class="num">30 days</th></tr></thead>
                <tbody>${card.prices.map(
                  p => html`<tr>
                    <td><span class="line-key" style="background:${variantColor(p.sub_type, extras)}"></span>${p.sub_type}</td>
                    <td class="num"><strong>${money(p.market)}</strong> ${inShekels(p.market)}${p.market == null && p.last_market != null
                      ? html`<div class="muted tiny" title="TCGplayer has no market price today; values use the last one on record">last ${money(p.last_market)} ${inShekels(p.last_market)} · ${shortDate(p.last_market_date)}</div>`
                      : ''}</td>
                    <td class="num">${money(p.low)}</td>
                    <td class="num">${money(p.mid)}</td>
                    <td class="num">${p.market == null ? html`<span class="muted">—</span>` : change(p.market, p.market_7d)}</td>
                    <td class="num">${p.market == null ? html`<span class="muted">—</span>` : change(p.market, p.market_30d)}</td>
                  </tr>`,
                )}</tbody>
              </table>
              ${shekelNote()}`
            : html`<p class="muted">TCGplayer has no price for this product yet.</p>`}
          ${card.unlisted ? '' : cardmarketBox(card)}
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>${card.unlisted ? 'Collectr price history' : 'Market price history'}</h2>
            <div class="segmented" role="group" aria-label="Time range">
              ${RANGES.map(([r, label]) => html`<button type="button" data-range="${r}" aria-pressed="${r === range}">${label}</button>`)}
            </div>
          </div>
          <div id="price-chart"></div>
          ${!card.unlisted && history.series.length && history.series[0].points.length < 8
            ? html`<p class="muted small">Only ${history.series[0].points.length} snapshot(s) stored. History grows each day the app updates; Settings can load older prices.</p>`
            : ''}
          ${cmLine
            ? html`<p class="muted small">The right axis shows the left axis in euros at the ECB rate of ${fmtDate(fx.date)}, 1 EUR = ${usdPerEur(fx)}, and the Cardmarket line is placed with the same rate.
                ${cmPoints.length < 8 ? `Cardmarket publishes no price history, so its line starts on ${fmtDate(cmPoints[0].date)} and gains a point with each daily update.` : ''}</p>`
            : ''}
        </section>

        <section class="panel">
          <h2>In your collection</h2>
          <div class="quick-add" role="group" aria-label="Quick add">
            ${subTypes.length > 1
              ? html`<label class="inline-label">Variant
                  <select id="qa-variant">${subTypes.map(s => html`<option>${s}</option>`)}</select>
                </label>`
              : ''}
            <button type="button" class="btn secondary" data-qa="1">Add 1</button>
            <button type="button" class="btn secondary" data-qa="4">Add 4</button>
            <button type="button" class="btn secondary" data-qa="-1" title="Remove 1 copy from your collection (from the lot you added to or changed last; a lot that runs out is deleted)" ${card.owned_items.length ? '' : raw('disabled')}>Remove 1</button>
            ${card.is_card ? '' : html`<button type="button" class="btn secondary" data-qa="contents" title="Add the cards that come in it">Add contents…</button>`}
            <span class="muted small">Raw, near mint, no price paid${state.portfolios.length > 1 ? html`, to ${state.portfolios.find(p => p.id === state.portfolioId)?.name}` : ''}.</span>
          </div>
          <div id="owned"></div>
          <details class="add-box" ${card.owned_items.length ? '' : raw('open')}>
            <summary class="btn">Add to collection</summary>
            <form id="add-form">
              ${itemFields({ item: { sub_type: subTypes[0] }, subTypes })}
              <div class="form-actions"><button class="btn" type="submit">Add</button></div>
            </form>
          </details>
        </section>

        <section class="panel">
          <h2>Card details</h2>
          <dl class="attrs">
            ${attr('Type', card.card_type)}
            ${attr('Color', card.color?.replace(/;/g, ' / '))}
            ${attr('Cost', card.cost)}
            ${attr('Life', card.life)}
            ${attr('Power', card.power)}
            ${attr('Counter', card.counter)}
            ${attr('Attribute', card.attribute)}
            ${attr('Types', card.subtypes?.replace(/;/g, ' / '))}
          </dl>
          ${card.description ? html`<p class="effect">${card.description}</p>` : ''}
          ${!card.is_card ? html`<p class="muted">Sealed product.</p>` : ''}
        </section>
      </div>
    </div>
    ${otherVersionsSection(card)}`;

  const chart = lineChart(main.querySelector('#price-chart'), {
    title: `${card.name} ${card.unlisted ? 'Collectr' : 'market'} price`,
    yFormat: v => money(v),
    tickFormat: (v, step) => money(v, { whole: step >= 1 }),
    emptyText: 'No price history stored for this product yet.',
    rightAxis: cmLine
      ? {
          fromLeft: v => v / fx.usd_per_eur,
          tickFormat: (v, step) => eur(v, { whole: step >= 1 }),
          description: `Left axis in US dollars, right axis the same scale in euros at 1 EUR = ${usdPerEur(fx)}`,
        }
      : null,
    series: [
      ...history.series.map(s => ({
        label: s.sub_type,
        legend: cmLine ? `TCGplayer ${s.sub_type}, USD (left axis)` : s.sub_type,
        color: variantColor(s.sub_type, extras),
        points: s.points.map(p => ({ x: p.date, y: p.market })),
      })),
      ...(cmLine
        ? [{
            label: 'Cardmarket',
            legend: 'Cardmarket trend, EUR (right axis)',
            color: CARDMARKET_COLOR,
            points: cmPoints.map(p => ({ x: p.date, y: p.trend })),
            toLeft: v => v * fx.usd_per_eur,
            format: v => eur(v),
          }]
        : []),
    ],
  });

  main.querySelectorAll('[data-range]').forEach(btn =>
    btn.addEventListener('click', () => {
      location.hash = `#/card/${id}?range=${btn.dataset.range}`;
    }),
  );

  renderOwned(main.querySelector('#owned'), card, subTypes);
  if (card.is_card) mountLuffyPlace(main.querySelector('#luffy-place'), card);

  const versionsGrid = main.querySelector('.other-versions .grid');
  if (versionsGrid) {
    const versions = new Map(card.other_versions.map(v => [v.product_id, v]));
    bindQuickAdd(versionsGrid, tile => versions.get(Number(tile.dataset.id)));
  }

  // After a quick add, or its undo, show the new copies if this card is still on screen.
  const here = location.hash;
  const removeBtn = main.querySelector('.quick-add [data-qa="-1"]');
  let ownedLots = card.owned_items.length;
  const onChange = async () => {
    if (location.hash !== here) return;
    try {
      const fresh = await api.card(id);
      if (location.hash !== here) return;
      renderOwned(main.querySelector('#owned'), fresh, subTypes);
      ownedLots = fresh.owned_items.length;
      removeBtn.disabled = !ownedLots;
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  main.querySelectorAll('.quick-add [data-qa]').forEach(btn =>
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        if (btn.dataset.qa === 'contents') await addContents(card, { onChange });
        else if (btn.dataset.qa === '-1') await removeOne(card, { onChange });
        else await quickAdd(card, Number(btn.dataset.qa), { subType: main.querySelector('#qa-variant')?.value ?? subTypes[0], onChange });
      } finally {
        btn.disabled = btn === removeBtn && !ownedLots;
      }
    }),
  );

  const form = main.querySelector('#add-form');
  bindItemFields(form);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api.addItem({ ...readItemFields(form), product_id: id });
      toast('Added to your collection.', 'success');
      await refreshPortfolios();
      rerender();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  return () => chart.destroy();
}

function renderOwned(root, card, subTypes) {
  const items = card.owned_items;
  if (!items.length) {
    root.innerHTML = html`<p class="muted">Not in your collection yet.</p>`;
    return;
  }
  const multiPortfolio = state.portfolios.length > 1;
  root.innerHTML = html`
    <table class="owned-table">
      <thead><tr>
        ${multiPortfolio ? html`<th>Portfolio</th>` : ''}
        <th>Variant</th><th>Condition</th><th class="num">Qty</th><th class="num">Value each</th><th class="num">Total</th><th class="num">Paid each</th><th></th>
      </tr></thead>
      <tbody>${items.map(
        it => html`<tr>
          ${multiPortfolio ? html`<td>${it.portfolio_name}</td>` : ''}
          <td>${it.sub_type}</td>
          <td>${gradeLabel(it)}</td>
          <td class="num">${it.quantity}</td>
          <td class="num">${money(it.unit_value)} ${inShekels(it.unit_value)}<div class="muted tiny">${basisLabel(it)}</div></td>
          <td class="num"><strong>${mine(money(it.total_value))}</strong> ${inShekels(it.total_value, { own: true })}</td>
          <td class="num">${it.purchase_price == null ? money(null) : mine(money(it.purchase_price))}</td>
          <td class="actions">
            <button type="button" class="link-btn" data-edit="${it.id}">Edit</button>
            <button type="button" class="link-btn" data-delete="${it.id}">Delete</button>
          </td>
        </tr>`,
      )}</tbody>
    </table>`;
  root.querySelectorAll('[data-edit]').forEach(btn =>
    btn.addEventListener('click', async () => {
      const item = items.find(i => i.id === Number(btn.dataset.edit));
      if (await editItemDialog(item, { subTypes })) {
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
