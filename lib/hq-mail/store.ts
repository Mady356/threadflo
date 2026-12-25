import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { conversations, type Head, type MailMessage, type MailView, type MailboxView, type Person } from "./view";

/**
 * Gmail storage (migration 016, docs/architecture/hq-mail.md). A script key opens one mailbox and does two things: say which
 * conversations have the label, and add one of them. It reads nothing back. Every founder reads every stored email;
 * only its owner connects, replaces the script of, or disconnects a mailbox. Nothing here logs an address or a text.
 */
export class MailError extends Error { constructor(readonly code: string, readonly status = 400) { super(code); } }
export type Mailbox = { id: string; address: string | null };

export const maximumMailBytes = 4_000_000;
const maximumThreads = 2000, maximumMailboxes = 3, wantedAtOnce = 200;
const KEY = /^tfgm_[A-Za-z0-9_-]{43}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const gmailId = /^[0-9a-f]{8,24}$/, historyId = /^[0-9]{1,20}$/;
const keyHash = (key: string) => createHash("sha256").update("gmail:" + key).digest("hex");
type Db = Pick<Pool, "query">;

// Migration 016 is run by hand, some time after this code. Asking first keeps an error out of the database log.
let stored = false;
export async function mailStored(db: Db) {
  if (!stored) stored = Boolean((await db.query("SELECT to_regclass('threadflo_hq.mail_copies') IS NOT NULL AS found")).rows[0]?.found);
  return stored;
}
/** For tests that drop and re-create the tables. */
export const forgetMailStored = () => { stored = false; };

async function transaction<T>(db: Pool, run: (client: PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '15s'");
    // Two mailboxes can hold the same email. One writer at a time keeps "store once" and "delete when nobody has it" right.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('threadflo_hq.mail'))");
    const value = await run(client);
    await client.query("COMMIT");
    return value;
  } catch (error) { await client.query("ROLLBACK").catch(() => undefined); throw error; }
  finally { client.release(); }
}
const dropOrphans = (db: Db) => db.query("DELETE FROM threadflo_hq.mail_messages m WHERE NOT EXISTS (SELECT 1 FROM threadflo_hq.mail_copies c WHERE c.message = m.id)");

// ------------------------------------------------------------------ The script

export async function mailboxByKey(db: Db, authorization: string | null): Promise<Mailbox | null> {
  const key = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!KEY.test(key) || !(await mailStored(db))) return null;
  return (await db.query<Mailbox>("SELECT id, address FROM threadflo_hq.mail_mailboxes WHERE key_hash = $1", [keyHash(key)])).rows[0] ?? null;
}

const text = (value: unknown, most: number) => typeof value === "string" ? value.replaceAll("\0", "").toWellFormed().slice(0, most).toWellFormed() : "";
const line = (value: unknown, most: number) => text(value, most).replace(/\s+/g, " ").trim();

/** "Name" <a@b.c>, a@b.c. Unusual forms are left out rather than guessed. */
export function readPeople(header: string, most = 30): Person[] {
  const parts = header.match(/(?:"(?:\\.|[^"\\])*"|[^",])+/g) ?? [], found: Person[] = [];
  for (const part of parts) {
    const inside = part.match(/^(.*)<([^<>]*)>\s*$/s), address = (inside ? inside[2] : part).trim().toLowerCase();
    if (!/^[^\s@<>"]{1,190}@[^\s@<>"]{1,60}$/.test(address)) continue;
    const name = inside ? inside[1].trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1").slice(0, 100).toWellFormed().trim() : "";
    if (!found.some(person => person.address === address)) found.push({ name: name.toLowerCase() === address ? "" : name, address });
    if (found.length === most) break;
  }
  return found;
}

function readMessage(mailbox: string, raw: any, now: number) {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !gmailId.test(raw.id) || !Number.isFinite(raw.at) || raw.at < 0 || raw.at > now + 86_400_000) return null;
  const from = readPeople(line(raw.from, 1000), 1)[0] ?? { name: line(raw.from, 100), address: "" };
  const messageId = line(raw.messageId, 1000), date = line(raw.date, 200);
  // The same email in another founder's mailbox gives the same id. Sender and date are part of it, so an email that copies
  // another's Message-ID does not hide it.
  const id = createHash("sha256").update(messageId ? JSON.stringify(["mail", messageId, from.address, date]) : JSON.stringify(["gmail", mailbox, raw.id])).digest("hex");
  return { id, at: new Date(raw.at).toISOString(), ours: raw.sent === true, from, to: readPeople([raw.to, raw.cc].map(value => line(value, 5000)).filter(Boolean).join(", ")),
    subject: line(raw.subject, 300), text: text(raw.text, 20_000), files: (Array.isArray(raw.files) ? raw.files : []).slice(0, 30).map((file: unknown) => line(file, 200)).filter(Boolean) };
}

