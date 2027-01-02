// Changelist. In the web copy (phone): the changes made on this phone that the PC does not have yet, and
// how sending them goes; also as a file to share or text to copy. On the PC: the connection the phone's
// changes come in through; a place to open that file or paste that text instead; the state of the copy on
// the phone; and the changes received, with the ones that clash with changes made on the PC waiting for
// a decision.
import { api } from '../api.js';
import { paintChangelistCount, state } from '../app.js';
import { fmtDate, html, raw, timeAgo, toast } from '../util.js';
import { loadWtbState } from '../wtbtoggle.js';

const STATUS = {
  applied: 'Applied',
  conflict: 'Conflict: waiting for you',
  forced: "Applied with the phone's values",
  skipped: "Not applied (kept the PC's)",
  already: 'Received before',
  mismatch: 'Not applied: the PC has a different change under that number',
};
const when = iso => (iso ? `${fmtDate(iso)}, ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '');

export async function renderChangelist(main, ctx) {
  return api.readOnly ? renderPhone(main, ctx) : renderPc(main, ctx);
}

// ---------- the phone ----------

/** The changelist as a text file, named by the time it was made. */
function changelistFile(text) {
  const now = new Date();
  const stamp = new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace('T', '-').replace(':', '');
  return new File([text], `card-ledger-changelist-${stamp}.txt`, { type: 'text/plain' });
}

function saveFile(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** How sending the changes to the PC goes, in words. `sync`: the sender's status. */
function sendingLine(sync, count) {
  if (sync.state === 'failed') {
    return html`<p class="cl-failed">Not sent yet: ${sync.error}. ${sync.refused
        ? 'Connect the phone again on the Changelist page of the PC. Until then, use Copy or Share.'
        : 'It is tried again by itself.'}</p>
      <div class="form-actions"><button type="button" class="btn secondary" data-act="send">Try now</button></div>`;
  }
  if (sync.state !== 'sent') return html`<p>Sending to your PC…</p>`;
  if (!count) return '';
  return html`<p>Sent ${when(sync.sent_at)}. Your PC takes them in while Card Ledger is running there; they leave this list by themselves
    a few minutes later.</p>`;
}

async function renderPhone(main, { isCurrent }) {
  const data = await api.changelist();
  if (!isCurrent()) return;
  const pending = data.ops;
  const file = pending.length ? changelistFile(data.text) : null;
  const canShare = !!file && !!navigator.canShare?.({ files: [file] });
  main.innerHTML = html`
    <header class="page-head">
      <h1>Changelist <span class="muted h1-sub">changes made on this phone</span></h1>
      ${pending.length
        ? html`<div class="form-actions cl-send">
            <button type="button" class="btn ${data.sync ? 'secondary' : ''}" data-act="copy">Copy</button>
            <button type="button" class="btn secondary" data-act="share">${canShare ? 'Share file…' : 'Save file'}</button>
          </div>`
        : ''}
      ${data.sync
        ? html`<p class="muted">What you change here (cards added or edited, the WTS and WTB lists, Keep and Not wanted, the Luffys binder) goes to Card Ledger
            on your PC by itself. Copy and Share are there in case that does not work.</p>
          <div class="cl-sending" aria-live="polite"></div>`
        : html`<p class="muted">What you change here (cards added or edited, the WTS and WTB lists, Keep and Not wanted, the Luffys binder) stays on this phone
            and is listed below. To put it into Card Ledger on your PC, send yourself the file and open it in Changelist there, or copy
            the text and paste it. A minute or two after the PC applies it, those changes leave this list by themselves. To have them
            sent without that, turn on automatic sync on the PC's Changelist page.</p>`}
    </header>
    ${pending.length
      ? html`
        <section class="panel">
          <h2>${pending.length} change${pending.length === 1 ? '' : 's'} not on the PC yet</h2>
          <ol class="cl-ops">${pending.map(
            op => html`<li>${op.label}
              <span class="muted small">· ${when(op.at)}</span>
              ${op.pc_status === 'conflict' ? html`<span class="pill warn">Conflict on the PC: decide there</span>` : ''}</li>`,
          )}</ol>
          <label class="cl-text-label">The changelist
            <textarea class="cl-text" rows="7" readonly>${data.text}</textarea></label>
          <div class="form-actions">
            <button type="button" class="btn secondary danger" data-act="discard">Discard these changes</button>
          </div>
        </section>`
      : html`<section class="panel"><p class="empty">No changes on this phone${data.published_at ? ` since the copy published ${when(data.published_at)}` : ''}.</p></section>`}
    <p class="muted small">This phone is “${data.device}” in the PC's list of changes received.</p>`;

  const sending = main.querySelector('.cl-sending');
  const paintSending = sync => sending && (sending.innerHTML = sendingLine(sync, pending.length));
  if (data.sync) paintSending(data.sync);
  const onSync = async () => paintSending((await api.changelist()).sync);
  window.addEventListener('ledger:sync', onSync);
  sending?.addEventListener('click', async e => {
    if (!e.target.closest('[data-act="send"]')) return;
    e.target.disabled = true;
    paintSending(await api.sendChanges());
  });

  const text = main.querySelector('.cl-text');
  main.querySelector('[data-act="copy"]')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(data.text);
      toast('Copied. Paste it into Changelist on the PC.', 'success');
    } catch {
      text.select();
      toast('Select the text and copy it.', 'error');
    }
  });
  main.querySelector('[data-act="share"]')?.addEventListener('click', async () => {
    if (canShare) {
      try {
        // The file alone: with a title or text, some apps send that as a message instead.
        return await navigator.share({ files: [file] });
      } catch (err) {
        if (err.name === 'AbortError') return; // closed without sharing
      }
    }
    saveFile(file);
    toast(`Saved as ${file.name}.`, 'success');
  });
  const discard = main.querySelector('[data-act="discard"]');
  discard?.addEventListener('click', async () => {
    if (!discard.dataset.armed) {
      discard.dataset.armed = '1';
      discard.textContent = `Really discard ${pending.length} change${pending.length === 1 ? '' : 's'}?${data.sync ? ' Those your PC already took in stay there.' : ''}`;
      setTimeout(() => {
        delete discard.dataset.armed;
        discard.textContent = 'Discard these changes';
      }, 5000);
      return;
    }
    discard.disabled = true;
    await api.discardChanges();
    toast('Discarded. Reloading the copy…', 'success');
    setTimeout(() => location.reload(), 600);
  });
  return () => window.removeEventListener('ledger:sync', onSync);
}

