import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { looksSecret } from "./hq-logistics-view";
import { readHow, type TodoHow } from "./hq-todo-how-view";
import { mainChange, readTodoEdit, TodoError, todoDue, todoId, todoOwner, todoSince, todoText, type TodoChange, type TodosView,
  type TodoView } from "./hq-todos-view";

/**
 * To-do storage (migration 008, docs/architecture/hq-today.md). One table whatever the source. Every founder reads and
 * changes every to-do; each row records who last changed it and what. Deleting hides a row and keeps it. Nothing here
 * logs what a founder typed: a refusal is reported by its code only.
 */

type Json = Record<string, unknown>;
type Db = Pick<Pool, "query">;
const unstored = (error: unknown) => ["42P01", "42501", "3F000", "42703"].includes(String((error as { code?: unknown })?.code));
const stamp = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

// Migration 008 is applied by hand, some time after this code. Until it is seen once, each use first asks whether the
// tables exist, so a page load never puts an error in the database log. The first time they are seen, the to-do notes
// already sent from Slack are copied in once (a note's to-do is unique, so copying again adds nothing).
let stored = false;
let filled: Promise<void> | null = null;
export async function todosStored(db: Db) {
  if (stored) return true;
  const { rows: [row] } = await db.query(`SELECT to_regclass('threadflo_hq.todos') IS NOT NULL AND to_regclass('threadflo_hq.todo_founders') IS NOT NULL AS found`);
  if (!row?.found) return false;
  stored = true;
  filled ??= backfillNoteTodos(db).then(() => undefined, error => {
    filled = null;
    console.error("[hq-todos] backfill", (error as { code?: unknown })?.code ?? "unknown");
  });
  await filled;
  return true;
}
/** For tests that drop and re-create the tables. */
export const forgetTodosStored = () => { stored = false; filled = null; how = false; groups = false; };

// Migration 024, asked for the same way: until it is applied a to-do is a line and a tick box, as before.
let how = false;
/** Whether a to-do can hold steps and answers. */
export async function howStored(db: Db) {
  how ||= Boolean((await db.query("SELECT to_regclass('threadflo_hq.todo_how') IS NOT NULL AS found")).rows[0]?.found);
  return how;
}

// Migration 025, the same way: until it is applied the lists have no groups.
let groups = false;
/** Whether a to-do can be in a group and say what done looks like. */
export async function groupsStored(db: Db) {
  groups ||= Boolean((await db.query("SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('threadflo_hq.todo_how') AND attname='topic' AND NOT attisdropped) AS found")).rows[0]?.found);
  return groups;
}

const has = async (db: Db, table: string) => Boolean((await db.query("SELECT to_regclass($1) IS NOT NULL AS found", [table])).rows[0]?.found);
const nextPosition = `(SELECT coalesce(max(position), 0) + 1 FROM threadflo_hq.todos WHERE owner=$2 AND deleted_at IS NULL)`;

type NoteRow = { id: string; summary: string; owner: string | null; author_label: string | null; due: string | null; status: string;
  created_at: Date; updated_at: Date };
const noteColumns = `id::text AS id, summary, owner, author_label, to_char(due, 'YYYY-MM-DD') AS due, status, created_at, updated_at`;
/** The words of a to-do whose Slack message looks like it holds a secret. */
export const withheldTodo = "A to-do from Slack. Open it in Slack to read it.";
/** A to-do note becomes a to-do for its owner, or for whoever sent it when it names nobody. Its words are screened again. */
const noteTodo = (note: NoteRow) => ({ owner: note.owner ?? note.author_label,
  text: looksSecret(note.summary) ? withheldTodo : note.summary.slice(0, 200) });