// Migration 022 (sending from Sales) is run by hand, later still. Until then a script's questions about sending get "nothing".
let outbox = false;
export const forgetOutboxStored = () => { outbox = false; };
export async function outboxStored(db: Db) {
  if (outbox) return true;
  const { rows: [row] } = await db.query("SELECT to_regclass('threadflo_hq.sales_outbox') IS NOT NULL AS found");
  return outbox = Boolean(row?.found);
}
/** How long a reply may stay "handed to the script" before HQ says it never heard back. It is never handed over twice. */
export const unconfirmedAfterMinutes = 10;

/**
 * Replies a founder pressed Send on in Sales, for the script of that founder's own mailbox (docs/architecture/hq-sales.md).
 * `outbox` hands over at most five waiting replies and marks each as handed over in the same statement, so none is
 * ever given out twice. `sent` and `failed` record what the script then did with one of its own.
 */
async function handleOutbox(db: Pool, mailbox: Mailbox, body: any): Promise<Record<string, unknown>> {
  if (!(await outboxStored(db))) return body.action === "outbox" ? { items: [] } : { ok: true };
  if (body.action === "outbox") {
    const { rows } = await db.query(`UPDATE threadflo_hq.sales_outbox SET state = 'sending', taken_at = clock_timestamp()
      WHERE id IN (SELECT id FROM threadflo_hq.sales_outbox WHERE mailbox = $1 AND state = 'queued' ORDER BY queued_at, id LIMIT 5 FOR UPDATE SKIP LOCKED)
      RETURNING id, gmail_thread, recipient, body, queued_at`, [mailbox.id]);
    return { items: rows.sort((a, b) => a.queued_at - b.queued_at).map(row => ({ id: row.id, thread: row.gmail_thread, to: row.recipient, text: row.body })) };
  }
  if (typeof body.id !== "string" || !uuid.test(body.id)) throw new MailError("invalid_command");
  await db.query("UPDATE threadflo_hq.sales_outbox SET state = $3, done_at = clock_timestamp() WHERE id = $1 AND mailbox = $2 AND state = 'sending'", [body.id, mailbox.id, body.action === "sent" ? "sent" : "failed"]);
  return { ok: true };
}

export async function handleMail(db: Pool, mailbox: Mailbox, body: any, now = Date.now()): Promise<Record<string, unknown>> {
  if (body?.action === "outbox" || body?.action === "sent" || body?.action === "failed") return handleOutbox(db, mailbox, body);
  if (body?.action === "sync") {
    const answer = await sync(db, mailbox, body);
    // A script made since 25 December 2026 asked Google for permission to send, and says so on every read.
    if (await outboxStored(db).catch(() => false)) await db.query("UPDATE threadflo_hq.mail_mailboxes SET can_send = $2 WHERE id = $1 AND can_send IS DISTINCT FROM $2", [mailbox.id, body.send === true]);
    return answer;
  }
  if (body?.action !== "thread") throw new MailError("invalid_command");
  if (!gmailId.test(String(body.thread)) || !historyId.test(String(body.history)) || !Array.isArray(body.messages) || body.messages.length > 100) throw new MailError("invalid_command");
  if (!mailbox.address) throw new MailError("sync_first", 409);
  const read = body.messages.map((raw: unknown) => readMessage(mailbox.id, raw, now)), messages = read.filter(Boolean) as NonNullable<ReturnType<typeof readMessage>>[];
  return transaction(db, async client => {
    // A mailbox that was disconnected a moment ago takes nothing more. The row stays locked until this ends.
    const { rows: [box] } = await client.query("SELECT id FROM threadflo_hq.mail_mailboxes WHERE id = $1 FOR UPDATE", [mailbox.id]);
    if (!box) throw new MailError("unauthorized", 401);
    const { rows: [{ count }] } = await client.query("SELECT count(*)::int AS count FROM threadflo_hq.mail_threads WHERE mailbox = $1 AND gmail_id <> $2", [mailbox.id, body.thread]);
    if (count >= maximumThreads) throw new MailError("too_many", 422);
    const { rows: [thread] } = await client.query(`INSERT INTO threadflo_hq.mail_threads (id, mailbox, gmail_id, history) VALUES ($1, $2, $3, $4)
      ON CONFLICT (mailbox, gmail_id) DO UPDATE SET history = excluded.history, missing_at = NULL RETURNING id`, [randomUUID(), mailbox.id, body.thread, body.history]);
    await client.query("DELETE FROM threadflo_hq.mail_copies WHERE thread = $1", [thread.id]);
    for (const message of messages) {
      // Sent from one founder's mailbox means ours, whichever copy came first.
      await client.query(`INSERT INTO threadflo_hq.mail_messages (id, sent_at, ours, sender, recipients, subject, body, attachments) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (id) DO UPDATE SET ours = mail_messages.ours OR excluded.ours`,
      [message.id, message.at, message.ours, JSON.stringify(message.from), JSON.stringify(message.to), message.subject, message.text, JSON.stringify(message.files)]);
      await client.query("INSERT INTO threadflo_hq.mail_copies (thread, message) VALUES ($1, $2) ON CONFLICT DO NOTHING", [thread.id, message.id]);
    }
    await dropOrphans(client);
    return { stored: messages.length, malformed: read.length - messages.length };
  });
}

