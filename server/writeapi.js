// The part of the JSON API that changes the collection, the WTS and WTB lists, the marks and the Luffy binder.
// The PC server (app.js) registers these as they are; the web copy (pages/) registers them too and
// records what each request changed in its changelist (changelist.js), for the PC to apply later.
// Nothing imported from here may use Node.js modules.
import { restoreLuffySlot, setLuffySlot } from './luffys.js';
import { addCopies, addItem, deleteItem, removeLatestCopy, undoAddCopies, undoRemoveCopy, updateItem } from './portfolio.js';
import { toId } from './readapi.js';
import { clearWts, setMark, setWtb, setWts } from './trade.js';

/** `route(method, pattern, handler)` as in app.js; handlers get `{ params, query, body }`. */
export function registerWriteRoutes(route, db) {
  route('POST', '/api/items', ({ body }) => addItem(db, body || {}));
  route('POST', '/api/items/add-copies', ({ body }) => addCopies(db, body || {}));
  route('POST', '/api/items/undo-add', ({ body }) => undoAddCopies(db, body || {}));
  route('POST', '/api/items/remove-one', ({ body }) => removeLatestCopy(db, body || {}));
  route('POST', '/api/items/undo-remove', ({ body }) => undoRemoveCopy(db, body || {}));
  route('PATCH', '/api/items/:id', ({ params, body }) => updateItem(db, toId(params.id), body || {}));
  route('DELETE', '/api/items/:id', ({ params }) => (deleteItem(db, toId(params.id)), { ok: true }));

  route('POST', '/api/trade/wts', ({ body }) => setWts(db, body || {}));
  route('DELETE', '/api/trade/wts', () => clearWts(db));
  route('POST', '/api/trade/marks', ({ body }) => setMark(db, body || {}));
  route('POST', '/api/trade/wtb', ({ body }) => setWtb(db, { product_id: body?.product_id, on: body?.on !== false }));

  route('POST', '/api/luffys', ({ body }) => setLuffySlot(db, body || {}));
  route('POST', '/api/luffys/undo', ({ body }) => restoreLuffySlot(db, body || {}));
}
