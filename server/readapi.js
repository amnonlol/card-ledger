// The read-only part of the JSON API: catalog, collection and trade lists. The PC server
// (app.js) and the web copy (pages/) both register these, so both answer the same way.
// Nothing imported from here may use Node.js modules: the web copy runs them in the browser.
import { filterOptions, getCard, getSet, listSets, otherVersions, priceHistory, searchCards, searchTerms, BadRequest } from './catalog.js';
import { productContents } from './contents.js';
import { luffyBinder, luffyPlaces, luffySuggestions } from './luffys.js';
import { listPortfolios, portfolioDetail, portfolioHistory, valuedItems } from './portfolio.js';
import { buySuggestions, luffyTable, sellSuggestions, wtbList, wtbState, wtsList } from './trade.js';

/** `route(method, pattern, handler)` as in app.js; handlers get `{ params, query }`. */
export function registerReadRoutes(route, db) {
  // A TCGplayer group id, or the key of a virtual set or product line ("promos", "treasure-cup-2025").
  const setId = v => (/^\d+$/.test(v) ? toId(v) : v);
  route('GET', '/api/sets', ({ query }) => listSets(db, { portfolioId: intOrNull(query.portfolio) }));
  route('GET', '/api/sets/:id', ({ params, query }) => getSet(db, setId(params.id), { portfolioId: intOrNull(query.portfolio) }));
  route('GET', '/api/cards', ({ query }) => searchCards(db, query));
  route('GET', '/api/filters', ({ query }) => filterOptions(db, { set: query.set || null }));
  route('GET', '/api/search-terms', ({ query }) => searchTerms(db, { set: query.set || null }));
  route('GET', '/api/cards/:id', ({ params }) => {
    const card = getCard(db, toId(params.id));
    return { ...card, owned_items: valuedItems(db, { productId: card.product_id }), other_versions: otherVersions(db, card) };
  });
  route('GET', '/api/cards/:id/history', ({ params, query }) => priceHistory(db, toId(params.id), { range: query.range || '90d' }));
  route('GET', '/api/cards/:id/contents', ({ params }) => productContents(db, toId(params.id)));

  route('GET', '/api/portfolios', () => listPortfolios(db));
  route('GET', '/api/portfolios/:id', ({ params, query }) =>
    portfolioDetail(db, toId(params.id), { q: query.q || '', sort: query.sort || 'value' }),
  );
  route('GET', '/api/portfolios/:id/history', ({ params, query }) =>
    portfolioHistory(db, toId(params.id), { range: query.range || '90d' }),
  );

  route('GET', '/api/trade/sell', () => sellSuggestions(db));
  route('GET', '/api/trade/wts', () => wtsList(db));
  route('GET', '/api/trade/wtb', () => wtbList(db));
  route('GET', '/api/trade/wtb/state', () => wtbState(db));
  route('GET', '/api/trade/buy', () => buySuggestions(db));
  route('GET', '/api/trade/luffy', () => luffyTable(db));

  route('GET', '/api/luffys', () => luffyBinder(db));
  route('GET', '/api/luffys/suggestions', ({ query }) => luffySuggestions(db, String(query.key ?? '')));
  route('GET', '/api/luffys/card/:id', ({ params }) => luffyPlaces(db, toId(params.id)));
}

/** A route table: `add(method, pattern, handler)`, `find(method, pathname)` -> { handler, params } or null. */
export function createRouter() {
  const routes = [];
  return {
    add(method, pattern, handler) {
      const keys = [];
      const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)'))}$`);
      routes.push({ method, re, keys, handler });
    },
    find(method, pathname) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = r.re.exec(pathname);
        if (m) return { handler: r.handler, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
      }
      return null;
    },
  };
}

export function toId(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequest(`Invalid id: ${v}`);
  return n;
}

export function intOrNull(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}
