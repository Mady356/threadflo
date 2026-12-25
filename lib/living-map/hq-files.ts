import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { StorageFailure, type FilesStorage } from "./hq-files-storage";
import { FilesError, fileLimits, objectPath, readFileFields, readNewFile, setupProblem, type FileCategory, type FileSource, type FileView, type FilesView, type NewFile } from "./hq-files-view";

/**
 * HQ's files (migration 018, docs/architecture/hq-files.md). Every founder sees, opens, edits and deletes every file;
 * each row records who added it and who last changed it. The bytes are in the private bucket (hq-files-storage.ts) and
 * never pass through this code for a file added in HQ: the browser sends them straight to a signed address, and HQ
 * lists the file only after it has seen it arrive at the size it was told. Nothing here logs a name, a title or an
 * address: a refusal is reported by its code only.
 */

type Json = Record<string, unknown>;
type Db = Pick<Pool, "query">;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const unstored = (error: unknown) => ["42P01", "42501", "3F000", "42703"].includes(String((error as { code?: unknown })?.code));

// Migration 018 is applied by hand, some time after this code. Until it is seen once, each use first asks whether the
// table exists, so a page load never puts an error in the database log.
let stored = false;
export async function filesStored(db: Db) {
  if (stored) return true;
  stored = Boolean((await db.query("SELECT to_regclass('threadflo_hq.files') IS NOT NULL AS found")).rows[0]?.found);
  return stored;
}
// Migration 019 (files from chats) is applied by hand too, after this code. Asked the same quiet way: the page and
// Slack never name its column, so they work with or without it.
let fromChats = false;
export async function filesFromChatsStored(db: Db) {
  if (fromChats) return true;
  fromChats = Boolean((await db.query(`SELECT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema='threadflo_hq' AND table_name='files' AND column_name='chat_key') AS found`)).rows[0]?.found);
  return fromChats;
}
/** For tests that drop and re-create the table. */
export const forgetFilesStored = () => { stored = false; fromChats = false; };