async function sync(db: Pool, mailbox: Mailbox, body: any) {
  const address = line(body.address, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(address) || !["ok", "no_label"].includes(body.state)) throw new MailError("invalid_command");
  if (mailbox.address && mailbox.address !== address) throw new MailError("other_mailbox", 409);
  const threads = body.state === "ok" ? body.threads : [];
  if (!Array.isArray(threads) || threads.length > maximumThreads ||
    !threads.every(item => Array.isArray(item) && typeof item[0] === "string" && gmailId.test(item[0]) && typeof item[1] === "string" && historyId.test(item[1]))) throw new MailError("invalid_command");
  try {
    return await transaction(db, async client => {
      const { rowCount } = await client.query("UPDATE threadflo_hq.mail_mailboxes SET address = $2, seen_at = clock_timestamp(), problem = $3 WHERE id = $1 AND (address IS NULL OR address = $2)",
        [mailbox.id, address, body.state === "no_label" ? "no_label" : body.complete === true ? null : "too_many"]);
      if (!rowCount) throw new MailError("unauthorized", 401);
      if (body.state === "no_label") return { wanted: [] };
      const ids = threads.map(item => item[0]), histories = threads.map(item => item[1]);
      await client.query("UPDATE threadflo_hq.mail_threads SET missing_at = NULL WHERE mailbox = $1 AND missing_at IS NOT NULL AND gmail_id = ANY($2::text[])", [mailbox.id, ids]);
      // Only a complete list can say a label was removed, and only when a later complete list agrees.
      if (body.complete === true) {
        const { rowCount: gone } = await client.query("DELETE FROM threadflo_hq.mail_threads WHERE mailbox = $1 AND gmail_id <> ALL($2::text[]) AND missing_at < clock_timestamp() - interval '5 minutes'", [mailbox.id, ids]);
        await client.query("UPDATE threadflo_hq.mail_threads SET missing_at = clock_timestamp() WHERE mailbox = $1 AND missing_at IS NULL AND gmail_id <> ALL($2::text[])", [mailbox.id, ids]);
        if (gone) await dropOrphans(client);
      }
      const { rows } = await client.query<{ id: string }>(`SELECT n.id FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS n (id, history, place)
        LEFT JOIN threadflo_hq.mail_threads t ON t.mailbox = $1 AND t.gmail_id = n.id WHERE t.id IS NULL OR t.history <> n.history ORDER BY n.place LIMIT $4`, [mailbox.id, ids, histories, wantedAtOnce]);
      return { wanted: rows.map(row => row.id) };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new MailError("already_connected", 409);
    throw error;
  }
}

// ------------------------------------------------------------------ The founders

async function mailboxes(db: Db, viewer: string): Promise<MailboxView[]> {
  const { rows } = await db.query(`SELECT m.id, m.owner, m.owner_label, m.address, m.seen_at, m.problem, (SELECT count(*)::int FROM threadflo_hq.mail_threads t WHERE t.mailbox = m.id) AS conversations, coalesce((to_jsonb(m)->>'can_send')::boolean, false) AS can_send
    FROM threadflo_hq.mail_mailboxes m ORDER BY m.created_at, m.id`);
  return rows.map(row => ({ id: row.id, label: row.owner_label, mine: row.owner === viewer, address: row.address, seenAt: row.seen_at?.toISOString() ?? null, problem: row.problem, conversations: row.conversations, canSend: row.can_send }));
}

export type GmailConnection = Omit<MailView, "conversations">;
/** For the Connections page. Never fails it. */
export async function gmailConnection(db: Db, viewer: string): Promise<GmailConnection> {
  try { return await mailStored(db) ? { state: "ready", mailboxes: await mailboxes(db, viewer) } : { state: "unstored", mailboxes: [] }; }
  catch { return { state: "unavailable", mailboxes: [] }; }
}

export async function mailView(db: Db, viewer: string): Promise<MailView> {
  if (!(await mailStored(db))) return { state: "unstored", mailboxes: [], conversations: [] };
  const boxes = await mailboxes(db, viewer);
  const { rows } = await db.query(`SELECT c.thread, t.mailbox, c.message, m.sent_at, m.ours, m.sender, m.recipients, m.subject
    FROM threadflo_hq.mail_copies c JOIN threadflo_hq.mail_threads t ON t.id = c.thread JOIN threadflo_hq.mail_messages m ON m.id = c.message`);
  const heads: Head[] = rows.map(row => ({ thread: row.thread, mailbox: row.mailbox, message: row.message, at: row.sent_at.toISOString(), ours: row.ours, from: row.sender, to: row.recipients, subject: row.subject }));
  return { state: "ready", mailboxes: boxes, conversations: conversations(heads, boxes.flatMap(box => box.address ?? [])) };
}

export async function mailMessages(db: Db, threads: string[]): Promise<MailMessage[]> {
  if (!threads.length || threads.length > 10 || !threads.every(id => uuid.test(id))) throw new MailError("invalid_command");
  if (!(await mailStored(db))) throw new MailError("mail_unstored", 409);
  const { rows } = await db.query(`SELECT * FROM (SELECT * FROM threadflo_hq.mail_messages WHERE id IN (SELECT message FROM threadflo_hq.mail_copies WHERE thread = ANY($1::uuid[]))
    ORDER BY sent_at DESC, id LIMIT 100) newest ORDER BY sent_at, id`, [threads]);
  return rows.map(row => ({ id: row.id, at: row.sent_at.toISOString(), ours: row.ours, from: row.sender, to: row.recipients, subject: row.subject, text: row.body, files: row.attachments }));
}

/** A new mailbox, or a new key for one the founder owns. The key is returned once and only its hash is kept. */
export async function connectMailbox(db: Pool, founder: { id: string; label: string | null }, mailbox?: unknown) {
  if (!(await mailStored(db))) throw new MailError("mail_unstored", 409);
  const key = "tfgm_" + randomBytes(32).toString("base64url");
  await transaction(db, async client => {
    if (mailbox !== undefined) {
      if (typeof mailbox !== "string" || !uuid.test(mailbox)) throw new MailError("invalid_command");
      const { rowCount } = await client.query("UPDATE threadflo_hq.mail_mailboxes SET key_hash = $3 WHERE id = $1 AND owner = $2", [mailbox, founder.id, keyHash(key)]);
      if (!rowCount) throw new MailError("unknown_mailbox", 404);
      return;
    }
    const { rows: [{ count }] } = await client.query("SELECT count(*)::int AS count FROM threadflo_hq.mail_mailboxes WHERE owner = $1", [founder.id]);
    if (count >= maximumMailboxes) throw new MailError("too_many_mailboxes", 409);
    await client.query("INSERT INTO threadflo_hq.mail_mailboxes (id, owner, owner_label, key_hash) VALUES ($1, $2, $3, $4)", [randomUUID(), founder.id, founder.label, keyHash(key)]);
  });
  return key;
}

/** Ends the key and deletes the mailbox's emails. An email another founder also labelled stays with theirs. */
export async function disconnectMailbox(db: Pool, founder: string, mailbox: unknown) {
  if (typeof mailbox !== "string" || !uuid.test(mailbox)) throw new MailError("invalid_command");
  if (!(await mailStored(db))) throw new MailError("mail_unstored", 409);
  await transaction(db, async client => {
    const { rowCount } = await client.query("DELETE FROM threadflo_hq.mail_mailboxes WHERE id = $1 AND owner = $2", [mailbox, founder]);
    if (!rowCount) throw new MailError("unknown_mailbox", 404);
    await dropOrphans(client);
  });
}