async function insertNoteTodo(db: Db, note: NoteRow, { refresh }: { refresh: boolean }) {
  const { owner, text } = noteTodo(note);
  if (!owner) return false;
  const done = note.status === "done";
  // A founder's own change in HQ always wins: HQ only rewrites a to-do nobody has touched.
  const { rowCount } = await db.query(`INSERT INTO threadflo_hq.todos(id, owner, text, due, position, status, source, source_ref, created_label, created_at, done_at)
    VALUES ($1, $2, $3, $4::date, ${nextPosition}, $5, 'slack', $6, $7, $8, $9)
    ON CONFLICT (source, source_ref) DO ${refresh ? `UPDATE SET owner=excluded.owner, text=excluded.text, due=excluded.due,
      position=CASE WHEN threadflo_hq.todos.owner=excluded.owner THEN threadflo_hq.todos.position ELSE excluded.position END
      WHERE threadflo_hq.todos.updated_by IS NULL AND threadflo_hq.todos.deleted_at IS NULL` : "NOTHING"}`,
    [randomUUID(), owner, text, note.due, done ? "done" : "open", note.id, note.author_label, note.created_at, done ? note.updated_at : null]);
  return Boolean(rowCount);
}

/** Every to-do note already sent from Slack, once. Notes sent later are copied as HQ reads them (`todoFromNote`). */
export async function backfillNoteTodos(db: Db) {
  if (!(await has(db, "threadflo_hq.slack_notes"))) return 0;
  const { rows } = await db.query<NoteRow>(`SELECT ${noteColumns} FROM threadflo_hq.slack_notes WHERE kind='todo' AND deleted_at IS NULL
    ORDER BY created_at LIMIT 1000`);
  let made = 0;
  for (const note of rows) made += Number(await insertNoteTodo(db, note, { refresh: false }));
  return made;
}

/**
 * After HQ has read a to-do note sent from Slack: the to-do for it, once. Reading the note again rewrites the to-do only
 * while no founder has changed it in HQ. Changing the to-do never rewrites the note. Does nothing before migration 008.
 */
export async function todoFromNote(db: Db, noteId: string) {
  if (!(await todosStored(db))) return false;
  const { rows: [note] } = await db.query<NoteRow>(`SELECT ${noteColumns} FROM threadflo_hq.slack_notes WHERE id=$1 AND kind='todo' AND deleted_at IS NULL`, [noteId]);
  return note ? insertNoteTodo(db, note, { refresh: true }) : false;
}

/** Which founder label a verified founder is. Written only when it changes. */
export async function recordFounder(db: Db, founder: string, label: string) {
  await db.query(`INSERT INTO threadflo_hq.todo_founders(founder, label) VALUES ($1, $2)
    ON CONFLICT (founder) DO UPDATE SET label=excluded.label, seen_at=clock_timestamp() WHERE threadflo_hq.todo_founders.label <> excluded.label`, [founder, label]);
}

// A job's to-do as HQ wrote it, before its pull request was opened and with no founder's change.
const untouchedReview = "t.updated_by IS NULL AND t.deleted_at IS NULL AND t.text LIKE 'Review the result of %'";

/** The to-do of a to-do a founder added from a Claude chat, in the same transaction as the chat's note (migration 011). */
export async function insertChatTodo(db: Db, founder: { id: string; label: string | null }, todo: { note: string; owner: string; text: string; due: string | null }) {
  const id = randomUUID();
  await db.query(`INSERT INTO threadflo_hq.todos(id, owner, text, due, position, source, source_ref, created_by, created_label)
    VALUES ($1, $2, $3, $4::date, ${nextPosition}, 'chat', $5, $6, $7)`, [id, todo.owner, todo.text, todo.due, todo.note, founder.id, founder.label]);
  return id;
}

const jobKinds = new Set(["assess", "steward", "note", "part"]);
/**
 * "Review the result of …" for the founder who queued a job, once, when its result, verdict or report is ready. Only
 * jobs finished in the last fourteen days, so turning this on never floods a list. The founder must be known to HQ
 * (they opened HQ once since 008). A job only some founders can read (a session's handoff) is not named.
 * A job that opened a draft pull request says "Review the draft pull request for …" instead: a job whose pull request is
 * still due waits up to an hour for it, and one opened later rewrites its to-do while no founder has changed it.
 * A job HQ started by itself (hq-improve.md) makes no to-do, unless its pull request was left to a founder.
 */
