// Start of the web copy (GitHub Pages): load the published catalog into SQLite in the page, ask
// for the password once per device, decrypt the collection into it, then start the normal app
// with the page itself as its server (static-backend.js). Changes made here go to this device's
// changelist (changes.js) and from there to the PC app (sender.js); it then publishes a copy that has
// them, and this page reloads into that (updates.js).
import { useBackend } from './api.js';
import { openChangeLog } from './changes.js';
import { decrypt, deriveKey, encrypt, fromBase64, toBase64 } from './crypto.js';
import { createSender } from './sender.js';
import { createRepoFiles } from '../server/repofiles.js';
import { wrapSqlJs } from './sqlite-adapter.js';
import { SQLJS } from './sqljs.js';
import { createStaticBackend } from './static-backend.js';
import { watchForNewCopy } from './updates.js';
import { toast } from './util.js';

const CACHE = 'card-ledger-data';
const main = document.getElementById('main');
document.documentElement.dataset.readonly = '';

function say(text, { retry = false } = {}) {
  main.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'muted loading-line';
  p.textContent = text;
  main.appendChild(p);
  if (retry) {
    const b = document.createElement('button');
    b.className = 'btn secondary';
    b.type = 'button';
    b.textContent = 'Try again';
    b.addEventListener('click', () => location.reload());
    main.appendChild(b);
  }
}

const mb = n => `${(n / 1048576).toFixed(1)} MB`;

/** Bytes of `url`, from Cache Storage when this device already has them (file names carry a hash). */
async function cachedBytes(url, onProgress = () => {}) {
  const cache = globalThis.caches ? await caches.open(CACHE).catch(() => null) : null;
  const hit = cache && (await cache.match(url));
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let done = 0;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    chunks.push(value);
    done += value.length;
    onProgress(done, total);
  }
  const bytes = new Uint8Array(done);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  await cache?.put(url, new Response(bytes)).catch(() => {});
  return bytes;
}

/** Drop cached data files that the current publish no longer uses. */
async function pruneCache(keep) {
  if (!globalThis.caches) return;
  const cache = await caches.open(CACHE);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.includes('/data/') && !keep.some(k => path.endsWith(k))) await cache.delete(req);
  }
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function loadScript(src, integrity) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.integrity = integrity;
    s.crossOrigin = 'anonymous';
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load SQLite (sql.js) from jsDelivr'));
    document.head.appendChild(s);
  });
}

async function loadSqlJs() {
  const [, wasm] = await Promise.all([loadScript(SQLJS.script, SQLJS.scriptIntegrity), cachedBytes(SQLJS.wasm)]);
  const digest = toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', wasm)));
  if (digest !== SQLJS.wasmSha256) {
    await globalThis.caches?.delete(CACHE);
    throw new Error('SQLite (sql.js) did not match its pinned checksum');
  }
  return globalThis.initSqlJs({ wasmBinary: wasm });
}

// ----- the key, remembered per device in IndexedDB (as a key that cannot be read back out) -----
// It has no expiry: a device asks again only after a new password (a new salt), after "Forget the
// password", or when the browser clears the site's storage, which keepStorage() asks it not to do.

function keyStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('card-ledger', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('keys', mode);
      const req = fn(tx.objectStore('keys'));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
const rememberedKey = salt => keyStore('readonly', s => s.get(salt)).catch(() => undefined);
// Only the current password's key is kept: a key for an older password opens nothing.
const rememberKey = (salt, key) => keyStore('readwrite', s => (s.clear(), s.put(key, salt))).catch(() => {});
const forgetKeys = () => keyStore('readwrite', s => s.clear()).catch(() => {});

/** Ask the browser to keep this site's storage (the key, the downloaded data) instead of clearing it when space runs low. */
async function keepStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // Not offered by this browser; the key is still remembered, only without that promise.
  }
}

/** Offer the password to the browser's password manager (Chrome, Edge), which can fill it in if the key is ever lost. */
function offerToSave(password) {
  if (!globalThis.PasswordCredential) return;
  navigator.credentials.store(new PasswordCredential({ id: 'card-ledger', password, name: 'Card Ledger' })).catch(() => {});
}

async function tryKey(key, sealed) {
  try {
    return await decrypt(key, sealed);
  } catch {
    return null;
  }
}

