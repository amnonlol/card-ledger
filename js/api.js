import { qs } from './util.js';

// The web copy (pages/) answers requests in the page, from its own copy of the database.
let backend = null;

/** `b`: { readOnly, request(method, path, body), imageUrl(productId, size) -> string or Promise<string|null> }. */
export function useBackend(b) {
  backend = b;
}

async function request(method, path, body, { raw = false } = {}) {
  const out = await send(method, path, body, { raw });
  // Pages that show counts (the WTS and Changelist badges) listen for changes.
  if (method !== 'GET') window.dispatchEvent(new CustomEvent('ledger:changed', { detail: { method, path } }));
  return out;
}

async function send(method, path, body, { raw }) {
  if (backend) return backend.request(method, path, body);
  const init = { method, headers: {} };
  if (body !== undefined) {
    if (typeof body === 'string') {
      init.headers['Content-Type'] = 'text/csv';
      init.body = body;
    } else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  const res = await fetch(path, init);
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

export const api = {
  /** True in the web copy (phone): changes go to its changelist, and some pages hide what it cannot do. */
  get readOnly() {
    return !!backend?.readOnly;
  },
  /** The web copy's backend (published date, forgetting the password), else null. */
  get webCopy() {
    return backend;
  },

  status: () => request('GET', '/api/status'),
  sync: force => request('POST', '/api/sync', { force }),
  backfill: opts => request('POST', '/api/backfill', opts),
  settings: () => request('GET', '/api/settings'),
  saveSettings: body => request('PUT', '/api/settings', body),

  sets: portfolio => request('GET', `/api/sets${qs({ portfolio })}`),
  set: (id, portfolio) => request('GET', `/api/sets/${id}${qs({ portfolio })}`),
  cards: params => request('GET', `/api/cards${qs(params)}`),
  searchTerms: set => request('GET', `/api/search-terms${qs({ set })}`),
  filters: set => request('GET', `/api/filters${qs({ set })}`),
  card: id => request('GET', `/api/cards/${id}`),
  cardHistory: (id, range) => request('GET', `/api/cards/${id}/history${qs({ range })}`),
  contents: id => request('GET', `/api/cards/${id}/contents`),

  portfolios: () => request('GET', '/api/portfolios'),
  createPortfolio: name => request('POST', '/api/portfolios', { name }),
  renamePortfolio: (id, name) => request('PATCH', `/api/portfolios/${id}`, { name }),
  deletePortfolio: id => request('DELETE', `/api/portfolios/${id}`),
  portfolio: (id, params) => request('GET', `/api/portfolios/${id}${qs(params)}`),
  portfolioHistory: (id, range) => request('GET', `/api/portfolios/${id}/history${qs({ range })}`),
  importCsv: (id, text) => request('POST', `/api/portfolios/${id}/import`, text),
  exportUrl: id => `/api/portfolios/${id}/export.csv`,

  addItem: item => request('POST', '/api/items', item),
  addCopies: body => request('POST', '/api/items/add-copies', body),
  undoAdd: changes => request('POST', '/api/items/undo-add', { changes }),
  removeOne: (productId, subType = null) => request('POST', '/api/items/remove-one', { product_id: productId, ...(subType ? { sub_type: subType } : {}) }),
  undoRemove: removed => request('POST', '/api/items/undo-remove', { lot: removed.lot, wts_before: removed.wts_before }),
  updateItem: (id, patch) => request('PATCH', `/api/items/${id}`, patch),
  deleteItem: id => request('DELETE', `/api/items/${id}`),

  sell: () => request('GET', '/api/trade/sell'),
  wts: () => request('GET', '/api/trade/wts'),
  setWts: (productId, subType, quantity) => request('POST', '/api/trade/wts', { product_id: productId, sub_type: subType, quantity }),
  clearWts: () => request('DELETE', '/api/trade/wts'),
  wtb: () => request('GET', '/api/trade/wtb'),
  wtbState: () => request('GET', '/api/trade/wtb/state'),
  setWtb: (productId, on) => request('POST', '/api/trade/wtb', { product_id: productId, on }),
  buy: () => request('GET', '/api/trade/buy'),
  luffyTable: () => request('GET', '/api/trade/luffy'),

  // The Luffy binder. setLuffy's answer has `before`, the row undoLuffy puts back.
  luffys: () => request('GET', '/api/luffys'),
  luffySuggestions: key => request('GET', `/api/luffys/suggestions${qs({ key })}`),
  luffyPlaces: productId => request('GET', `/api/luffys/card/${productId}`),
  setLuffy: body => request('POST', '/api/luffys', body),
  undoLuffy: (key, row) => request('POST', '/api/luffys/undo', { key, row }),

  mark: (productId, mark, on) => request('POST', '/api/trade/marks', { product_id: productId, mark, on }),

  // Changes made in the web copy: there, the changelist to copy; on the PC, the changes received.
  changelist: () => request('GET', '/api/changelist'),
  applyChangelist: text => request('POST', '/api/changelist', { text }),
  resolveChange: (device, seq, keep) => request('POST', '/api/changelist/resolve', { device, seq, keep }),
  publishWebCopy: () => request('POST', '/api/changelist/publish'),
  discardChanges: () => request('DELETE', '/api/changelist'),
  /** Web copy: send the changelist to the PC now. PC: start taking changes in with this GitHub token. */
  sendChanges: () => request('POST', '/api/changelist/send'),
  connectPhone: token => request('POST', '/api/changelist/connect', { token }),
  /**
   * Same-origin card image, so it can be drawn on a canvas and saved. In the web copy this is a
   * Promise of a blob: URL (or null when the copy has no image for the card).
   */
  imageUrl: (productId, size = 400) => (backend ? backend.imageUrl(productId, size) : `/api/image/${productId}?size=${size}`),
};