export async function syncJobTodos(db: Db, title: (objective: unknown) => string | null) {
  if (!(await has(db, "threadflo_hq.worker_jobs"))) return 0;
  const { rows } = await db.query<{ goal: string; objective: unknown; kind: string | null; label: string; opened: boolean }>(`SELECT j.goal::text AS goal,
      j.packet->'spec'->>'objective' AS objective, j.packet->>'kind' AS kind, f.label,
      coalesce(j.candidate->'delivery'->>'state', '')='opened' AS opened
    FROM threadflo_hq.worker_jobs j JOIN threadflo_hq.todo_founders f ON f.founder=j.queued_by
    WHERE j.state IN ('candidate_ready', 'awaiting_delivery') AND j.updated_at > clock_timestamp() - interval '14 days'
      AND NOT (coalesce(j.candidate->'delivery'->>'state', '') IN ('planned', 'opening') AND j.updated_at > clock_timestamp() - interval '1 hour')
      AND (j.packet->'improve' IS NULL OR (j.candidate->'ship'->>'state'='ready' AND j.candidate->'ship'->'own'->>'state'='leave'))
      AND NOT EXISTS (SELECT 1 FROM threadflo_hq.todos t WHERE t.source='job' AND t.source_ref=j.goal::text
        AND NOT (coalesce(j.candidate->'delivery'->>'state', '')='opened' AND ${untouchedReview}))
    ORDER BY j.updated_at LIMIT 20`);
  let made = 0;
  for (const job of rows) {
    const named = job.kind && jobKinds.has(job.kind) ? title(job.objective) : null;
    const text = (job.opened ? "Review the draft pull request for " : "Review the result of ") + (named && !looksSecret(named) ? `“${named}”` : "a session job");
    const { rowCount } = await db.query(`INSERT INTO threadflo_hq.todos(id, owner, text, position, source, source_ref, created_label)
      VALUES ($1, $2, $3, ${nextPosition}, 'job', $4, $2) ON CONFLICT (source, source_ref) DO UPDATE SET text=excluded.text, updated_at=clock_timestamp()
      WHERE $5 AND ${untouchedReview.replaceAll("t.", "threadflo_hq.todos.")}`, [randomUUID(), job.label, text.slice(0, 200), job.goal, job.opened]);
    made += rowCount ?? 0;
  }
  return made;
}

type Row = { id: string; owner: string; text: string; due: string | null; position: number; status: "open" | "done"; source: TodoView["source"];
  source_ref: string | null; permalink: string | null; created_by: string | null; created_label: string | null; created_at: string; updated_by: string | null;
  updated_label: string | null; last_change: TodoChange | null; updated_at: string; done_at: string | null; how: TodoHow | null };
const view = (row: Row): TodoView => ({ id: row.id, owner: row.owner, text: row.text, due: row.due, position: Number(row.position), status: row.status,
  source: row.source, sourceRef: row.source_ref, permalink: row.permalink, createdBy: row.created_by, createdLabel: row.created_label, createdAt: row.created_at,
  updatedBy: row.updated_by, updatedLabel: row.updated_label, lastChange: row.last_change, updatedAt: row.updated_at, doneAt: row.done_at, how: readHow(row.how) });