/** Ask for the password until it opens `sealed`; resolves to { key, plain }. */
function askPassword(kdf, sealed) {
  return new Promise(resolve => {
    main.innerHTML = `
      <section class="panel unlock">
        <h1>Card Ledger</h1>
        <p>Your collection in this copy is encrypted. Enter the password to open it. This device will remember it.</p>
        <form class="unlock-form">
          <input type="text" name="username" value="card-ledger" autocomplete="username" hidden>
          <label>Password <input type="password" name="password" autocomplete="current-password" required autofocus></label>
          <div class="form-actions"><button class="btn" type="submit">Open</button><span class="muted small" data-msg></span></div>
        </form>
      </section>`;
    const form = main.querySelector('form');
    const msg = form.querySelector('[data-msg]');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      msg.textContent = 'Checking…';
      const key = await deriveKey(form.password.value, fromBase64(kdf.salt), kdf.iterations);
      const plain = await tryKey(key, sealed);
      if (plain) {
        offerToSave(form.password.value);
        return resolve({ key, plain });
      }
      msg.textContent = 'That password does not open this copy.';
      button.disabled = false;
      form.password.select();
    });
  });
}

// ----- the collection, decrypted into the database -----

// Tables a publish may carry; older publishes lack the newer ones.
const PRIVATE_TABLES = ['portfolios', 'items', 'wts_items', 'card_marks', 'wtb_marks', 'luffy_slots', 'changelog_ops', 'changelog_refs'];

// Catalog rows of the cards TCGplayer does not list, left out of the public catalog (pages/publish.js).
const UNLISTED_TABLES = ['groups', 'products', 'prices', 'price_history', 'cm_map'];

function loadPrivate(db, data) {
  db.exec('BEGIN');
  const parts = [...UNLISTED_TABLES.map(t => [t, data.unlisted?.[t]]), ...PRIVATE_TABLES.map(t => [t, data.tables[t]])];
  for (const [table, part] of parts) {
    if (!part) continue;
    const { columns, rows } = part;
    const insert = db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
    for (const row of rows) insert.run(...row);
  }
  db.exec('COMMIT');
}

function imageSource(key, images) {
  const urls = new Map();
  return productId => {
    const file = images[productId];
    if (!file) return Promise.resolve(null);
    if (!urls.has(productId)) {
      urls.set(
        productId,
        cachedBytes(`data/img/${file}`)
          .then(sealed => decrypt(key, sealed))
          .then(bytes => URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })))
          .catch(() => null),
      );
    }
    return urls.get(productId);
  };
}

async function boot() {
  say('Loading…');
  const manifest = await (await fetch('data/manifest.json', { cache: 'no-cache' })).json();
  const progress = (done, total) => say(`Loading the catalog and prices: ${mb(done)}${total ? ` of ${mb(total)}` : ''}…`);
  const [SQL, catalogGz, sealed] = await Promise.all([
    loadSqlJs(),
    cachedBytes(`data/${manifest.catalog.file}`, progress),
    cachedBytes(`data/${manifest.private.file}`),
  ]);
  const { salt } = manifest.kdf;
  let key = await rememberedKey(salt);
  let plain = key && (await tryKey(key, sealed));
  if (!plain) {
    ({ key, plain } = await askPassword(manifest.kdf, sealed));
    await rememberKey(salt, key);
  }
  keepStorage(); // not awaited: Firefox asks the user, and the app need not wait for the answer
  say('Opening…');
  const data = JSON.parse(new TextDecoder().decode(await gunzip(plain)));
  pruneCache([manifest.catalog.file, manifest.private.file, ...Object.values(data.images)]).catch(() => {});
  const db = wrapSqlJs(new SQL.Database(await gunzip(catalogGz)));
  loadPrivate(db, data);
  const changes = openChangeLog(db, { publishedAt: manifest.published_at });
  const sender = data.inbox
    ? createSender({
        files: createRepoFiles(data.inbox),
        seal: bytes => encrypt(key, bytes),
        where: `${data.inbox.repo} ${salt}`,
        log: changes,
        onStatus: () => window.dispatchEvent(new CustomEvent('ledger:sync')),
      })
    : null;

  const backend = createStaticBackend({
    db,
    publishedAt: manifest.published_at,
    imageUrl: imageSource(key, data.images),
    forgetPassword: forgetKeys,
    changes,
    sender,
  });
  useBackend(backend);
  say('Loading…');
  await import('./app.js');
  if (changes.settled) toast(`Synced: ${changes.settled} change${changes.settled === 1 ? ' is' : 's are'} on the PC now and off this phone's list.`, 'success');
  sender?.watch();
  watchForNewCopy({
    publishedAt: manifest.published_at,
    waiting: () => changes.waiting() > 0,
    reload: () => backend.whenIdle(() => location.reload()),
  });
}

boot().catch(err => {
  console.error(err);
  say(`Could not open the web copy: ${err.message}`, { retry: true });
});