// ---------- the PC ----------

function conflictBlock(op) {
  return html`
    <li class="cl-conflict" data-device="${op.device}" data-seq="${op.seq}">
      <strong>${op.label}</strong> <span class="muted small">(${op.device}${op.made_at ? `, ${when(op.made_at)}` : ''})</span>
      <ul>${op.conflicts.map(c => html`<li>${c}</li>`)}</ul>
      <div class="form-actions">
        <button type="button" class="btn" data-keep="phone">Use the phone's</button>
        <button type="button" class="btn secondary" data-keep="pc">Keep the PC's</button>
      </div>
    </li>`;
}

/** What the phone's copy has of the changes received, in words. `p`: the publisher's status, or null. */
function publishLine(p) {
  if (!p) return html`<p class="muted small">Publish the web copy (<code>npm run pages</code>) after applying: the phone then takes these changes off its list.</p>`;
  const last = p.published_at ? `Last published ${timeAgo(p.published_at)}.` : '';
  const minutes = Math.round((Date.parse(p.due) - Date.now()) / 60_000);
  const text = {
    waiting: minutes >= 1 ? `Sending to the phone in about ${minutes} minute${minutes === 1 ? '' : 's'}.` : 'Sending to the phone shortly…',
    running: 'Sending to the phone…',
    failed: `Could not send to the phone: ${p.error}${p.pending ? ' It is tried again every 10 minutes.' : ''}`,
    idle: p.pending ? 'The phone does not have the latest changes yet.' : 'The phone\'s copy is up to date. A change can take a minute or two to show there.',
  }[p.state];
  return html`
    <p class="${p.state === 'failed' ? 'cl-failed' : ''}">${text} <span class="muted small">${last}</span></p>
    <div class="form-actions">
      <button type="button" class="btn secondary" data-act="publish" ${p.state === 'running' || (p.state === 'waiting' && !(minutes >= 1)) ? raw('disabled') : ''}>Publish now</button>
      <span class="muted small">Changes from the phone and edits made here on the PC are sent by themselves, a minute after the last one, and at most
        about every 7 minutes. New prices go along with them, or with Publish now.</span>
    </div>`;
}