const stamp = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ${column}`;
const columns = `id, category, title, note, component, name, mime, bytes::text AS bytes, source, slack_permalink, created_by, ${stamp("created_at")},
  updated_by, ${stamp("updated_at")}`;
type Row = Record<string, unknown>;
const view = (row: Row): FileView => ({ id: row.id as string, category: row.category as FileCategory, title: row.title as string, note: (row.note as string | null) ?? null,
  component: (row.component as string | null) ?? null, name: row.name as string, mime: row.mime as string, bytes: Number(row.bytes), source: row.source as FileSource,
  slackPermalink: (row.slack_permalink as string | null) ?? null, createdBy: row.created_by as string, createdAt: row.created_at as string,
  updatedBy: row.updated_by as string, updatedAt: row.updated_at as string });

/**
 * The files Documents lists: stored ones that are not deleted, newest first. Never throws. `db` is null when the
 * database cannot be reached; `missing` names the storage settings that are absent (hq-files-storage.ts).
 */
export async function filesView(db: Db | null, missing: readonly string[]): Promise<FilesView> {
  if (!db) return { state: "unavailable", missing: [...missing], problem: "HQ can’t reach its database right now.", files: [] };
  try {
    if (!(await filesStored(db))) return { state: "unstored", missing: [...missing], problem: setupProblem({ stored: false, missing }), files: [] };
    const { rows } = await db.query<Row>(`SELECT ${columns} FROM threadflo_hq.files WHERE deleted_at IS NULL AND state='stored' ORDER BY created_at DESC, id LIMIT 500`);
    // Without the settings the list is still shown; nothing can be added, opened or deleted until they are back.
    return { state: missing.length ? "unset" : "ready", missing: [...missing], problem: setupProblem({ stored: true, missing }), files: rows.map(view) };
  } catch (error) {
    console.error("[hq-files] view", (error as { code?: unknown })?.code ?? "unknown");
    return unstored(error) ? { state: "unstored", missing: [...missing], problem: setupProblem({ stored: false, missing }), files: [] }
      : { state: "unavailable", missing: [...missing], problem: "HQ can’t reach its database right now.", files: [] };
  }
}

const idOf = (value: unknown) => { if (typeof value !== "string" || !uuid.test(value)) throw new FilesError("invalid_command"); return value; };
const sinceOf = (value: unknown) => {
  if (typeof value !== "string" || value.length > 40 || Number.isNaN(Date.parse(value))) throw new FilesError("invalid_command");
  return value;
};
async function ready(db: Db, storage: FilesStorage | null) {
  if (!(await filesStored(db).catch(() => false))) throw new FilesError("files_unstored");
  if (!storage) throw new FilesError("files_unset");
  return storage;
}
/** The storage's failure as a refusal. Its kind is logged; nothing it said is. */
async function reaching<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (error) {
    if (!(error instanceof StorageFailure)) throw error;
    console.error("[hq-files] storage", error.kind);
    throw new FilesError("storage_failed");
  }
}

/**
 * A founder is about to upload a file. HQ checks what they said about it, decides where it goes, remembers it as
 * pending and answers with an address that takes exactly that one upload. A `path` in the request is ignored.
 */
export async function startUpload(db: Db, storage: FilesStorage | null, founder: string, input: Json, items: ReadonlySet<string> | null = null, now = new Date()) {
  const file = readNewFile(input.fields, items);
  const bucket = await ready(db, storage);
  const id = randomUUID(), path = objectPath(file.category, id, file.name, now);
  const url = await reaching(() => bucket.signUpload(path));
  await db.query(`INSERT INTO threadflo_hq.files (id, category, title, note, component, name, mime, bytes, path, source, state, created_by, updated_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::bigint, $9, 'hq', 'pending', $10, $10)`, [id, file.category, file.title, file.note, file.component, file.name, file.mime, file.bytes, path, founder]);
  return { ok: true, id, upload: uploadTo(url, file.mime) };
}
// The browser, or a chat, sends the file itself, with the type HQ decided and without replacing anything.
const uploadTo = (url: string, mime: string) => ({ url, method: "PUT", headers: { "content-type": mime, "x-upsert": "false" } });

type ChatUpload = { id: string; again: boolean; mime: string } & ({ state: "pending"; upload: ReturnType<typeof uploadTo> } | { state: "arrived" } | { state: "stored" });
/**
 * A founder's connected chat is about to send a file (migration 019). The same checks, limits and place as an upload
 * from the page; the row says it came from a chat. `key` is the chat's own id for this file: the same key with the same
 * fields answers with the same pending upload and adds no second row, a key used for something else is refused. The
 * bytes never come here: the chat gets the signed address and sends them itself.
 */
export async function startChatUpload(db: Db, storage: FilesStorage | null, founder: string, key: string, input: Json, items: ReadonlySet<string> | null = null, now = new Date()): Promise<ChatUpload> {
  if (!uuid.test(founder) || !/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw new FilesError("invalid_command");
  const file = readNewFile(input.fields, items);
  if (!(await filesStored(db).catch(() => false))) throw new FilesError("files_unstored");
  if (!(await filesFromChatsStored(db).catch(() => false))) throw new FilesError("chats_unstored");
  if (!storage) throw new FilesError("files_unset");
  for (let attempt = 0; attempt < 2; attempt++) {
    const { rows: [saved] } = await db.query<Row>(`SELECT id, category, title, note, component, name, mime, bytes::text AS bytes, path, state, deleted_at IS NOT NULL AS deleted
      FROM threadflo_hq.files WHERE created_by=$1 AND chat_key=$2`, [founder, key]);
    if (saved) {
      // A key names one file for good: also one HQ refused or a founder deleted since.
      if (saved.deleted || !sameFile(saved, file)) throw new FilesError("key_used");
      const id = saved.id as string, path = saved.path as string;
      if (saved.state === "stored") return { id, again: true, mime: file.mime, state: "stored" };
      // The storage signs no second address for an object that is already there.
      if (await reaching(() => storage.info(path))) return { id, again: true, mime: file.mime, state: "arrived" };
      return { id, again: true, mime: file.mime, state: "pending", upload: uploadTo(await reaching(() => storage.signUpload(path)), file.mime) };
    }
    const id = randomUUID(), path = objectPath(file.category, id, file.name, now);
    const url = await reaching(() => storage.signUpload(path));
    const { rowCount } = await db.query(`INSERT INTO threadflo_hq.files (id, category, title, note, component, name, mime, bytes, path, source, chat_key, state, created_by, updated_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::bigint, $9, 'chat', $11, 'pending', $10, $10)
      ON CONFLICT (created_by, chat_key) WHERE chat_key IS NOT NULL DO NOTHING`, [id, file.category, file.title, file.note, file.component, file.name, file.mime, file.bytes, path, founder, key]);
    if (rowCount) return { id, again: false, mime: file.mime, state: "pending", upload: uploadTo(url, file.mime) };
    // The same call arrived twice at once and the other one won: answer from its row.
  }
  throw new FilesError("storage_failed");
}
const sameFile = (row: Row, file: NewFile) => row.category === file.category && row.title === file.title && (row.note ?? null) === file.note && (row.component ?? null) === file.component
  && row.name === file.name && row.mime === file.mime && Number(row.bytes) === file.bytes;

/** What a chat is told about a file it has just stored: its category and title. Null when it is not listed. */
export async function storedFile(db: Db, id: string) {
  const { rows: [row] } = await db.query<{ category: FileCategory; title: string }>("SELECT category, title FROM threadflo_hq.files WHERE id=$1 AND deleted_at IS NULL AND state='stored'", [idOf(id)]);
  return row ?? null;
}

/**
 * The browser says the upload is done. HQ looks for itself: the object must be there and exactly as large as the
 * founder said. Only then is the file listed. Anything else is removed from the bucket and refused.
 */
export async function finishUpload(db: Db, storage: FilesStorage | null, founder: string, input: Json) {
  const id = idOf(input.id);
  const bucket = await ready(db, storage);
  const { rows: [row] } = await db.query<{ path: string; bytes: string; state: string }>(`SELECT path, bytes::text AS bytes, state FROM threadflo_hq.files
    WHERE id=$1 AND created_by=$2 AND deleted_at IS NULL`, [id, founder]);
  if (!row) throw new FilesError("unknown_file");
  if (row.state === "stored") return { ok: true, id };
  const found = await reaching(() => bucket.info(row.path));
  if (!found) throw new FilesError("upload_missing");
  if (found.bytes !== Number(row.bytes) || found.bytes > fileLimits.bytes) {
    await bucket.remove(row.path).catch(() => undefined);
    await db.query("UPDATE threadflo_hq.files SET deleted_at=clock_timestamp(), deleted_by=$2, updated_by=$2, updated_at=clock_timestamp() WHERE id=$1 AND state='pending'", [id, founder]);
    throw new FilesError("size_mismatch");
  }
  await db.query("UPDATE threadflo_hq.files SET state='stored', updated_by=$2, updated_at=clock_timestamp() WHERE id=$1 AND state='pending' AND deleted_at IS NULL", [id, founder]);
  return { ok: true, id };
}

/** A link that downloads one stored file, for 60 seconds. */
export async function openFile(db: Db, storage: FilesStorage | null, input: Json) {
  const id = idOf(input.id);
  const bucket = await ready(db, storage);
  const { rows: [row] } = await db.query<{ path: string; name: string }>("SELECT path, name FROM threadflo_hq.files WHERE id=$1 AND deleted_at IS NULL AND state='stored'", [id]);
  if (!row) throw new FilesError("unknown_file");
  return { ok: true, url: await reaching(() => bucket.signDownload(row.path, row.name)), seconds: fileLimits.link };
}

async function missingOrChanged(db: Db, id: string) {
  const { rowCount } = await db.query("SELECT 1 FROM threadflo_hq.files WHERE id=$1 AND deleted_at IS NULL AND state='stored'", [id]);
  return new FilesError(rowCount ? "file_changed" : "unknown_file");
}

/**
 * A founder edits what HQ says about a file: its title, note, category or map item. With `since`, the `updatedAt` they
 * were shown: an edit made on an older copy is refused with `file_changed`. The bytes and their place do not change.
 */
export async function saveFile(db: Db, founder: string, input: Json, items: ReadonlySet<string> | null = null) {
  const id = idOf(input.id), since = sinceOf(input.since);
  const fields = readFileFields(input.fields, items);
  if (!(await filesStored(db).catch(() => false))) throw new FilesError("files_unstored");
  const { rowCount } = await db.query(`UPDATE threadflo_hq.files SET category=$3, title=$4, note=$5, component=$6, updated_by=$2, updated_at=clock_timestamp()
    WHERE id=$1 AND deleted_at IS NULL AND state='stored' AND updated_at=$7::timestamptz`, [id, founder, fields.category, fields.title, fields.note, fields.component, since]);
  if (!rowCount) throw await missingOrChanged(db, id);
  return { ok: true, id };
}

/**
 * Deleting removes the bytes from the bucket first, then hides the row (who deleted it and when stay in the database).
 * If the bytes cannot be removed nothing changes, so HQ never hides a file it still holds.
 */
export async function deleteFile(db: Db, storage: FilesStorage | null, founder: string, input: Json) {
  const id = idOf(input.id), since = sinceOf(input.since);
  const bucket = await ready(db, storage);
  const { rows: [row] } = await db.query<{ path: string }>(`SELECT path FROM threadflo_hq.files
    WHERE id=$1 AND deleted_at IS NULL AND state='stored' AND updated_at=$2::timestamptz`, [id, since]);
  if (!row) throw await missingOrChanged(db, id);
  await reaching(() => bucket.remove(row.path));
  // The bytes are gone, so the row is hidden whatever happened to it in the meantime.
  await db.query("UPDATE threadflo_hq.files SET deleted_at=clock_timestamp(), deleted_by=$2, updated_by=$2, updated_at=clock_timestamp() WHERE id=$1 AND deleted_at IS NULL", [id, founder]);
  return { ok: true };
}

// ------------------------------------------------------------------ A file from Slack (hq-files-slack.ts)

/** Whether this Slack file is already in HQ. */
export const slackFileKept = async (db: Db, slackFile: string) =>
  Boolean((await db.query("SELECT 1 FROM threadflo_hq.files WHERE slack_file=$1 AND deleted_at IS NULL", [slackFile])).rowCount);

export type SlackFileRow = { id: string; category: FileCategory; title: string; component: string | null; name: string; mime: string; bytes: number; sha256: string;
  path: string; slackFile: string; permalink: string; founder: string };
/** Records a file whose bytes are already in the bucket. False: this Slack file was stored in the meantime, so nothing was added. */
export async function insertSlackFile(db: Db, row: SlackFileRow) {
  const { rowCount } = await db.query(`INSERT INTO threadflo_hq.files (id, category, title, component, name, mime, bytes, sha256, path, source, slack_file, slack_permalink, state, created_by, updated_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8, $9, 'slack', $10, $11, 'stored', $12, $12)
    ON CONFLICT (slack_file) WHERE slack_file IS NOT NULL AND deleted_at IS NULL DO NOTHING`,
    [row.id, row.category, row.title, row.component, row.name, row.mime, row.bytes, row.sha256, row.path, row.slackFile, row.permalink, row.founder]);
  return Boolean(rowCount);
}

/** HTTP status for a refusal. */
export const filesStatus = (code: FilesError["code"]) =>
  code === "invalid_command" || code === "private_text" ? 400 : code === "too_big" ? 413 : code === "unknown_file" ? 404
    : code === "files_unstored" || code === "files_unset" || code === "chats_unstored" || code === "storage_failed" ? 503 : 409;
