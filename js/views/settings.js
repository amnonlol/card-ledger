import { api } from '../api.js';
import { refreshStatus, state } from '../app.js';
import { fmtDate, html, raw, setValuesHidden, shekelRateNote, timeAgo, toast, usdPerEur, valuesHidden } from '../util.js';

/** The same switch as the eye on the Collection page. */
const privacyPanel = () => html`
    <section class="panel">
      <h2>Privacy</h2>
      <label class="check"><input type="checkbox" data-action="hide-values" ${valuesHidden() ? raw('checked') : ''}> Hide what my collection is worth</label>
      <p class="muted small">Hides totals, prices paid and gains on the Collection, Sets, S2S and card pages. The number of cards and the market
        price of each card stay. The eye on the <a href="#/collection">Collection</a> page does the same. Remembered on this device only.</p>
    </section>`;

function bindPrivacyPanel(main) {
  main.querySelector('[data-action="hide-values"]').addEventListener('change', e => {
    setValuesHidden(e.target.checked);
    toast(e.target.checked ? 'Your collection’s value is hidden.' : 'Your collection’s value is shown.', 'success');
  });
}

export async function renderSettings(main, { isCurrent }) {
  const [settings, status] = await Promise.all([api.settings(), api.status()]);
  if (!isCurrent()) return;
  state.settings = settings;
  if (api.readOnly) return renderWebCopySettings(main, status);
  const c = status.catalog;
  const job = status.jobs.running;

  main.innerHTML = html`
    <header class="page-head"><h1>Settings</h1></header>
    ${privacyPanel()}

    <section class="panel">
      <h2>Data</h2>
      <p>Catalog and prices come from <strong>TCGplayer</strong>, through
        <a href="https://tcgcsv.com" target="_blank" rel="noopener noreferrer">TCGCSV</a>, which republishes TCGplayer's API once a day (about 20:00 UTC).
        Every value in the app is TCGplayer's <strong>market price</strong> for the variant. When TCGplayer has no market price today, the last one on record is used and its date is shown.${c.unlisted
          ? html` The ${c.unlisted} cards <a href="#/sets/kind/unlisted">not on TCGplayer</a> have Collectr's price instead, with its date; it doesn't update by itself.`
          : ''}</p>
      <p>Cardmarket prices (EUR trend) come from Cardmarket's public price guide, refreshed at most twice a day.
        Cardmarket does not name versions, so cards are matched by set and card number, and parallels by price.
        The euro rate for the charts and the shekel rate for prices in ₪ are the European Central Bank's daily reference rates.</p>
      <dl class="attrs">
        <div><dt>Products</dt><dd>${(c.cards ?? 0).toLocaleString()} cards, ${(c.sealed ?? 0).toLocaleString()} sealed, ${c.groups ?? 0} sets</dd></div>
        <div><dt>Prices dated</dt><dd>${fmtDate(c.price_date)}</dd></div>
        <div><dt>Last update</dt><dd>${status.lastSync ? timeAgo(status.lastSync.finished_at) : 'never'}</dd></div>
        <div><dt>Price history</dt><dd>${c.history_days ? `${c.history_days} days stored, from ${fmtDate(c.history_from)}` : 'none yet'}</dd></div>
        <div><dt>Cardmarket</dt><dd>${c.cm_price_date ? `${(c.cm_matched ?? 0).toLocaleString()} products matched, prices dated ${fmtDate(c.cm_price_date)}` : 'not loaded yet: choose Update now'}</dd></div>
        <div><dt>Euro rate</dt><dd>${c.fx ? `1 EUR = ${usdPerEur(c.fx)}, ECB rate of ${fmtDate(c.fx.date)}` : 'not loaded yet: choose Update now'}</dd></div>
        <div><dt>Shekel rate</dt><dd>${shekelRateNote() || 'not loaded yet: choose Update now'}</dd></div>
      </dl>
      <div class="form-actions">
        <button type="button" class="btn" data-action="sync" ${job ? raw('disabled') : ''}>Update now</button>
        <label class="check"><input type="checkbox" data-action="autosync" ${settings.autoSync ? raw('checked') : ''}> Check for new prices automatically (every 6 hours while the app runs)</label>
      </div>
    </section>

    <section class="panel">
      <h2>Load older prices</h2>
      <p>TCGCSV keeps a daily price archive back to February 8, 2024. Each day is a ~4 MB download (all games); only One Piece prices are kept.
        Needs <a href="https://www.7-zip.org/" target="_blank" rel="noopener noreferrer">7-Zip</a>.</p>
      <form class="form-grid narrow" data-action="backfill">
        <label>Go back (days)<input name="days" type="number" min="7" max="1100" value="365"></label>
        <label>One snapshot every (days)<input name="stepDays" type="number" min="1" max="31" value="7"></label>
        <div class="form-actions wide"><button class="btn secondary" type="submit" ${job ? raw('disabled') : ''}>Load history</button>
        <span class="muted small" data-estimate></span></div>
      </form>
    </section>`;

  bindPrivacyPanel(main);
  main.querySelector('[data-action="sync"]').addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      const r = await api.sync(true);
      toast(r.started ? 'Updating catalog and prices…' : 'An update is already running.');
      refreshStatus();
    } catch (err) {
      toast(err.message, 'error');
      e.target.disabled = false;
    }
  });
  main.querySelector('[data-action="autosync"]').addEventListener('change', async e => {
    await api.saveSettings({ autoSync: e.target.checked });
    toast(e.target.checked ? 'Automatic updates on.' : 'Automatic updates off.');
  });

  const backfillForm = main.querySelector('[data-action="backfill"]');
  const estimate = backfillForm.querySelector('[data-estimate]');
  const updateEstimate = () => {
    const n = Math.floor(Number(backfillForm.days.value) / Math.max(Number(backfillForm.stepDays.value), 1)) + 1;
    estimate.textContent = `Up to ${n} downloads, about ${Math.round(n * 4.2)} MB (dates already stored are skipped)`;
  };
  backfillForm.addEventListener('input', updateEstimate);
  updateEstimate();
  backfillForm.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const r = await api.backfill({ days: Number(backfillForm.days.value), stepDays: Number(backfillForm.stepDays.value) });
      toast(r.started ? 'Loading price history in the background…' : 'Another job is running.');
      refreshStatus();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