/** GitHub's form for a new token, filled in as far as it can be. */
function tokenUrl(repo) {
  const [owner, name] = repo.split('/');
  return `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
    name: 'Card Ledger sync',
    description: `Lets Card Ledger on the phone leave its changes in ${name} for the PC`,
    target_name: owner,
    expires_in: 'none',
    contents: 'write',
  })}`;
}

function connectForm(repo) {
  return html`
    <ol class="cl-steps">
      <li><a href="${tokenUrl(repo)}" target="_blank" rel="noopener">Make a token on GitHub</a>. The name, expiry and permission are filled in.</li>
      <li>Under <strong>Repository access</strong>, choose <strong>Only select repositories</strong> and pick <strong>${repo.split('/')[1]}</strong>, nothing else.</li>
      <li>Press <strong>Generate token</strong>, copy it, and paste it here.</li>
    </ol>
    <form class="form-actions cl-connect">
      <label>Token <input type="password" name="token" autocomplete="off" spellcheck="false" placeholder="github_pat_…" required></label>
      <button type="submit" class="btn">Connect</button>
    </form>
    <p class="muted small">The token is kept on this PC and in the encrypted part of the phone's copy: whoever knows the copy's password could
      also send changes with it. It opens nothing but the inbox.</p>`;
}

/** The connection the phone's changes come in through. `inbox`: its status. */
function inboxPanel(inbox) {
  if (inbox.state === 'off') {
    return html`<p>Let the phone send its changes here by itself, instead of you sharing a file. They wait, encrypted, in your private GitHub
      repository <strong>${inbox.repo}</strong> until this app takes them in.</p>${connectForm(inbox.repo)}`;
  }
  const left = inbox.expires ? Math.floor((Date.parse(inbox.expires.replace(' UTC', 'Z').replace(' ', 'T')) - Date.now()) / 86_400_000) : null;
  return html`
    <p class="${inbox.state === 'failed' ? 'cl-failed' : ''}">${inbox.state === 'failed'
        ? `Not working: ${inbox.error}.`
        : 'On. The phone sends its changes here by itself, and they are applied within a minute.'}
      <span class="muted small">${inbox.checked_at ? `Last looked ${timeAgo(inbox.checked_at)}.` : ''}</span></p>
    ${left != null && left <= 14 ? html`<p class="cl-failed">The token stops working ${left < 1 ? 'today' : `in ${left} day${left === 1 ? '' : 's'}`}: connect a new one.</p>` : ''}
    <details ${inbox.state === 'failed' || (left != null && left <= 14) ? raw('open') : ''}><summary>Connect with a new token</summary>${connectForm(inbox.repo)}</details>`;
}

