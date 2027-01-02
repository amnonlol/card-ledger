// Changes made in the web copy (on the phone), carried to the PC as a text file or as text: the changelist.
//
// The web copy runs the app's own write functions (writeapi.js) on its copy of the database and
// records what each action changed in the collection tables, row by row, as one "op". The ops go
// to the PC as text, opened or pasted on its Changelist page. The PC applies each op it has not seen
// before as a three-way merge: a value is changed only where the PC still has what the phone
// started from (or has the phone's value already). Where the PC changed it too, to something else,
// the op is a conflict: nothing of it is applied until the owner picks a side.
//
// Copies are merged as counts: the phone adding 1 copy to a lot adds 1 on the PC, whatever the
// PC's count is by then. Lots the phone created are named by the op that made them ("7.0"), and
// the PC remembers which lot each became (changelog_refs), so later ops can find them.
//
// Nothing here uses Node.js: the web copy runs this file in the browser too.

import { BadRequest, NotFound } from './catalog.js';
import { nowIso, transaction } from './dbutil.js';
import { describeLuffyChange, luffyRows, storeLuffyRow } from './luffys.js';
import { ITEM_FIELDS } from './portfolio.js';
import { round2 } from './valuation.js';

export const FORMAT = 'CL1';
const END = '.END';

// ---------- what an action changed ----------

/** The collection tables, as they are now. */
export function snapshot(db) {
  const items = new Map();
  for (const { id, ...row } of db.prepare(`SELECT id, ${ITEM_FIELDS.join(', ')} FROM items`).all()) items.set(id, row);
  return {
    items,
    wts: new Map(db.prepare('SELECT product_id, sub_type, quantity FROM wts_items').all().map(r => [`${r.product_id}|${r.sub_type}`, r.quantity])),
    marks: new Set(db.prepare('SELECT product_id, mark FROM card_marks').all().map(r => `${r.product_id}|${r.mark}`)),
    wtb: new Map(db.prepare('SELECT product_id, state FROM wtb_marks').all().map(r => [r.product_id, r.state])),
    luffys: luffyRows(db),
  };
}

const same = (a, b) => (a ?? null) === (b ?? null);
const sameRow = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sameLot = (a, b, skip = null) => ITEM_FIELDS.every(f => f === skip || same(a[f], b[f]));
const splitKey = key => {
  const at = key.indexOf('|');
  return [Number(key.slice(0, at)), key.slice(at + 1)];
};

/**
 * The changes from snapshot `before` to `after`, in the order they are applied: lots first (the
 * WTS list is capped by copies owned), then the WTS list, marks, the WTB list and the Luffy binder.
 * `lotRef(id)` names an existing lot: { id } or { ref }; `newRef(id)` names a lot this action made.
 * Change shapes:
 *   { t: 'item', id | ref, b: lot | null, a: lot | null }   (b null: made; a null: deleted)
 *   { t: 'wts', p, s, b: copies, a: copies }
 *   { t: 'mark', p, m: 'keep' | 'unwanted', b: 0 | 1, a: 0 | 1 }
 *   { t: 'wtb', p, b: 'on' | 'off' | null, a: 'on' | 'off' | null }
 *   { t: 'luffy', k: pocket, b: row | null, a: row | null }   (rows as luffyRows has them)
 */
export function diff(before, after, { lotRef = id => ({ id }), newRef = id => String(id) } = {}) {
  const changes = [];
  for (const [id, b] of before.items) {
    const a = after.items.get(id);
    if (!a) changes.push({ t: 'item', ...lotRef(id), b, a: null });
    else if (!sameLot(a, b)) changes.push({ t: 'item', ...lotRef(id), b, a });
  }
  for (const [id, a] of after.items) if (!before.items.has(id)) changes.push({ t: 'item', ref: newRef(id), b: null, a });
  for (const key of new Set([...before.wts.keys(), ...after.wts.keys()])) {
    const b = before.wts.get(key) ?? 0;
    const a = after.wts.get(key) ?? 0;
    if (a !== b) {
      const [p, s] = splitKey(key);
      changes.push({ t: 'wts', p, s, b, a });
    }
  }
  for (const key of new Set([...before.marks, ...after.marks])) {
    const b = before.marks.has(key) ? 1 : 0;
    const a = after.marks.has(key) ? 1 : 0;
    if (a !== b) {
      const [p, m] = splitKey(key);
      changes.push({ t: 'mark', p, m, b, a });
    }
  }
  for (const p of new Set([...before.wtb.keys(), ...after.wtb.keys()])) {
    const b = before.wtb.get(p) ?? null;
    const a = after.wtb.get(p) ?? null;
    if (a !== b) changes.push({ t: 'wtb', p, b, a });
  }
  for (const k of new Set([...before.luffys.keys(), ...after.luffys.keys()])) {
    const b = before.luffys.get(k) ?? null;
    const a = after.luffys.get(k) ?? null;
    if (!sameRow(a, b)) changes.push({ t: 'luffy', k, b, a });
  }
  return changes;
}