/** The web copy (pages/): when it was published, and the data it holds. Changes made in it go to its changelist. */
function renderWebCopySettings(main, status) {
  const c = status.catalog;
  const copy = api.webCopy;
  main.innerHTML = html`
    <header class="page-head"><h1>Settings</h1></header>
    ${privacyPanel()}

    <section class="panel">
      <h2>Web copy</h2>
      <p>This is a copy of Card Ledger, published from your PC ${copy.publishedAt ? `on ${fmtDate(copy.publishedAt)} (${timeAgo(copy.publishedAt)})` : ''}.
        What you change here (cards, the WTS and WTB lists, Keep and Not wanted, the Luffys binder) is kept on this device and listed in
        <a href="#/changelist">Changelist</a>, from where it goes to Card Ledger on your PC. Prices, portfolios and CSV files are only on the PC.</p>
      <p>Your collection, WTS list and the card images for its pictures are encrypted in this copy. This device remembers the password, with no time limit, until you forget it here or publish with a new password.</p>
      <p class="muted small" data-keep></p>
      <div class="form-actions">
        <button type="button" class="btn secondary" data-action="forget">Forget the password on this device</button>
      </div>
    </section>

    <section class="panel">
      <h2>Data</h2>
      <dl class="attrs">
        <div><dt>Products</dt><dd>${(c.cards ?? 0).toLocaleString()} cards, ${(c.sealed ?? 0).toLocaleString()} sealed, ${c.groups ?? 0} sets</dd></div>
        <div><dt>Prices dated</dt><dd>${fmtDate(c.price_date)}</dd></div>
        <div><dt>Price history</dt><dd>${c.history_days ? `${c.history_days} days stored, from ${fmtDate(c.history_from)}` : 'none'}</dd></div>
        <div><dt>Cardmarket</dt><dd>${c.cm_price_date ? `${(c.cm_matched ?? 0).toLocaleString()} products matched, prices dated ${fmtDate(c.cm_price_date)}` : 'none'}</dd></div>
        <div><dt>Euro rate</dt><dd>${c.fx ? `1 EUR = ${usdPerEur(c.fx)}, ECB rate of ${fmtDate(c.fx.date)}` : 'none'}</dd></div>
        <div><dt>Shekel rate</dt><dd>${shekelRateNote() || 'none'}</dd></div>
      </dl>
      <p class="muted small">Catalog and prices: TCGplayer, through TCGCSV. Every value is TCGplayer's market price for the variant${c.unlisted ? ", or Collectr's for the cards TCGplayer doesn't list" : ''}.
        EUR prices: Cardmarket's public price guide.</p>
    </section>`;

  bindPrivacyPanel(main);
  main.querySelector('[data-action="forget"]').addEventListener('click', async e => {
    e.currentTarget.disabled = true;
    await copy.forgetPassword();
    toast('Password forgotten on this device.', 'success');
    setTimeout(() => location.reload(), 800);
  });
  describeKeeping(main.querySelector('[data-keep]'));
}

/** Whether the browser may still clear the remembered password, and how to stop it. */
async function describeKeeping(el) {
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  const homeScreen = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const notes = [
    kept
      ? 'This browser has agreed to keep it, even when space runs low.'
      : 'This browser may still clear it if the device runs low on space.',
  ];
  if (appleMobile && !homeScreen) {
    // WebKit deletes a site's storage after 7 days of browser use without a visit; Home Screen apps are exempt.
    notes.push(
      'Safari also clears it after about a week without opening this site. To avoid that, open it from the Home Screen (Share, then Add to Home Screen).',
    );
  }
  el.textContent = notes.join(' ');
}