const todoSelect = (notes: boolean, steps: boolean, grouped: boolean) => `SELECT t.id::text AS id, t.owner, t.text, to_char(t.due, 'YYYY-MM-DD') AS due, t.position, t.status, t.source,
    t.source_ref, ${notes ? "n.permalink" : "NULL::text AS permalink"}, t.created_by::text AS created_by, t.created_label, ${stamp("t.created_at")} AS created_at,
    t.updated_by::text AS updated_by, t.updated_label, t.last_change, ${stamp("t.updated_at")} AS updated_at,
    CASE WHEN t.done_at IS NOT NULL THEN ${stamp("t.done_at")} END AS done_at,
    ${steps ? `CASE WHEN h.todo IS NOT NULL THEN jsonb_build_object('ask', h.ask, 'steps', h.steps, 'suggested', h.suggested, 'answer', h.answer, 'answeredLabel', h.answered_label,
      'answeredAt', ${stamp("h.answered_at")}, 'seen', h.seen_at IS NOT NULL, 'parent', h.parent::text,${grouped ? " 'topic', h.topic, 'doneWhen', h.done_when," : ""}
      'writing', h.ask='steps' AND h.steps='[]'::jsonb AND h.answer IS NULL AND coalesce(h.suggested_at > clock_timestamp() - interval '1 minute', false)) END` : "NULL::jsonb"} AS how
  FROM threadflo_hq.todos t ${steps ? "LEFT JOIN threadflo_hq.todo_how h ON h.todo=t.id" : ""} ${notes ? "LEFT JOIN threadflo_hq.slack_notes n ON t.source='slack' AND n.id::text=t.source_ref" : ""}
  WHERE t.deleted_at IS NULL AND (t.status='open' OR t.done_at > clock_timestamp() - interval '7 days'
    ${steps ? "OR (h.answered_at > clock_timestamp() - interval '60 days' AND (h.seen_at IS NULL OR EXISTS (SELECT 1 FROM threadflo_hq.todos p WHERE p.id=h.parent AND p.status='open' AND p.deleted_at IS NULL)))" : ""})
  ORDER BY t.owner, t.position, t.created_at LIMIT 500`;

/** The open to-dos only, for a connected chat: a plain read that records nobody and makes nothing. Null before 008. */
export async function openTodos(db: Db): Promise<TodoView[] | null> {
  if (!(await todosStored(db))) return null;
  const steps = await howStored(db);
  return (await db.query<Row>(todoSelect(false, steps, steps && await groupsStored(db)))).rows.map(view).filter(todo => todo.status === "open");
}

/**
 * What Today's to-do lists show: open to-dos and those done in the last seven days. Never throws: the rest of Today
 * must load whatever the database says. Records which founder label the viewer is, and adds the to-dos of finished jobs.
 */
export async function todosView(db: Pool | null, { people, viewer, today, jobTitle, suggests = false }: { people: string[]; viewer: { id: string; label: string | null };
  today: string; jobTitle: (objective: unknown) => string | null; suggests?: boolean }): Promise<TodosView> {
  const empty = { people, viewer, today, todos: [], steps: false, suggests: false, groups: false };
  if (!db) return { state: "unavailable", ...empty };
  try {
    if (!(await todosStored(db))) return { state: "unstored", ...empty };
    if (viewer.label) await recordFounder(db, viewer.id, viewer.label);
    await syncJobTodos(db, jobTitle);
    const steps = await howStored(db), grouped = steps && await groupsStored(db);
    const { rows } = await db.query<Row>(todoSelect(await has(db, "threadflo_hq.slack_notes"), steps, grouped));
    return { state: "ready", ...empty, steps, suggests: steps && suggests, groups: grouped, todos: rows.map(view) };
  } catch (error) {
    console.error("[hq-todos] view", (error as { code?: unknown })?.code ?? "unknown");
    return { state: unstored(error) ? "unstored" : "unavailable", ...empty };
  }
}

/** A founder adds a to-do to any founder's list, at the bottom. */
export async function addTodo(db: Db, founder: { id: string; label: string | null }, input: Json, people: readonly string[]) {
  const text = todoText(input.text);
  const owner = todoOwner(input.owner, people);
  const due = todoDue(input.due ?? null);
  if (!(await todosStored(db).catch(() => false))) throw new TodoError("todos_unstored");
  const id = randomUUID();
  await db.query(`INSERT INTO threadflo_hq.todos(id, owner, text, due, position, source, created_by, created_label)
    VALUES ($1, $2, $3, $4::date, ${nextPosition}, 'hq', $5, $6)`, [id, owner, text, due, founder.id, founder.label]);
  return { ok: true, id };
}

