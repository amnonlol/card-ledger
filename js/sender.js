// Sends this device's changelist to the PC by itself: encrypted with the copy's key, as one file in the
// private repository the PC looks in every minute (src/inbox.js). The file always holds every change the
// PC is not known to have, so a lost or repeated upload does no harm.

const FIRST_MS = 3_000; // so a few quick taps go together
const GAP_MS = 20_000; // the PC looks once a minute: no need to be faster
const RETRY_MS = [30_000, 60_000, 2 * 60_000, 5 * 60_000];
// Refused by GitHub: another try will not help before something is changed on the PC.
const REFUSED = [401, 403, 404];

/**
 * files: createRepoFiles for the inbox (src/repofiles.js). seal(bytes): encrypts them. where: names the inbox
 * and the password in use, so a new one of either gets the changes again. log: this device's changes
 * (changes.js). onStatus(): status() changed.
 */
export function createSender({ files, seal, where, log, onStatus = () => {}, delays = {} }) {
  const wait = { first: FIRST_MS, gap: GAP_MS, retry: RETRY_MS, ...delays };
  let timer = null;
  let sending = null;
  let failures = 0;
  let error = null;
  let refused = false;
  let lastAt = 0;

  function plan(ms) {
    clearTimeout(timer);
    timer = setTimeout(send, ms);
  }

  async function upload() {
    const { text, ...what } = await log.outgoing();
    const bytes = await seal(new TextEncoder().encode(text));
    const sha = await files.write(`phones/${log.device}.bin`, bytes, { message: `Changes from ${log.device}`, sha: log.sent(where)?.sha });
    log.markSent({ where, sha, ...what });
  }

  /** Send what the PC lacks now, if anything. Never throws: status() says how it went. */
  function send() {
    clearTimeout(timer);
    timer = null;
    if (sending) return sending;
    if (!log.unsent(where)) return Promise.resolve();
    sending = upload()
      .then(
        () => {
          failures = 0;
          error = null;
          lastAt = Date.now();
          if (log.unsent(where)) plan(wait.gap); // changed while it was on its way
        },
        err => {
          console.warn(err);
          error = err.message;
          refused = REFUSED.includes(err.status);
          if (!refused) plan(wait.retry[Math.min(failures++, wait.retry.length - 1)]);
        },
      )
      .finally(() => {
        sending = null;
        onStatus();
      });
    onStatus();
    return sending;
  }

  return {
    send,
    /** Something may have changed: send it shortly. */
    poke() {
      if (sending || (timer && !error) || !log.unsent(where)) return;
      plan(Math.max(wait.first, lastAt + wait.gap - Date.now()));
      onStatus();
    },
    /** state: 'sent' (nothing left to send), 'sending', 'waiting' (about to), or 'failed'. */
    status: () => ({
      state: sending ? 'sending' : !log.unsent(where) ? 'sent' : error ? 'failed' : 'waiting',
      sent_at: log.sent(where)?.at ?? null,
      error,
      // GitHub refused the token: the PC has to be connected again.
      refused: !!error && refused,
    }),
    /** Send at the moments that matter: on opening, when the app is left or returned to, and back online. */
    watch() {
      send();
      document.addEventListener('visibilitychange', send);
      window.addEventListener('online', send);
    },
  };
}
