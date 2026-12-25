import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { hqChatClients, type HqChatClient } from "@/lib/observability/hosted-hq-chat-config";
import type { ChatCaller } from "./hq-chat-oauth";
import type { ChatRecapView } from "./hq-chat-view";

/**
 * Recaps chats save of themselves (docs/architecture/hq-chat-connector.md, "Saved chats"), so one chat can find what
 * another settled, in Claude or ChatGPT. Private to the founder who saved it unless they share it. Migration 013.
 */
type Db = Pick<Pool, "query">;
type Row = { id: string; title: string; recap: string; shared: boolean; author: string; label: string | null; client: HqChatClient; updated: Date };
const columns = "r.id::text AS id, r.title, r.recap, r.shared, r.author::text AS author, r.author_label AS label, c.client, r.updated_at AS updated";
const visible = "threadflo_hq.chat_recaps r JOIN threadflo_hq.chat_connections c ON c.id=r.connection WHERE r.deleted_at IS NULL AND (r.author=$1 OR r.shared)";
const view = (row: Row, founder: string): ChatRecapView => ({ id: row.id, title: row.title, recap: row.recap, app: hqChatClients[row.client]?.name ?? "A chat", label: row.label,
  mine: row.author === founder, shared: row.shared, updatedAt: row.updated.toISOString() });

/** The newest recaps this founder may read. */
export async function recapsFor(db: Db, founder: string, limit = 300) {
  const { rows } = await db.query<Row>(`SELECT ${columns} FROM ${visible} ORDER BY r.updated_at DESC LIMIT $2`, [founder, limit]);
  return rows.map(row => view(row, founder));
}
export async function recapOf(db: Db, founder: string, id: string) {
  const { rows: [row] } = await db.query<Row>(`SELECT ${columns} FROM ${visible} AND r.id=$2`, [founder, id]);
  return row ? view(row, founder) : null;
}
/** Saves, or replaces what this chat saved under the same key. Null when a founder deleted it in HQ: it does not come back. */
export async function saveRecap(db: Db, caller: ChatCaller, input: { key: string; title: string; recap: string; shared: boolean }) {
  const { rows: [row] } = await db.query<{ id: string; fresh: boolean }>(`INSERT INTO threadflo_hq.chat_recaps AS r (id, connection, author, author_label, key, title, recap, shared)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (author, key) DO UPDATE SET connection=excluded.connection, title=excluded.title, recap=excluded.recap, shared=excluded.shared,
      updated_at=clock_timestamp() WHERE r.deleted_at IS NULL RETURNING r.id::text AS id, r.id=$1 AS fresh`,
    [randomUUID(), caller.connection, caller.founder, caller.label, input.key, input.title, input.recap, input.shared]);
  return row ?? null;
}
/** Only the founder who saved it. The text itself is emptied, not just hidden. */
export async function deleteRecap(db: Db, founder: string, id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return false;
  return Boolean((await db.query(`UPDATE threadflo_hq.chat_recaps SET deleted_at=clock_timestamp(), updated_at=clock_timestamp(), title='Deleted', recap='Deleted', shared=false
    WHERE id=$1 AND author=$2 AND deleted_at IS NULL`, [id, founder])).rowCount);
}