// ---------- words ----------

function cardName(db, productId) {
  const p = db.prepare('SELECT name, number FROM products WHERE product_id = ?').get(productId);
  if (!p) return `product ${productId}`;
  return p.number && !p.name.includes(p.number) ? `${p.name} (${p.number})` : p.name;
}
const variant = s => (s && s !== 'Normal' ? ` ${s}` : '');
const copies = n => `${n} cop${n === 1 ? 'y' : 'ies'}`;
const WTB_WORD = { on: 'on the WTB list', off: 'turned off', null: 'automatic' };
const wtbWord = s => WTB_WORD[s ?? 'null'];
const MARK_WORD = { keep: 'Keep', unwanted: 'Not wanted' };
const FIELD_WORD = {
  portfolio_id: 'portfolio',
  product_id: 'card',
  sub_type: 'variant',
  condition: 'condition',
  grader: 'grader',
  grade: 'grade',
  quantity: 'copies',
  purchase_price: 'price paid',
  purchase_date: 'date bought',
  price_override: 'your value',
  note: 'note',
};
const fieldValue = (f, v) => (v == null || v === '' ? 'none' : ['purchase_price', 'price_override'].includes(f) ? `$${round2(v)}` : String(v));

/** One line per change, for people. */
export function describeChange(db, c) {
  if (c.t === 'luffy') return describeLuffyChange(c.k, c.b, c.a, id => cardName(db, id));
  if (c.t === 'wtb') {
    const name = cardName(db, c.p);
    if (c.a === 'on') return `WTB on: ${name}`;
    if (c.a === 'off') return `WTB off (was on by itself): ${name}`;
    return c.b === 'on' ? `WTB off: ${name}` : `WTB back on: ${name}`;
  }
  if (c.t === 'mark') return `${MARK_WORD[c.m] ?? c.m} ${c.a ? 'on' : 'off'}: ${cardName(db, c.p)}`;
  if (c.t === 'wts') return `WTS ${cardName(db, c.p)}${variant(c.s)}: ${c.b} → ${c.a}`;
  const lot = c.a ?? c.b;
  const name = `${cardName(db, lot.product_id)}${variant(lot.sub_type)}`;
  if (!c.b) return `+${c.a.quantity} ${name}${c.a.note ? ` (${c.a.note})` : ''}`;
  if (!c.a) return `−${c.b.quantity} ${name} (lot deleted)`;
  const parts = [];
  const delta = c.a.quantity - c.b.quantity;
  for (const f of ITEM_FIELDS) {
    if (f !== 'quantity' && !same(c.a[f], c.b[f])) parts.push(`${FIELD_WORD[f]} ${fieldValue(f, c.b[f])} → ${fieldValue(f, c.a[f])}`);
  }
  if (!parts.length) return `${delta > 0 ? '+' : '−'}${Math.abs(delta)} ${name}`;
  if (delta) parts.unshift(`copies ${c.b.quantity} → ${c.a.quantity}`);
  return `Edited ${name}: ${parts.join(', ')}`;
}

/** A short label for an op. Big adds (a box's contents) are summed up. */
export function describeOp(db, changes) {
  const adds = changes.filter(c => c.t === 'item' && !c.b);
  if (adds.length > 3) {
    const n = adds.reduce((s, c) => s + c.a.quantity, 0);
    const rest = changes.length - adds.length;
    return `+${n} cards in ${adds.length} lots${adds[0].a.note ? ` (${adds[0].a.note})` : ''}${rest ? ` and ${rest} more change${rest === 1 ? '' : 's'}` : ''}`;
  }
  const lines = changes.filter(c => !(c.t === 'wts' && changes.some(x => x.t === 'item'))).map(c => describeChange(db, c));
  if (!lines.length) return describeChange(db, changes[0]);
  return lines.length > 2 ? `${lines[0]}; ${lines[1]} and ${lines.length - 2} more` : lines.join('; ');
}

