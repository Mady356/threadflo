import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { emailAddress, isChannel, phoneDigits, readDraft, readKit, readPerson, SalesError, type Channel, type KitItem, type Person, type PersonFields } from "./view";

/**
 * Sales storage (supabase/hq/020_sales.sql, docs/architecture/hq-sales.md). Both founders read and edit the whole
 * sheet. Removing hides a row and keeps it. A draft belongs to the founder who typed it. Nothing here logs a value.
 */

type Db = Pick<Pool, "query">;
type Json = Record<string, unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idOf = (value: unknown) => { if (typeof value !== "string" || !uuid.test(value)) throw new SalesError("invalid_command"); return value; };
const stamp = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ${column}`;

// The migration is applied by hand, some time after this code. Until it is seen once, each use asks first.
let stored = false;
export async function salesStored(db: Db) {
  if (stored) return true;
  const { rows: [row] } = await db.query(`SELECT to_regclass('threadflo_hq.sales_people') IS NOT NULL AND to_regclass('threadflo_hq.sales_kit') IS NOT NULL
    AND to_regclass('threadflo_hq.sales_drafts') IS NOT NULL AS found`);
  return stored = Boolean(row?.found);
}
/** For tests that drop and re-create the tables. */
export const forgetSalesStored = () => { stored = false; };
async function ready(db: Db) { if (!(await salesStored(db).catch(() => false))) throw new SalesError("sales_unstored", 409); }

const person = (row: Json): Person => ({ id: row.id as string, version: row.version as number, name: row.name as string, shop: (row.shop as string) ?? null, wants: (row.wants as string) ?? null,
  closeness: (row.closeness as number) ?? null, nextStep: (row.next_step as string) ?? null, owner: row.owner as string, email: (row.email as string) ?? null, phone: (row.phone as string) ?? null,
  updatedAt: row.updated_at as string });
const personColumns = `id, version, name, shop, wants, closeness, next_step, owner, email, phone, ${stamp("updated_at")}`;

export async function salesPeople(db: Db): Promise<Person[]> {
  return (await db.query(`SELECT ${personColumns} FROM threadflo_hq.sales_people WHERE deleted_at IS NULL ORDER BY created_at, id LIMIT 500`)).rows.map(person);
}
export async function salesPerson(db: Db, id: unknown): Promise<Person> {
  await ready(db);
  const { rows: [row] } = await db.query(`SELECT ${personColumns} FROM threadflo_hq.sales_people WHERE id=$1 AND deleted_at IS NULL`, [idOf(id)]);
  if (!row) throw new SalesError("not_found", 404);
  return person(row);
}
export async function salesKit(db: Db, labels: (founder: string) => string | null = () => null): Promise<KitItem[]> {
  const { rows } = await db.query(`SELECT id, kind, title, url, note, updated_by, ${stamp("updated_at")} FROM threadflo_hq.sales_kit WHERE deleted_at IS NULL
    ORDER BY array_position(ARRAY['slides','video','other'], kind), created_at, id LIMIT 30`);
  return rows.map(row => ({ id: row.id, kind: row.kind, title: row.title, url: row.url, note: row.note ?? null, updatedBy: labels(row.updated_by), updatedAt: row.updated_at }));
}

const duplicate = (error: unknown) => (error as { code?: unknown })?.code === "23505";

/** Add a person (no `id`) or edit one (`id` and the `version` the founder was shown). A stale edit is refused. `newId` is only for addPersonOnce. */
export async function savePerson(db: Db, founder: string, input: Json, founders: string[], newId: string = randomUUID()) {
  const fields = readPerson(input, founders);
  await ready(db);
  const values = [fields.name, fields.shop, fields.wants, fields.closeness, fields.nextStep, fields.owner, fields.email, fields.phone];
  try {
    if (input.id === undefined || input.id === null) {
      const id = newId;
      await db.query(`INSERT INTO threadflo_hq.sales_people (id, created_by, updated_by, name, shop, wants, closeness, next_step, owner, email, phone)
        VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [id, founder, ...values]);
      return { ok: true, id };
    }
    const id = idOf(input.id);
    if (!Number.isInteger(input.version)) throw new SalesError("invalid_command");
    const { rowCount } = await db.query(`UPDATE threadflo_hq.sales_people SET name=$3, shop=$4, wants=$5, closeness=$6, next_step=$7, owner=$8, email=$9, phone=$10,
      version=version+1, updated_by=$2, updated_at=clock_timestamp() WHERE id=$1 AND deleted_at IS NULL AND version=$11`, [id, founder, ...values, input.version]);
    if (!rowCount) throw await missingOrStale(db, "sales_people", id);
    return { ok: true, id };
  } catch (error) {
    if (duplicate(error)) throw new SalesError("duplicate_contact", 409);
    throw error;
  }
}

