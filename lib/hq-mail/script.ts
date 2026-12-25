/**
 * The Google Apps Script a founder pastes into their own Google account (docs/architecture/hq-mail.md). It runs there every
 * ten minutes, reads one Gmail label and posts to HQ. Since 25 December 2026 it also sends: every minute it asks HQ
 * for replies this founder pressed Send on in Sales, and sends each once, as a reply in its own conversation. It asks
 * Google for reading Gmail, sending email, web requests and its own timer. It has no code that changes or deletes
 * mail, and it sends nothing HQ did not hand it. It logs counts, never an address, a subject or a text.
 */
export const gmailLabel = "Threadflo";

export const gmailManifest = JSON.stringify({
  timeZone: "Asia/Kolkata",
  exceptionLogging: "STACKDRIVER",
  runtimeVersion: "V8",
  dependencies: { enabledAdvancedServices: [{ userSymbol: "Gmail", serviceId: "gmail", version: "v1" }] },
  oauthScopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/script.external_request", "https://www.googleapis.com/auth/script.scriptapp"],
}, null, 2) + "\n";

const code = String.raw`// Threadflo HQ: reads the Gmail label "Threadflo" and sends those conversations to HQ.
// It also sends the replies you press Send on in HQ's Sales page, from this mailbox, and nothing else.
// It cannot change or delete an email. Keep this project private: KEY is yours alone.
const HQ = '@@HQ@@';
const KEY = '@@KEY@@';
const LABEL = '@@LABEL@@';

/** Run this once. It reads the label now and then every 10 minutes, and looks for replies to send every minute. */
function start() {
  stop();
  ScriptApp.newTrigger('readLabel').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('sendQueued').timeBased().everyMinutes(1).create();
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
    const wanted = post({ action: 'sync', address: address, state: 'ok', send: true, complete: !page, threads: threads.slice(0, 2000) }).wanted;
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

/** Sends the replies a founder pressed Send on in HQ. HQ hands each one over once, so a reply is never sent twice. */
function sendQueued() {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return;
  try {
    // HQ not answering is not an error worth an email from Google: the next minute tries again.
    let items = [];
    try { items = post({ action: 'outbox' }).items || []; } catch (error) { return; }
    let sent = 0, failed = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let ok = false;
      try { reply(item); ok = true; } catch (error) { /* reported to HQ below, by its id only */ }
      if (ok) sent++; else failed++;
      post({ action: ok ? 'sent' : 'failed', id: item.id });
    }
    if (items.length) console.log('Sent ' + sent + ' replies from HQ' + (failed ? ', ' + failed + ' could not be sent' : '') + '.');
  } finally { lock.releaseLock(); }
}

/** One reply, as plain text, in the conversation it answers. The address comes from HQ's sheet, never from an email. */
function reply(item) {
  if (!/^[0-9a-f]{8,24}$/.test(String(item.thread)) || !/^[^\s<>,;"@]+@[^\s<>,;"@]+$/.test(String(item.to)) || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 4000) throw new Error('bad');
  const thread = Gmail.Users.Threads.get('me', item.thread, { format: 'metadata', metadataHeaders: ['Message-ID', 'Subject', 'References'] });
  const all = (thread.messages || []).filter(function (message) { return (message.labelIds || []).indexOf('DRAFT') < 0; });
  if (!all.length) throw new Error('empty');
  const headers = {};
  ((all[all.length - 1].payload || {}).headers || []).forEach(function (header) { headers[header.name.toLowerCase()] = String(header.value || '').replace(/[\r\n]+/g, ' ').trim(); });
  const subject = (headers.subject || '').slice(0, 250), id = /^<[^<>\s]{1,900}>$/.test(headers['message-id'] || '') ? headers['message-id'] : '';
  const references = ((headers.references || '').split(/\s+/).filter(function (one) { return /^<[^<>\s]{1,900}>$/.test(one); }).slice(-20).concat(id ? [id] : [])).join(' ');
  const title = /^re:/i.test(subject) ? subject : 'Re: ' + subject;
  // Plain when it can be. Otherwise in short encoded pieces, so no header line is too long.
  const points = Array.from(title), pieces = [];
  for (let at = 0; at < points.length; at += 10) pieces.push('=?UTF-8?B?' + Utilities.base64Encode(points.slice(at, at + 10).join(''), Utilities.Charset.UTF_8) + '?=');
  const lines = ['To: ' + item.to, 'Subject: ' + (/^[\x20-\x7e]*$/.test(title) ? title : pieces.join('\r\n '))];
  if (id) lines.push('In-Reply-To: ' + id, 'References: ' + references);
  lines.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Utilities.base64Encode(item.text.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n'), Utilities.Charset.UTF_8).replace(/(.{76})/g, '$1\r\n'));
  Gmail.Users.Messages.send({ raw: Utilities.base64EncodeWebSafe(lines.join('\r\n'), Utilities.Charset.UTF_8), threadId: item.thread }, 'me');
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
