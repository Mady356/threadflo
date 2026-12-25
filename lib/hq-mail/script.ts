/**
 * The Google Apps Script a founder pastes into their own Google account (docs/architecture/hq-mail.md). It runs there every
 * ten minutes, reads one Gmail label and posts to HQ. It asks Google for read-only Gmail, web requests and its own
 * timer, and has no code that sends, changes or deletes mail. It logs counts, never an address, a subject or a text.
 */
export const gmailLabel = "Threadflo";

export const gmailManifest = JSON.stringify({
  timeZone: "Asia/Kolkata",
  exceptionLogging: "STACKDRIVER",
  runtimeVersion: "V8",
  dependencies: { enabledAdvancedServices: [{ userSymbol: "Gmail", serviceId: "gmail", version: "v1" }] },
  oauthScopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/script.external_request", "https://www.googleapis.com/auth/script.scriptapp"],
}, null, 2) + "\n";

const code = String.raw`// Threadflo HQ: reads the Gmail label "Threadflo" and sends those conversations to HQ.
// It only reads. It cannot send, change or delete an email. Keep this project private: KEY is yours alone.
const HQ = '@@HQ@@';
const KEY = '@@KEY@@';
const LABEL = '@@LABEL@@';

/** Run this once. It reads the label now, and then every 10 minutes. */
function start() {
  stop();
  ScriptApp.newTrigger('readLabel').timeBased().everyMinutes(10).create();
  readLabel();
}

/** Run this to stop. Disconnect in HQ as well to delete what HQ stored. */
function stop() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) { ScriptApp.deleteTrigger(trigger); });
}

function readLabel() {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) { console.log('Another run is still going.'); return; }
  try {
    const began = Date.now();
    const address = Gmail.Users.getProfile('me').emailAddress;
    const label = (Gmail.Users.Labels.list('me').labels || []).filter(function (item) { return item.name.toLowerCase() === LABEL.toLowerCase(); })[0];
    if (!label) {
      post({ action: 'sync', address: address, state: 'no_label' });
      console.log('This mailbox has no label called ' + LABEL + '. Create it in Gmail, then run start again.');
      return;
    }
    const threads = [];
    let page = '';
    do {
      const query = { labelIds: [label.id], maxResults: 500 };
      if (page) query.pageToken = page;
      const found = Gmail.Users.Threads.list('me', query);
      (found.threads || []).forEach(function (thread) { threads.push([thread.id, String(thread.historyId)]); });
      page = found.nextPageToken || '';
    } while (page && threads.length < 2000);

    // HQ answers with the conversations it does not have yet, or that changed.
    const wanted = post({ action: 'sync', address: address, state: 'ok', complete: !page, threads: threads.slice(0, 2000) }).wanted;
    const changed = {};
    threads.forEach(function (thread) { changed[thread[0]] = thread[1]; });
    let sent = 0, failed = 0;
    for (let i = 0; i < wanted.length; i++) {
      // Google stops a run after 6 minutes. The next run carries on from here.
      if (Date.now() - began > 240000) break;
      let messages;
      try { messages = conversation(Gmail.Users.Threads.get('me', wanted[i], { format: 'full' })); }
      catch (error) { failed++; continue; }
      post({ action: 'thread', thread: wanted[i], history: changed[wanted[i]], messages: messages });
      sent++;
    }
    console.log('Connected to HQ. ' + threads.length + ' conversations have the label. Sent ' + sent + ' now, ' +
      (wanted.length - sent - failed) + ' left for the next run' + (failed ? ', ' + failed + ' could not be read' : '') + '.');
  } finally { lock.releaseLock(); }
}

function post(body) {
  const answer = UrlFetchApp.fetch(HQ, { method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + KEY },
    payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: false });
  const status = answer.getResponseCode();
  if (status === 200) return JSON.parse(answer.getContentText());
  if (status === 401) { stop(); throw new Error('HQ no longer accepts this key, so the script has stopped. In HQ open Connections, Gmail and make a new script.'); }
  if (status === 409) { stop(); throw new Error('This mailbox is already connected to HQ, or this script was made for another mailbox. In HQ open Connections, Gmail.'); }
  throw new Error('HQ did not answer (' + status + '). Nothing is lost: the next run tries again.');
}

/** The newest messages of one conversation, as text. */
function conversation(thread) {
  const messages = [];
  let size = 0;
  const all = (thread.messages || []).filter(function (message) {
    const labels = message.labelIds || [];
    return !['DRAFT', 'TRASH', 'SPAM'].some(function (name) { return labels.indexOf(name) >= 0; });
  });
  for (let i = all.length - 1; i >= 0 && messages.length < 100; i--) {
    const message = all[i], payload = message.payload || {}, headers = {}, found = { plain: '', html: '', files: [] };
    (payload.headers || []).forEach(function (header) {
      const name = header.name.toLowerCase();
      if (!headers[name]) headers[name] = String(header.value || '');
    });
    collect(payload, found, 0);
    const text = (found.plain.trim() || plain(found.html)).slice(0, 20000);
    size += text.length;
    if (messages.length && size > 600000) break;
    messages.push({ id: message.id, messageId: (headers['message-id'] || '').slice(0, 1000), date: (headers.date || '').slice(0, 200), at: Number(message.internalDate),
      sent: (message.labelIds || []).indexOf('SENT') >= 0, from: (headers.from || '').slice(0, 1000), to: (headers.to || '').slice(0, 5000), cc: (headers.cc || '').slice(0, 5000),
      subject: (headers.subject || '').slice(0, 300), text: text, files: found.files.slice(0, 30) });
  }
  return messages.reverse();
}

function collect(part, found, depth) {
  if (depth > 20) return;
  // An attachment is named, never read.
  if (part.filename) { found.files.push(String(part.filename).slice(0, 200)); return; }
  const data = part.body && part.body.data;
  if (data && part.mimeType === 'text/plain') found.plain += read(data) + '\n';
  else if (data && part.mimeType === 'text/html') found.html += read(data);
  (part.parts || []).forEach(function (child) { collect(child, found, depth + 1); });
}

function read(data) {
  const bytes = typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data;
  return Utilities.newBlob(bytes).getDataAsString('UTF-8');
}

function plain(html) {
  const names = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };
  return html.slice(0, 1000000).replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ').replace(/<br\b[^>]*>/gi, '\n').replace(/<\/(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, function (whole, name) {
      if (name[0] !== '#') return names[name.toLowerCase()] || whole;
      const point = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
    }).replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
`;

export function gmailScript(endpoint: string, key: string) {
  if (!/^https:\/\/[a-z0-9.-]+\/[a-z/-]+$/.test(endpoint) || !/^tfgm_[A-Za-z0-9_-]{43}$/.test(key)) throw new Error("invalid_script");
  return code.replace("@@HQ@@", endpoint).replace("@@KEY@@", key).replace("@@LABEL@@", gmailLabel);
}
