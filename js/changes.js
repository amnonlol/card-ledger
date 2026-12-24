// The web copy's changelist: every change made on this device, kept in its browser storage
// (localStorage) until the PC has it. On each start the changes the PC has not applied yet are
// replayed on top of the published copy, so the phone keeps showing them; the ones the PC applied
// (or settled) come back in the next publish and leave the list. See src/changelist.js. sender.js
// brings them to the PC; what it has sent is remembered here too.
import { applyOp, changelistText, describeOp, diff, encodeChangelist, snapshot } from '../server/changelist.js';

const STORE = 'card-ledger-changelist';
const SETTLED = new Set(['applied', 'forced', 'skipped']);

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORE) || 'null') ?? {};
  } catch {
    return {};
  }
}

const newDevice = () => {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  return `phone-${Array.from(crypto.getRandomValues(new Uint8Array(6)), b => alphabet[b % alphabet.length]).join('')}`;
};

/** Open this device's log on `db` (the published copy, collection loaded): replays what the PC lacks. */
export function openChangeLog(db, { publishedAt }) {
  const saved = load();
  const device = saved.device || newDevice();
  // What the PC did with this device's changes, by number (and time made, to tell a reused number).
  const received = new Map(db.prepare('SELECT * FROM changelog_ops WHERE device = ?').all(device).map(r => [r.seq, r]));
  const pcStatus = op => {
    const r = received.get(op.s);
    return r && (!r.made_at || !op.at || r.made_at === op.at) ? r.status : null;
  };
  // Lots this device made, by their names: those the PC has made too are in the publish.
  const refs = new Map(db.prepare('SELECT ref, item_id FROM changelog_refs WHERE device = ?').all(device).map(r => [r.ref, r.item_id]));
  const refOf = new Map([...refs].map(([ref, id]) => [id, ref]));
  const lots = {
    find: ref => refs.get(String(ref)) ?? null,
    remember: (ref, id) => {
      refs.set(String(ref), id);
      refOf.set(id, String(ref));
    },
  };
  let ops = (saved.ops ?? []).filter(op => !SETTLED.has(pcStatus(op)));
  const settled = (saved.ops ?? []).length - ops.length;
  // The last upload: { where, to: the last change it had, at, sha: the file's version }.
  let sent = saved.sent ?? null;
  // The last change any upload had, finished or not. Discarding one of those means the file must be
  // replaced (`withdraw`), or the PC would still take it in.
  let offered = saved.offered ?? 0;
  let withdraw = !!saved.withdraw;
  let discards = 0;
  let nextSeq = Math.max(saved.nextSeq ?? 1, ...[...received.keys()].map(s => s + 1), ...ops.map(op => op.s + 1));

  // The phone's own changes win on the phone; the PC sorts out any conflict when they arrive there.
  const replayFailed = [];
  for (const op of ops) {
    db.exec('BEGIN');
    try {
      applyOp(db, op, { lots, force: true });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      replayFailed.push({ seq: op.s, error: err.message });
    }
  }

  const save = () => localStorage.setItem(STORE, JSON.stringify({ device, nextSeq, ops, sent, offered, withdraw }));
  save();

  return {
    device,
    replayFailed,
    /** How many changes left the list just now, because this publish says the PC has dealt with them. */
    settled,
    /** How many changes wait for the PC. */
    waiting: () => ops.length,

    /** Run a write request and record what it changed as the next op. */
    async capture(run) {
      const before = snapshot(db);
      const out = await run();
      const after = snapshot(db);
      // Numbered by the clock (and always rising), so a phone whose saved list was lost or cut short
      // never reuses a number the PC already has.
      const seq = Math.max(nextSeq, Date.now());
      let made = 0;
      const changes = diff(before, after, {
        lotRef: id => (refOf.has(id) ? { ref: refOf.get(id) } : { id }),
        newRef: id => {
          const ref = `${seq}.${made++}`;
          lots.remember(ref, id);
          return ref;
        },
      });
      if (changes.length) {
        ops.push({ s: seq, at: new Date().toISOString(), l: describeOp(db, changes), c: changes });
        nextSeq = seq + 1;
        save();
      }
      return out;
    },

    /** The last upload to `where`, or null. */
    sent: where => (sent?.where === where ? sent : null),
    /** Whether the file at `where` lacks something the PC should know. */
    unsent(where) {
      return withdraw || ops.some(op => sent?.where !== where || op.s > sent.to);
    },
    /** What to upload now: every change the PC is not known to have (none, after a discard). */
    async outgoing() {
      const upTo = Math.max(0, ...ops.map(op => op.s));
      offered = Math.max(offered, upTo);
      save();
      const state = { upTo, discards };
      return { ...state, text: await encodeChangelist({ v: 1, device, base: publishedAt, made: new Date().toISOString(), ops }) };
    },
    /** An upload of `outgoing()` arrived. A discard made meanwhile still has to be sent. */
    markSent({ where, sha, upTo, discards: before }) {
      sent = { where, to: Math.max(upTo, sent?.where === where ? sent.to : 0), at: new Date().toISOString(), sha };
      if (before === discards) withdraw = false;
      save();
    },

    /** The Changelist page: the changes not on the PC yet, and the text to copy. */
    async summary() {
      const code = ops.length ? await encodeChangelist({ v: 1, device, base: publishedAt, made: new Date().toISOString(), ops }) : '';
      return {
        mode: 'phone',
        device,
        published_at: publishedAt,
        ops: ops.map(op => ({ seq: op.s, at: op.at, label: op.l, pc_status: pcStatus(op) })),
        text: ops.length ? changelistText({ device, base: publishedAt, ops, code }) : '',
        replay_failed: replayFailed,
      };
    },

    /** Forget every change on this device (the page reloads after, to show the published copy). */
    discard() {
      if (ops.some(op => op.s <= offered)) withdraw = true;
      discards++;
      ops = [];
      save();
      return { ok: true };
    },
  };
}
