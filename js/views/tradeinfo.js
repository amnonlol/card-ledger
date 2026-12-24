// "How this list is made": the collecting rules, and which Luffy counts for each product.
import { api } from '../api.js';
import { html, imageUrl, inShekels, money } from '../util.js';

export function rulesPanel({ minPrice = 10 } = {}) {
  return html`
    <details class="panel rules-panel">
      <summary><h2>How these lists are made</h2></summary>
      <ul class="rules">
        <li><strong>You collect</strong> every Uta, Boa Hancock, Koby and Nefeltari Vivi card (Ms. Wednesday included) and every DON!! card,
          one copy of each version, and <strong>one Luffy per product</strong>: the Luffy on the product's cover, or the one that stands for it.
          A product is a booster set, a deck, a release event, or the promo product named on the card (e.g. "Winner Pack Vol. 1").
          For each product, the most valuable version of its Luffy that you own is the one kept.
          You also keep <strong>one of every alternate-art leader</strong> worth up to $1,000 (alternate art, parallel,
          SP, manga, and leaders reprinted with new art in promo sets such as anniversary sets); above $1,000 they
          stay suggested.</li>
        <li><strong>S2S</strong> (suggested to sell): cards worth at least ${money(minPrice)} at TCGplayer market that you don't collect,
          and extra copies of the ones you do (keep 1). Cards already on your WTS or WTB list are not suggested again
          (Everything I own still shows them).</li>
        <li><strong>S2B</strong> (suggested to buy): Uta, Boa Hancock, Koby, Vivi and DON!! cards you don't own, and each product's Luffy when you don't have it:
          the version on the cover, or an alternate art or parallel (never the manga/SP chase versions). Base prints
          from opening boxes don't count when a special version exists. Cards already on your WTB list (Missing playset and
          Missing alt leaders included) or WTS list are left out. <strong>WTB</strong> on a card puts it on your own WTB list.</li>
        <li>Wrong guess? <strong>Keep</strong> on a card stops it being suggested for sale; <strong>Not wanted</strong> stops it being suggested to buy.
          Both can be undone from the Kept and Hidden tabs.</li>
      </ul>
      <details class="luffy-table">
        <summary>The Luffy for each product</summary>
        <div class="luffy-body"><p class="muted small">Loading…</p></div>
      </details>
    </details>`;
}

export function bindRulesPanel(root) {
  const box = root.querySelector('.luffy-table');
  if (!box) return;
  box.addEventListener(
    'toggle',
    async () => {
      const body = box.querySelector('.luffy-body');
      try {
        const rows = await api.luffyTable();
        body.innerHTML = html`
          <p class="muted small">${rows.length} products have Luffy cards. Newest first. A pick marked "best guess" came from rarity alone.</p>
          <div class="table-scroll">
            <table class="luffy-rows">
              <thead><tr><th>Product</th><th>Its Luffy</th><th>You own</th></tr></thead>
              <tbody>${rows.map(
                r => html`<tr>
                  <td>${r.product}</td>
                  <td>${r.number ?? r.target?.name ?? '—'}<div class="muted tiny">${r.why}</div></td>
                  <td>
                    ${r.owned.map(o => html`<div><a href="#/card/${o.product_id}">${o.name}</a> <span class="muted">×${o.owned}</span></div>`)}
                    ${r.has !== 'yes' && r.target
                      ? html`<div><span class="muted">${r.has === 'base' ? 'only the base print · ' : 'none · '}${r.target.hidden ? 'not wanted' : 'suggested to buy'}:</span>
                          <a href="#/card/${r.target.product_id}">${r.target.name}</a> <span class="muted">${money(r.target.price)} ${inShekels(r.target.price)}</span></div>`
                      : ''}
                  </td>
                </tr>`,
              )}</tbody>
            </table>
          </div>`;
      } catch (err) {
        body.innerHTML = html`<p class="muted small">Could not load: ${err.message}</p>`;
      }
    },
    { once: true },
  );
}

/** Small card image for tables. */
export function thumb(it) {
  return it.image_url ? html`<img loading="lazy" src="${imageUrl(it.image_url, 200)}" alt="">` : '';
}
