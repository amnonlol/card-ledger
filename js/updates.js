// Notices when the PC has published a newer copy while this one is open, and reloads into it. The PC
// publishes after it takes in this phone's changes and after edits of its own, so this is how the
// former leave the phone's list, and the latter show up, without anyone reloading. Changes not on the PC yet are in localStorage and survive the reload.

const CHECK_MS = 60_000;
// With nothing waiting here, only the PC's own edits can be new: less often.
const IDLE_CHECK_MS = 5 * 60_000;

/**
 * publishedAt: ISO time of the copy now open. waiting(): whether changes here wait for the PC.
 * reload(): reloads once no request is under way.
 */
export function watchForNewCopy({ publishedAt, waiting, reload }) {
  let newer = false;
  let checking = false;
  let lookedAt = Date.now();

  async function look() {
    if (newer || checking) return;
    checking = true;
    lookedAt = Date.now();
    try {
      const res = await fetch('data/manifest.json', { cache: 'no-cache' });
      if (res.ok) newer = Date.parse((await res.json()).published_at) > Date.parse(publishedAt);
    } catch {
      // Offline: the next look finds it.
    }
    checking = false;
  }

  // Not under someone's hands: an open dialog or a field being typed in is left alone.
  const inUse = () => !!document.querySelector('dialog[open]') || !!document.activeElement?.matches('input, select, textarea:not([readonly])');

  async function onReturn() {
    if (document.visibilityState !== 'visible') return;
    await look();
    if (newer && !inUse()) reload();
  }

  document.addEventListener('visibilitychange', onReturn);
  window.addEventListener('pageshow', e => e.persisted && onReturn());
  // Moving to another page is a natural moment too.
  window.addEventListener('hashchange', () => newer && reload());
  setInterval(async () => {
    if (document.visibilityState !== 'visible' || (!waiting() && Date.now() - lookedAt < IDLE_CHECK_MS)) return;
    await look();
    // While browsing, the reload waits for the next page; the Changelist page is where it is awaited.
    if (newer && location.hash.startsWith('#/changelist') && !inUse()) reload();
  }, CHECK_MS);
}