// ---------- applying an op ----------

const LOT_INSERT = `INSERT INTO items (${ITEM_FIELDS.join(', ')}, created_at, updated_at)
  VALUES (${ITEM_FIELDS.map(f => `:${f}`).join(', ')}, :now, :now)`;

function cleanLot(db, lot, { defaultPortfolio }) {
  if (!lot || typeof lot !== 'object') throw new BadRequest('A lot in the changelist is malformed');
  const out = {};
  for (const f of ITEM_FIELDS) out[f] = lot[f] ?? null;
  out.quantity = Number(out.quantity);
  if (!Number.isInteger(out.quantity) || out.quantity < 1) throw new BadRequest('A lot in the changelist has no copies');
  out.note = String(out.note ?? '');
  out.condition = String(out.condition ?? 'NM');
  if (!db.prepare('SELECT 1 FROM products WHERE product_id = ?').get(out.product_id)) {
    throw new BadRequest(`The changelist names product ${out.product_id}, which this catalog does not have: update prices first`);
  }
  if (!db.prepare('SELECT 1 FROM portfolios WHERE id = ?').get(out.portfolio_id)) out.portfolio_id = defaultPortfolio;
  return out;
}

/**
 * Apply one op ({ s: seq, c: changes }) to `db`, inside the caller's transaction.
 * `lots`: { find(ref) -> lot id or null, remember(ref, id) } for lots a device made.
 * Returns { conflicts: [text] }. With conflicts and no `force`, nothing is written. With `force`
 * the conflicts are still reported, but the op's values win.
 */