/**
 * A founder changes a to-do on either list: its words, owner, due date, place in the list, or done. `since` is the
 * `updatedAt` they were shown: a change made on an older copy is refused with `entry_changed`, so one founder never
 * silently overwrites the other.
 */
export async function editTodo(db: Db, founder: { id: string; label: string | null }, input: Json, people: readonly string[]) {
  const id = todoId(input.id);
  const since = todoSince(input.since);
  const edit = readTodoEdit(input, people);
  if (!(await todosStored(db).catch(() => false))) throw new TodoError("todos_unstored");
  const { rows: [before] } = await db.query<{ status: "open" | "done"; owner: string }>(`SELECT status, owner FROM threadflo_hq.todos WHERE id=$1 AND deleted_at IS NULL`, [id]);
  if (!before) throw new TodoError("unknown_entry");
  const values: unknown[] = [id, founder.id, founder.label, mainChange(edit, before), since];
  const sets: string[] = [];
  const set = (column: string, value: unknown, cast = "") => { values.push(value); sets.push(`${column}=$${values.length}${cast}`); };
  if (edit.text !== undefined) set("text", edit.text);
  if (edit.owner !== undefined) set("owner", edit.owner);
  if ("due" in edit) set("due", edit.due, "::date");
  if (edit.position !== undefined) set("position", edit.position);
  else if (edit.owner !== undefined && edit.owner !== before.owner) {
    // Moved to the other list without a place: it goes to the bottom of that list.
    values.push(edit.owner);
    sets.push(`position=(SELECT coalesce(max(position), 0) + 1 FROM threadflo_hq.todos WHERE owner=$${values.length} AND deleted_at IS NULL)`);
  }
  if (edit.status !== undefined) {
    set("status", edit.status);
    sets.push(`done_at=CASE WHEN $${values.length}='done' THEN coalesce(done_at, clock_timestamp()) END`);
  }
  const { rowCount } = await db.query(`UPDATE threadflo_hq.todos SET ${sets.join(", ")}, updated_by=$2, updated_label=$3, last_change=$4,
      updated_at=clock_timestamp() WHERE id=$1 AND deleted_at IS NULL AND updated_at=$5::timestamptz`, values);
  if (!rowCount) throw await missingOrChanged(db, id);
  return { ok: true, id };
}

/** Deleting is soft: the to-do leaves both lists and stays in the database with who deleted it. */
export async function deleteTodo(db: Db, founder: { id: string; label: string | null }, input: Json) {
  const id = todoId(input.id);
  const since = todoSince(input.since);
  if (!(await todosStored(db).catch(() => false))) throw new TodoError("todos_unstored");
  const { rowCount } = await db.query(`UPDATE threadflo_hq.todos SET deleted_at=clock_timestamp(), deleted_by=$2, updated_by=$2, updated_label=$3,
      updated_at=clock_timestamp() WHERE id=$1 AND deleted_at IS NULL AND updated_at=$4::timestamptz`, [id, founder.id, founder.label, since]);
  if (!rowCount) throw await missingOrChanged(db, id);
  return { ok: true };
}

async function missingOrChanged(db: Db, id: string) {
  const { rowCount } = await db.query("SELECT 1 FROM threadflo_hq.todos WHERE id=$1 AND deleted_at IS NULL", [id]);
  return new TodoError(rowCount ? "entry_changed" : "unknown_entry");
}

/** HTTP status for a refusal. */
export const todoStatus = (code: TodoError["code"]) =>
  ({ invalid_command: 400, private_text: 400, bad_link: 400, unknown_entry: 404, todos_unstored: 503, how_unstored: 503, groups_unstored: 503, suggest_unset: 503, suggest_failed: 502, suggest_limit: 429, entry_changed: 409 })[code];
