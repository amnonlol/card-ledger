// The web copy's "server": the PC app's read-only routes (src/readapi.js) and the routes that
// change the collection and the lists (src/writeapi.js), run in the page on its own copy of the
// database. Every change is recorded in this device's changelist (changes.js), to be brought to
// the PC app (sender.js does so by itself once the PC is connected). What only the PC can do (prices, portfolios, CSV) is refused.
import { BadRequest, catalogStatus, NotFound } from '../server/catalog.js';
import { latestFxRate, latestShekelRate } from '../server/fx.js';
import { createRouter, registerReadRoutes } from '../server/readapi.js';
import { lastSuccessfulSync } from '../server/sync.js';
import { CONDITIONS, GRADERS } from '../server/valuation.js';
import { registerWriteRoutes } from '../server/writeapi.js';

export const PC_ONLY = 'Not in the web copy: do this in Card Ledger on your PC.';

/**
 * db: node:sqlite-like handle (sqlite-adapter.js). publishedAt: ISO time of the publish.
 * imageUrl(productId): Promise of a same-origin URL for the WTS/WTB pictures, or null.
 * forgetPassword(): drops the key this device remembers. changes: this device's log (changes.js).
 * sender: sends it to the PC (sender.js), or null where the copy came without the means to.
 */
export function createStaticBackend({ db, publishedAt, imageUrl, forgetPassword, changes, sender = null }) {
  const reads = createRouter();
  registerReadRoutes(reads.add, db);
  reads.add('GET', '/api/status', () => ({
    catalog: { ...catalogStatus(db), fx: latestFxRate(db), shekel: latestShekelRate(db) },
    lastSync: lastSuccessfulSync(db) ?? null,
    jobs: { running: null, last: null },
    settings: { autoSync: false },
  }));
  reads.add('GET', '/api/settings', () => ({ conditions: CONDITIONS, graders: GRADERS, autoSync: false }));
  reads.add('GET', '/api/changelist', async () => ({ ...(await changes.summary()), sync: sender?.status() ?? null }));
  reads.add('DELETE', '/api/changelist', async () => {
    const out = changes.discard();
    // Take them back from the inbox before the page reloads; without a network, the next start does it.
    await Promise.race([sender?.send(), new Promise(resolve => setTimeout(resolve, 5000))]);
    return out;
  });
  reads.add('POST', '/api/changelist/send', async () => {
    await sender?.send();
    return sender?.status() ?? null;
  });

  const writes = createRouter();
  registerWriteRoutes(writes.add, db);

  // One request at a time: a change is recorded as the difference it made, so two must not overlap.
  let queue = Promise.resolve();

  return {
    readOnly: true,
    publishedAt,
    forgetPassword,
    imageUrl,
    device: changes.device,
    /** Run fn once the requests made so far are done (and their changes saved). */
    whenIdle: fn => queue.then(fn),
    request(method, path, body) {
      const run = queue.then(() => handle(method, path, body));
      queue = run.catch(() => {});
      return run;
    },
  };

  async function handle(method, path, body) {
    const url = new URL(path, 'https://web-copy.invalid');
    const query = Object.fromEntries(url.searchParams);
    const read = reads.find(method, url.pathname);
    const write = !read && writes.find(method, url.pathname);
    if (!read && !write) throw new Error(method === 'GET' ? 'Not available in the web copy.' : PC_ONLY);
    // Let the page paint "Loading…" before a long query blocks it.
    await new Promise(resolve => setTimeout(resolve, 0));
    try {
      const out = read
        ? await read.handler({ params: read.params, query })
        : await changes.capture(() => write.handler({ params: write.params, query, body }));
      if (write) sender?.poke();
      // Through JSON, as from the server: callers get their own plain objects.
      return JSON.parse(JSON.stringify(out ?? { ok: true }));
    } catch (err) {
      if (err instanceof NotFound || err instanceof BadRequest) throw new Error(err.message);
      console.error(err);
      throw new Error('Internal error');
    }
  }
}
