import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { outboxStored, unconfirmedAfterMinutes } from "@/lib/hq-mail/store";
import type { MailHead } from "@/lib/hq-mail/view";
import { looksSecret } from "@/lib/living-map/hq-logistics-view";
import { mailFor, readDraft, SalesError, type MailSend, type OutboxItem, type Person } from "./view";

/**
 * Sending an email reply from Sales (migration 022, docs/architecture/hq-sales.md). HQ holds no Google sign-in and
 * sends nothing itself: a founder's reply waits here until the script in that founder's own Google account collects
 * it, within a minute, and sends it from their mailbox. One press is one email: the page's key makes a second press
 * the same row, and a row is handed to the script once. Every row is kept as the record of who sent what.
 */

type Db = Pick<Pool, "query">;
type Founder = { id: string; label: string | null };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The founder's own copy of the newest conversation with this person, and whether its mailbox's script can send. */
async function ownThread(db: Db, founder: string, head: MailHead | undefined) {
  if (!head) return null;
  const { rows: [row] } = await db.query<{ mailbox: string; gmail_id: string; can_send: boolean }>(`SELECT m.id AS mailbox, t.gmail_id, m.can_send FROM threadflo_hq.mail_threads t
    JOIN threadflo_hq.mail_mailboxes m ON m.id = t.mailbox WHERE t.id = ANY($1::uuid[]) AND m.owner = $2 ORDER BY m.can_send DESC, m.created_at LIMIT 1`, [head.threads.slice(0, 10), founder]);
  return row ?? null;
}

const item = (row: Record<string, any>, now: number): OutboxItem => {
  const lost = row.state === "sending" && now - new Date(row.taken_at).getTime() > unconfirmedAfterMinutes * 60_000;
  return { id: row.id, text: row.body, by: row.founder_label ?? null, mine: row.mine, state: lost ? "unconfirmed" : row.state, at: new Date(row.done_at ?? row.taken_at ?? row.queued_at).toISOString() };
};

/** Whether this founder can send to this person from HQ, why not, and the last few replies sent or waiting. Never throws. */
export async function mailSend(db: Db, founder: Founder, person: Person, heads: MailHead[], now = Date.now()): Promise<MailSend> {
  try {
    if (!(await outboxStored(db))) return { can: false, why: "unstored", outbox: [] };
    const { rows } = await db.query(`SELECT id, body, founder_label, founder = $2 AS mine, state, queued_at, taken_at, done_at FROM threadflo_hq.sales_outbox
      WHERE person = $1 AND state <> 'cancelled' ORDER BY queued_at DESC LIMIT 5`, [person.id, founder.id]);
    const outbox = rows.map(row => item(row, now)).reverse();
    const thread = await ownThread(db, founder.id, mailFor(person.email, heads)[0]);
    return { can: Boolean(thread?.can_send), why: !thread ? "no_thread" : thread.can_send ? null : "old_script", outbox };
  } catch { return { can: false, why: "unavailable", outbox: [] }; }
}

/** A founder presses Send: the reply waits for their script. The draft it came from is cleared. */
export async function queueReply(db: Db, founder: Founder, person: Person, input: Record<string, unknown>, heads: MailHead[]) {
  if (typeof input.key !== "string" || !uuid.test(input.key)) throw new SalesError("invalid_command");
  const text = readDraft(input.text).trim();
  if (!text) throw new SalesError("invalid_draft");
  // An email leaves HQ for good: one that carries something like a password or a key is refused.
  if (looksSecret(text)) throw new SalesError("private_text");
  if (!person.email) throw new SalesError("no_chat", 409);
  if (!(await outboxStored(db).catch(() => false))) throw new SalesError("send_unstored", 409);
  const thread = await ownThread(db, founder.id, mailFor(person.email, heads)[0]);
  if (!thread) throw new SalesError("send_no_thread", 409);
  if (!thread.can_send) throw new SalesError("send_old_script", 409);
  const { rows: [waiting] } = await db.query(`SELECT count(*)::int AS n FROM threadflo_hq.sales_outbox WHERE founder = $1 AND state IN ('queued', 'sending') AND queued_at > clock_timestamp() - interval '1 hour'`, [founder.id]);
  if (waiting.n >= 20) throw new SalesError("send_too_many", 429);
  const { rowCount } = await db.query(`INSERT INTO threadflo_hq.sales_outbox (id, key, founder, founder_label, person, mailbox, gmail_thread, recipient, body)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (founder, key) DO NOTHING`, [randomUUID(), input.key, founder.id, founder.label, person.id, thread.mailbox, thread.gmail_id, person.email, text]);
  if (rowCount) await db.query(`DELETE FROM threadflo_hq.sales_drafts WHERE person = $1 AND channel = 'gmail' AND founder = $2`, [person.id, founder.id]);
  return { ok: true, again: !rowCount };
}

/** Takes a reply back, only while it still waits: once the script has it, it may already be sent. */
export async function cancelReply(db: Db, founder: Founder, id: unknown) {
  if (typeof id !== "string" || !uuid.test(id)) throw new SalesError("invalid_command");
  if (!(await outboxStored(db).catch(() => false))) throw new SalesError("send_unstored", 409);
  const { rowCount } = await db.query(`UPDATE threadflo_hq.sales_outbox SET state = 'cancelled', done_at = clock_timestamp() WHERE id = $1 AND founder = $2 AND state = 'queued'`, [id, founder.id]);
  if (!rowCount) throw new SalesError("send_gone", 409);
  return { ok: true };
}