const sameFields = (person: Person, fields: PersonFields) => (Object.keys(fields) as (keyof PersonFields)[]).every(name => person[name] === fields[name]);

/**
 * Add a person from a chat (hq-chat-tools.ts), once per founder and `key`: the row's id is made from both, so a retry
 * finds the row it already made and no extra column is needed. Someone already in the sheet is answered, not added twice.
 */
export async function addPersonOnce(db: Db, founder: string, key: string, input: Json, founders: string[]): Promise<{ state: "added" | "again" | "listed"; person: Person }> {
  const fields = readPerson(input, founders);
  await ready(db);
  const id = createHash("sha256").update("hq-sales person\n" + founder + "\n" + key).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");
  const earlier = async () => {
    const { rows: [row] } = await db.query(`SELECT ${personColumns}, deleted_at IS NOT NULL AS removed FROM threadflo_hq.sales_people WHERE id=$1`, [id]);
    if (!row) return null;
    // A founder took them out: a late retry must not bring them back.
    if (row.removed) throw new SalesError("removed", 409);
    const found = person(row);
    if (found.version === 1 && !sameFields(found, fields)) throw new SalesError("key_used", 409);
    return { state: "again" as const, person: found };
  };
  const before = await earlier();
  if (before) return before;
  const same = (a: string | null, b: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
  // The same address or number, or the same name and shop with nothing that tells the two apart.
  const listed = (await salesPeople(db)).find(row => (fields.email && row.email === fields.email) || (fields.phone && row.phone === fields.phone)
    || (same(row.name, fields.name) && same(row.shop, fields.shop) && !(row.email && fields.email) && !(row.phone && fields.phone)));
  if (listed) return { state: listed.id === id ? "again" : "listed", person: listed };
  try { await savePerson(db, founder, fields, founders, id); } catch (error) {
    // Two calls with one key at the same moment: the second finds the first one's row.
    const raced = error instanceof SalesError && error.code === "duplicate_contact" ? await earlier() : null;
    if (raced) return raced;
    throw error;
  }
  return { state: "added", person: await salesPerson(db, id) };
}

/**
 * Change some fields of one person from a chat, from the `version` it was shown; the rest stay as they are. A retry of a
 * change that was already saved changes nothing. An address or a number can be filled in here, never replaced: that is
 * where the founders' replies go, so only a founder changes one, in HQ.
 */
export async function changePerson(db: Db, founder: string, input: { id: unknown; version: unknown; changes: Partial<Record<keyof PersonFields, unknown>> }, founders: string[]): Promise<{ changed: boolean; person: Person }> {
  const { changes } = input, before = await salesPerson(db, input.id);
  if ((changes.email !== undefined && before.email && emailAddress(changes.email) !== before.email) || (changes.phone !== undefined && before.phone && phoneDigits(changes.phone) !== before.phone)) throw new SalesError("contact_set", 409);
  const fields = readPerson({ ...before, ...changes }, founders);
  if (sameFields(before, fields)) return { changed: false, person: before };
  await savePerson(db, founder, { ...fields, id: before.id, version: input.version }, founders);
  return { changed: true, person: await salesPerson(db, before.id) };
}

export async function removePerson(db: Db, founder: string, input: Json) {
  const id = idOf(input.id);
  await ready(db);
  const { rowCount } = await db.query(`UPDATE threadflo_hq.sales_people SET deleted_at=clock_timestamp(), deleted_by=$2, updated_by=$2, updated_at=clock_timestamp(), version=version+1
    WHERE id=$1 AND deleted_at IS NULL`, [id, founder]);
  if (!rowCount) throw new SalesError("not_found", 404);
  // Their unsent drafts go with them.
  await db.query(`DELETE FROM threadflo_hq.sales_drafts WHERE person=$1`, [id]);
  return { ok: true };
}

export async function saveKit(db: Db, founder: string, input: Json) {
  const fields = readKit(input);
  await ready(db);
  if (input.id === undefined || input.id === null) {
    const { rows: [count] } = await db.query(`SELECT count(*)::int AS n FROM threadflo_hq.sales_kit WHERE deleted_at IS NULL`);
    if (count.n >= 30) throw new SalesError("kit_full", 409);
    const id = randomUUID();
    await db.query(`INSERT INTO threadflo_hq.sales_kit (id, created_by, updated_by, kind, title, url, note) VALUES ($1, $2, $2, $3, $4, $5, $6)`, [id, founder, fields.kind, fields.title, fields.url, fields.note]);
    return { ok: true, id };
  }
  const id = idOf(input.id);
  const { rowCount } = await db.query(`UPDATE threadflo_hq.sales_kit SET kind=$3, title=$4, url=$5, note=$6, updated_by=$2, updated_at=clock_timestamp() WHERE id=$1 AND deleted_at IS NULL`,
    [id, founder, fields.kind, fields.title, fields.url, fields.note]);
  if (!rowCount) throw new SalesError("not_found", 404);
  return { ok: true, id };
}

export async function removeKit(db: Db, founder: string, input: Json) {
  const id = idOf(input.id);
  await ready(db);
  const { rowCount } = await db.query(`UPDATE threadflo_hq.sales_kit SET deleted_at=clock_timestamp(), deleted_by=$2, updated_by=$2, updated_at=clock_timestamp() WHERE id=$1 AND deleted_at IS NULL`, [id, founder]);
  if (!rowCount) throw new SalesError("not_found", 404);
  return { ok: true };
}

async function missingOrStale(db: Db, table: string, id: string) {
  const { rowCount } = await db.query(`SELECT 1 FROM threadflo_hq.${table} WHERE id=$1 AND deleted_at IS NULL`, [id]);
  return rowCount ? new SalesError("stale", 409) : new SalesError("not_found", 404);
}

export async function draftFor(db: Db, founder: string, personId: string, channel: Channel) {
  const { rows: [row] } = await db.query(`SELECT body FROM threadflo_hq.sales_drafts WHERE person=$1 AND channel=$2 AND founder=$3`, [personId, channel, founder]);
  return (row?.body as string) ?? "";
}

/** Keeps the founder's own draft for one person on one channel. An empty draft removes it. */
export async function saveDraft(db: Db, founder: string, input: Json) {
  const id = idOf(input.person);
  if (!isChannel(input.channel)) throw new SalesError("invalid_command");
  const body = readDraft(input.text);
  await salesPerson(db, id);
  if (!body.trim()) await db.query(`DELETE FROM threadflo_hq.sales_drafts WHERE person=$1 AND channel=$2 AND founder=$3`, [id, input.channel, founder]);
  else await db.query(`INSERT INTO threadflo_hq.sales_drafts (person, channel, founder, body) VALUES ($1, $2, $3, $4)
    ON CONFLICT (person, channel, founder) DO UPDATE SET body=excluded.body, updated_at=clock_timestamp()`, [id, input.channel, founder, body]);
  return { ok: true };
}