async function renderPc(main, { isCurrent }) {
  let data = await api.changelist();
  if (!isCurrent()) return;
  main.innerHTML = html`
    <header class="page-head">
      <h1>Changelist <span class="muted h1-sub">changes from your phone</span></h1>
      <p class="muted">Changes made in the web copy on your phone are applied here, and the phone's copy is updated. Where the PC changed the
        same thing since, to something else, you choose which side to keep.</p>
    </header>
    <div class="cl-waiting"></div>
    ${data.inbox ? html`<section class="panel"><h2>Automatic sync</h2><div class="cl-inbox" aria-live="polite"></div></section>` : ''}
    <section class="panel">
      <h2>The phone's copy</h2>
      <div class="cl-publish" aria-live="polite"></div>
    </section>
    <section class="panel cl-drop">
      <h2>Receive a changelist by hand</h2>
      <p class="muted small">Share the file from the phone's Changelist page and open it here, or copy the text and paste it. Changes received before
        are not applied twice.</p>
      <div class="form-actions cl-open">
        <label class="btn file-btn">Open file…<input type="file" accept=".txt,text/plain" data-act="file" class="visually-hidden"></label>
        <span class="muted small">Or drop the file here.</span>
      </div>
      <label class="cl-text-label">Or paste the text
        <textarea class="cl-text" rows="6" placeholder="Paste the text from the phone's Changelist page here"></textarea></label>
      <div class="form-actions">
        <button type="button" class="btn secondary" data-act="apply">Apply</button>
        <span class="muted small">Files and pasted text are applied at once; Apply is for text typed or changed by hand.</span>
      </div>
      <div class="cl-result" aria-live="polite"></div>
    </section>
    <section class="panel">
      <h2>Received</h2>
      <div class="cl-history"></div>
    </section>`;

  const box = main.querySelector('.cl-text');
  const result = main.querySelector('.cl-result');
  const waiting = main.querySelector('.cl-waiting');
  const history = main.querySelector('.cl-history');
  const published = main.querySelector('.cl-publish');
  const drop = main.querySelector('.cl-drop');
  let lastApplied = '';
  let publishTimer = null;
  let gone = false;

  /** Show the state of the phone's copy, and follow it while a publish is planned or running. */
  function paintPublish() {
    published.innerHTML = publishLine(data.publish);
    clearTimeout(publishTimer);
    if (gone || !['waiting', 'running'].includes(data.publish?.state)) return;
    const soon = data.publish.state === 'running' || Date.parse(data.publish.due) - Date.now() < 15_000;
    publishTimer = setTimeout(async () => {
      try {
        data = await api.changelist();
      } catch {
        // The app was closed; keep looking.
      }
      if (gone) return;
      paintPublish();
      if (data.publish?.state === 'failed') toast('Could not send the changes to the phone: see The phone\'s copy.', 'error');
      if (data.publish?.state === 'idle') toast("The phone's copy is published.", 'success');
    }, soon ? 2000 : 15_000);
  }

  function paintHistory() {
    const open = data.ops.filter(op => op.status === 'conflict');
    waiting.innerHTML = open.length
      ? html`<section class="panel alert-panel" role="alert">
          <h2>${open.length} change${open.length === 1 ? '' : 's'} from the phone clash${open.length === 1 ? 'es' : ''} with changes on the PC</h2>
          <p class="small">These were not applied. For each, keep the phone's values or the PC's.</p>
          <ul class="cl-conflicts">${open.map(conflictBlock)}</ul>
        </section>`
      : '';
    history.innerHTML = data.ops.length
      ? html`<div class="table-scroll"><table class="cl-table">
          <thead><tr><th>Phone</th><th>Change</th><th>Made</th><th>Received</th><th>Status</th></tr></thead>
          <tbody>${data.ops.map(
            op => html`<tr class="${op.status === 'conflict' ? 'is-conflict' : ''}">
              <td>${op.device}</td><td>${op.label}</td>
              <td class="muted small">${when(op.made_at)}</td><td class="muted small" title="${op.received_at}">${timeAgo(op.received_at)}</td>
              <td>${STATUS[op.status] ?? op.status}</td>
            </tr>`,
          )}</tbody></table></div>`
      : html`<p class="muted">Nothing received yet.</p>`;
  }

  async function refresh() {
    data = await api.changelist();
    // Received here, by hand: not news to announce (noticePhoneChanges in app.js).
    if (state.status) state.status.phone = { received: data.received, waiting: data.waiting };
    paintHistory();
    paintPublish();
    paintChangelistCount();
    loadWtbState({ fresh: true });
  }

  async function apply(text = box.value.trim()) {
    if (!text || text === lastApplied) return;
    lastApplied = text;
    result.innerHTML = html`<p class="muted">Applying…</p>`;
    try {
      const res = await api.applyChangelist(text);
      const parts = [];
      if (res.applied) parts.push(`${res.applied} applied`);
      if (res.already) parts.push(`${res.already} received before`);
      if (res.conflicts) parts.push(`${res.conflicts} conflict${res.conflicts === 1 ? '' : 's'}`);
      if (res.mismatched) parts.push(`${res.mismatched} not applied`);
      const alert = res.conflicts || res.mismatched;
      result.innerHTML = html`
        <div class="${alert ? 'alert-panel' : 'ok-panel'}" ${alert ? raw('role="alert"') : ''}>
          <p><strong>From ${res.device}: ${res.ops.length} change${res.ops.length === 1 ? '' : 's'}</strong>${parts.length ? ` · ${parts.join(' · ')}` : ''}.</p>
          <ul class="small">${res.ops.map(
            op => html`<li>${op.label} <span class="muted">· ${STATUS[op.status] ?? op.status}</span>
              ${op.conflicts?.length ? html`<ul>${op.conflicts.map(c => html`<li>${c}</li>`)}</ul>` : ''}</li>`,
          )}</ul>
          ${res.conflicts ? html`<p><strong>Merge conflicts:</strong> those changes were not applied. Choose a side for each below.</p>` : ''}
        </div>`;
      if (res.mismatched) toast(`${res.mismatched} change${res.mismatched === 1 ? '' : 's'} from the phone could not be applied: see the list.`, 'error');
      else if (res.conflicts) toast(`${res.conflicts} change${res.conflicts === 1 ? '' : 's'} from the phone clash with the PC: choose a side.`, 'error');
      else if (res.applied) toast(`Applied ${res.applied} change${res.applied === 1 ? '' : 's'} from the phone.`, 'success');
      else toast('Nothing new: every change was received before.');
      await refresh();
    } catch (err) {
      lastApplied = '';
      result.innerHTML = html`<div class="alert-panel" role="alert"><p>${err.message}</p></div>`;
      toast(err.message, 'error');
    }
  }

  async function openFile(file) {
    box.value = '';
    lastApplied = '';
    if (file.size > 4 * 1024 * 1024) return toast(`${file.name} is too big to be a changelist.`, 'error');
    let text;
    try {
      text = await file.text();
    } catch {
      return toast(`Could not read ${file.name}.`, 'error');
    }
    if (!text.trim()) return toast(`${file.name} is empty.`, 'error');
    await apply(text);
  }

  main.querySelector('[data-act="file"]').addEventListener('change', async e => {
    const [file] = e.target.files;
    if (file) await openFile(file);
    e.target.value = ''; // so the same file can be opened again
  });
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    drop.addEventListener(type, e => {
      if (!e.dataTransfer?.types.includes('Files')) return; // dragged text goes into the box as usual
      e.preventDefault();
      drop.classList.toggle('is-over', type === 'dragover' || type === 'dragenter');
      if (type === 'drop' && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
    });
  }
  published.addEventListener('click', async e => {
    const button = e.target.closest('[data-act="publish"]');
    if (!button) return;
    button.disabled = true;
    try {
      data.publish = await api.publishWebCopy();
    } catch (err) {
      toast(err.message, 'error');
    }
    paintPublish();
  });
  box.addEventListener('paste', e => {
    const [file] = e.clipboardData?.files ?? [];
    if (file) {
      e.preventDefault();
      openFile(file);
    } else setTimeout(apply, 0);
  });
  main.querySelector('[data-act="apply"]').addEventListener('click', () => {
    lastApplied = '';
    apply();
  });
  waiting.addEventListener('click', async e => {
    const button = e.target.closest('[data-keep]');
    if (!button) return;
    const item = button.closest('.cl-conflict');
    item.querySelectorAll('button').forEach(b => (b.disabled = true));
    try {
      const res = await api.resolveChange(item.dataset.device, Number(item.dataset.seq), button.dataset.keep);
      toast(res.status === 'forced' ? "Applied with the phone's values." : "Kept the PC's values.", 'success');
      await refresh();
    } catch (err) {
      toast(err.message, 'error');
      item.querySelectorAll('button').forEach(b => (b.disabled = false));
    }
  });

  const inboxBox = main.querySelector('.cl-inbox');
  const paintInbox = () => inboxBox && (inboxBox.innerHTML = inboxPanel(data.inbox));
  inboxBox?.addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const button = form.querySelector('button');
    button.disabled = true;
    button.textContent = 'Checking…';
    try {
      data.inbox = await api.connectPhone(form.token.value);
      toast('Connected. The phone gets this with its next copy, in a minute or two.', 'success');
      await refresh();
      paintInbox();
    } catch (err) {
      toast(err.message, 'error');
      button.disabled = false;
      button.textContent = 'Connect';
    }
  });

  paintInbox();
  paintHistory();
  paintPublish();
  return () => {
    gone = true;
    clearTimeout(publishTimer);
  };
}
