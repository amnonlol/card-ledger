import { refreshStatus, rerender, state } from '../app.js';
import { html } from '../util.js';
import { bindFirstSync, emptyCatalogNotice, mountExplorer } from './components.js';

export async function renderExplore(main, { query, isCurrent }) {
  if (!state.status?.catalog?.cards) {
    main.innerHTML = emptyCatalogNotice();
    bindFirstSync(main, () => refreshStatus());
    // Re-check shortly; the status poller re-renders when the first sync finishes.
    const t = setInterval(async () => {
      await refreshStatus();
      if (state.status?.catalog?.cards) {
        clearInterval(t);
        rerender();
      }
    }, 3000);
    return () => clearInterval(t);
  }
  main.innerHTML = html`
    <header class="page-head">
      <h1>Explore</h1>
      <p class="muted">${state.status.catalog.cards.toLocaleString()} cards and ${state.status.catalog.sealed.toLocaleString()} sealed products from TCGplayer${state.status.catalog.unlisted
        ? html`, and <a href="#/sets/kind/unlisted">${state.status.catalog.unlisted} of your cards it doesn't list</a>`
        : ''}.</p>
    </header>
    <div id="explorer"></div>`;
  return mountExplorer(main.querySelector('#explorer'), { query, isCurrent });
}