export function applyOp(db, op, { lots, force = false }) {
  if (!op || !Array.isArray(op.c)) throw new BadRequest('An op in the changelist is malformed');
  const conflicts = [];
  const steps = [];
  const conflict = text => conflicts.push(text);
  const now = nowIso();
  const defaultPortfolio = db.prepare('SELECT id FROM portfolios ORDER BY id LIMIT 1').get()?.id ?? null;
  const getLot = id => (id == null ? null : db.prepare(`SELECT id, ${ITEM_FIELDS.join(', ')} FROM items WHERE id = ?`).get(id) ?? null);
  const insertLot = (lot, ref) => {
    const id = Number(db.prepare(LOT_INSERT).run({ ...lot, now }).lastInsertRowid);
    if (ref != null) lots.remember(ref, id);
    return id;
  };
  const setLot = (id, lot) =>
    db.prepare(`UPDATE items SET ${ITEM_FIELDS.map(f => `${f} = :${f}`).join(', ')}, updated_at = :now WHERE id = :id`).run({ ...lot, now, id });
  const deleteLot = id => db.prepare('DELETE FROM items WHERE id = ?').run(id);

  op.c.forEach((c, k) => {
    if (c.t === 'item') {
      const name = () => `${cardName(db, (c.a ?? c.b).product_id)}${variant((c.a ?? c.b).sub_type)}`;
      if (!c.b) {
        // A lot the phone made.
        if (c.ref != null && getLot(lots.find(c.ref))) return; // made already
        const lot = cleanLot(db, c.a, { defaultPortfolio });
        steps.push(() => insertLot(lot, c.ref));
        return;
      }
      const cur = getLot(c.ref != null ? lots.find(c.ref) : c.id);
      if (!cur) {
        if (!c.a) return; // deleted on both sides
        conflict(`${name()}: the phone changed a lot (${copies(c.b.quantity)}) that is no longer on the PC.`);
        const lot = cleanLot(db, c.a, { defaultPortfolio });
        steps.push(() => insertLot(lot, c.ref ?? `${op.s}.f${k}`));
        return;
      }
      if (!c.a) {
        // Deleted on the phone: take its copies off; what the PC added since stays.
        if (!sameLot(cur, c.b, 'quantity')) {
          conflict(`${name()}: the phone deleted a lot that the PC changed since.`);
          steps.push(() => deleteLot(cur.id));
          return;
        }
        const left = cur.quantity - c.b.quantity;
        steps.push(() => (left > 0 ? setLot(cur.id, { ...cur, quantity: left }) : deleteLot(cur.id)));
        return;
      }
      const next = { ...cur };
      for (const f of ITEM_FIELDS) {
        if (f === 'quantity' || same(c.a[f], c.b[f]) || same(cur[f], c.a[f])) continue;
        if (!same(cur[f], c.b[f])) {
          conflict(`${name()}: the phone changed ${FIELD_WORD[f]} from ${fieldValue(f, c.b[f])} to ${fieldValue(f, c.a[f])}, but the PC has ${fieldValue(f, cur[f])}.`);
        }
        next[f] = c.a[f];
      }
      next.quantity = cur.quantity + (c.a.quantity - c.b.quantity);
      if (next.quantity < 1) {
        if (next.quantity < 0) conflict(`${name()}: the phone took off ${copies(c.b.quantity - c.a.quantity)}, but the PC has only ${cur.quantity}.`);
        steps.push(() => deleteLot(cur.id));
        return;
      }
      steps.push(() => setLot(cur.id, cleanLot(db, next, { defaultPortfolio })));
      return;
    }

    if (c.t === 'luffy') {
      const key = String(c.k);
      const cur = luffyRows(db).get(key) ?? null;
      if (sameRow(cur, c.a)) return;
      if (!sameRow(cur, c.b)) conflict(`${describeChange(db, c)}: the phone changed this pocket, and so did the PC.`);
      steps.push(() => storeLuffyRow(db, key, c.a ?? null));
      return;
    }

    const product = Number(c.p);
    if (!db.prepare('SELECT 1 FROM products WHERE product_id = ?').get(product)) {
      throw new BadRequest(`The changelist names product ${c.p}, which this catalog does not have: update prices first`);
    }
    if (c.t === 'wts') {
      const cur = db.prepare('SELECT quantity FROM wts_items WHERE product_id = ? AND sub_type = ?').get(product, String(c.s))?.quantity ?? 0;
      if (cur === c.a) return;
      if (cur !== c.b) conflict(`WTS ${cardName(db, product)}${variant(c.s)}: the phone changed it from ${c.b} to ${c.a}, but the PC has ${cur}.`);
      steps.push(() => {
        const owned = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM items WHERE product_id = ? AND sub_type = ?').get(product, String(c.s)).n;
        const quantity = Math.min(Number(c.a) || 0, owned);
        if (quantity <= 0) db.prepare('DELETE FROM wts_items WHERE product_id = ? AND sub_type = ?').run(product, String(c.s));
        else {
          db.prepare(`
            INSERT INTO wts_items (product_id, sub_type, quantity, added_at) VALUES (?, ?, ?, ?)
            ON CONFLICT (product_id, sub_type) DO UPDATE SET quantity = excluded.quantity`).run(product, String(c.s), quantity, now);
        }
      });
    } else if (c.t === 'mark') {
      if (!['keep', 'unwanted'].includes(c.m)) throw new BadRequest('A mark in the changelist is malformed');
      const cur = db.prepare('SELECT 1 FROM card_marks WHERE product_id = ? AND mark = ?').get(product, c.m) ? 1 : 0;
      if (cur === c.a) return;
      if (cur !== c.b) conflict(`${MARK_WORD[c.m]} on ${cardName(db, product)}: the phone changed it, and so did the PC.`);
      steps.push(() =>
        c.a
          ? db.prepare('INSERT INTO card_marks (product_id, mark, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(product, c.m, now)
          : db.prepare('DELETE FROM card_marks WHERE product_id = ? AND mark = ?').run(product, c.m),
      );
    } else if (c.t === 'wtb') {
      if (![null, 'on', 'off'].includes(c.a ?? null)) throw new BadRequest('A WTB change in the changelist is malformed');
      const cur = db.prepare('SELECT state FROM wtb_marks WHERE product_id = ?').get(product)?.state ?? null;
      if (cur === (c.a ?? null)) return;
      if (cur !== (c.b ?? null)) conflict(`WTB of ${cardName(db, product)}: the phone changed it from ${wtbWord(c.b)} to ${wtbWord(c.a)}, but the PC has ${wtbWord(cur)}.`);
      steps.push(() =>
        c.a == null
          ? db.prepare('DELETE FROM wtb_marks WHERE product_id = ?').run(product)
          : db.prepare(`
              INSERT INTO wtb_marks (product_id, state, source, created_at) VALUES (?, ?, 'manual', ?)
              ON CONFLICT (product_id) DO UPDATE SET state = excluded.state, created_at = excluded.created_at`).run(product, c.a, now),
      );
    } else {
      throw new BadRequest(`Unknown change "${c.t}" in the changelist`);
    }
  });

  if (conflicts.length && !force) return { conflicts };
  for (const step of steps) step();
  return { conflicts };
}

// ---------- the text ----------

const toBase64Url = bytes => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64Url = text => {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, ch => ch.charCodeAt(0));
};
async function through(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
async function checksum(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest.slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** The machine part of a changelist: CL1.<checksum>.<gzipped JSON, base64url>.END */
export async function encodeChangelist(payload) {
  const gz = await through(new TextEncoder().encode(JSON.stringify(payload)), new CompressionStream('gzip'));
  return `${FORMAT}.${await checksum(gz)}.${toBase64Url(gz)}${END}`;
}

/**
 * Read a pasted changelist: whatever else was pasted with it is ignored, and so are line breaks
 * a messaging app put inside the code. Returns { v, device, base, made, ops }.
 */
export async function decodeChangelist(text) {
  const at = String(text ?? '').indexOf(`${FORMAT}.`);
  if (at < 0) throw new BadRequest("No changelist in that. Use the file Share makes on the phone's Changelist page, or everything Copy puts on the clipboard.");
  const compact = text.slice(at).replace(/\s+/g, '');
  const m = /^CL1\.([0-9a-f]{8})\.([A-Za-z0-9_-]+)\.END/.exec(compact);
  if (!m) throw new BadRequest('The changelist is cut off: share or copy it again on the phone, and use all of it.');
  let payload;
  try {
    const gz = fromBase64Url(m[2]);
    if ((await checksum(gz)) !== m[1]) throw new Error('checksum');
    payload = JSON.parse(new TextDecoder().decode(await through(gz, new DecompressionStream('gzip'))));
  } catch {
    throw new BadRequest('The changelist was changed on the way (it does not match its checksum): share or copy it again on the phone.');
  }
  if (payload?.v !== 1 || typeof payload.device !== 'string' || !payload.device || !Array.isArray(payload.ops)) {
    throw new BadRequest('That changelist is from another version of Card Ledger.');
  }
  for (const op of payload.ops) {
    if (!Number.isInteger(op?.s) || op.s < 1 || !Array.isArray(op.c)) throw new BadRequest('An op in the changelist is malformed');
  }
  return payload;
}

/** The whole text the phone shows and copies: a readable list, then the code. */
export function changelistText({ device, base, ops, code, deviceName = 'phone' }) {
  const lines = [
    `Card Ledger changelist from ${deviceName} ${device}: ${ops.length} change${ops.length === 1 ? '' : 's'}${base ? ` since the copy published ${base.slice(0, 16).replace('T', ' ')} UTC` : ''}.`,
    ...ops.map((op, i) => `${i + 1}. ${op.l ?? ''}`),
    'On the PC, open this file in Changelist in Card Ledger, or paste all of this text there.',
    code,
  ];
  return lines.join('\n');
}

// ---------- the PC: receiving a changelist ----------

function lotsOf(db, device) {
  return {
    find: ref => db.prepare('SELECT item_id FROM changelog_refs WHERE device = ? AND ref = ?').get(device, String(ref))?.item_id ?? null,
    remember: (ref, id) =>
      db.prepare('INSERT INTO changelog_refs (device, ref, item_id) VALUES (?, ?, ?) ON CONFLICT (device, ref) DO UPDATE SET item_id = excluded.item_id').run(device, String(ref), id),
  };
}

/**
 * Apply a pasted changelist. Ops already received are left alone, so the same text (or a longer
 * one from the same phone) can be pasted again. Returns { device, base, made, ops: [{ seq, label,
 * status: 'applied' | 'conflict' | 'already' | 'mismatch', conflicts, was }], applied, already,
 * conflicts, mismatched }. 'mismatch': the PC has a different change under the same number from
 * that phone (its saved list was lost and it counted again); it is reported, never applied.
 */
export async function applyChangelist(db, text) {
  const cl = await decodeChangelist(text);
  const known = new Map(db.prepare('SELECT seq, status, made_at FROM changelog_ops WHERE device = ?').all(cl.device).map(r => [r.seq, r]));
  const lots = lotsOf(db, cl.device);
  const record = db.prepare(`
    INSERT INTO changelog_ops (device, seq, status, label, made_at, op, conflicts, received_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const results = [];
  for (const op of [...cl.ops].sort((a, b) => a.s - b.s)) {
    const label = String(op.l ?? '').slice(0, 300) || describeOp(db, op.c);
    const seen = known.get(op.s);
    if (seen && seen.made_at && op.at && seen.made_at !== op.at) {
      results.push({
        seq: op.s,
        label,
        status: 'mismatch',
        conflicts: [`The PC already has a different change from ${cl.device} under the same number, so this one was not applied: make it on the PC by hand.`],
      });
      continue;
    }
    if (seen) {
      results.push({ seq: op.s, label, status: 'already', was: seen.status, conflicts: [] });
      continue;
    }
    const out = transaction(db, () => {
      const { conflicts } = applyOp(db, op, { lots });
      const status = conflicts.length ? 'conflict' : 'applied';
      record.run(cl.device, op.s, status, label, op.at ?? null, JSON.stringify(op), conflicts.length ? JSON.stringify(conflicts) : null, nowIso());
      return { status, conflicts };
    });
    results.push({ seq: op.s, label, ...out });
  }
  return {
    device: cl.device,
    base: cl.base ?? null,
    made: cl.made ?? null,
    ops: results,
    applied: results.filter(r => r.status === 'applied').length,
    already: results.filter(r => r.status === 'already').length,
    conflicts: results.filter(r => r.status === 'conflict').length,
    mismatched: results.filter(r => r.status === 'mismatch').length,
  };
}

/** Settle a conflict: 'phone' applies the op with the phone's values winning, 'pc' keeps the PC's. */
export function resolveChange(db, { device, seq, keep } = {}) {
  const row = db.prepare('SELECT * FROM changelog_ops WHERE device = ? AND seq = ?').get(String(device), Number(seq));
  if (!row) throw new NotFound('No such change');
  if (row.status !== 'conflict') throw new BadRequest('That change is not waiting for a decision');
  if (!['phone', 'pc'].includes(keep)) throw new BadRequest("keep must be 'phone' or 'pc'");
  return transaction(db, () => {
    let conflicts = [];
    if (keep === 'phone') ({ conflicts } = applyOp(db, JSON.parse(row.op), { lots: lotsOf(db, row.device), force: true }));
    const status = keep === 'phone' ? 'forced' : 'skipped';
    db.prepare('UPDATE changelog_ops SET status = ?, resolved_at = ? WHERE device = ? AND seq = ?').run(status, nowIso(), row.device, row.seq);
    return { device: row.device, seq: row.seq, status, conflicts };
  });
}

/** Names the state of the changes received: different once another was received or settled. */
export function receivedMark(db) {
  const r = db.prepare('SELECT COUNT(*) AS n, COUNT(resolved_at) AS settled, MAX(received_at) AS last FROM changelog_ops').get();
  return r.n ? `${r.n}.${r.settled}.${r.last}` : '';
}

/** How many changes from phones were received so far, and how many wait for a decision. */
export function phoneCounts(db) {
  const r = db.prepare("SELECT COUNT(*) AS received, COUNT(*) FILTER (WHERE status = 'conflict') AS waiting FROM changelog_ops").get();
  return { received: r.received, waiting: r.waiting };
}

/** Changes received, newest first, and how many wait for a decision. */
export function changelistHistory(db, { limit = 200 } = {}) {
  const ops = db
    .prepare(`
      SELECT device, seq, status, label, made_at, conflicts, received_at, resolved_at FROM changelog_ops
      ORDER BY received_at DESC, seq DESC LIMIT ?`)
    .all(limit)
    .map(r => ({ ...r, conflicts: r.conflicts ? JSON.parse(r.conflicts) : [] }));
  return { mode: 'pc', ...phoneCounts(db), ops };
}
