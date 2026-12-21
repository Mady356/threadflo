import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { slackFounders } from "./hq-slack-notes";
import { isLogisticsKind, LogisticsError, readFields, type AccountView, type ContactView, type CostView, type DocumentView, type FieldsOf,
  type LogisticsKind, type LogisticsView, type RuleView, type SettingView } from "./hq-logistics-view";

/**
 * Logistics storage (migration 007, docs/architecture/hq-logistics.md). Every founder reads and edits every entry; each
 * row records who last edited it. Deleting hides a row and keeps it. Nothing here logs a submitted value: a refusal is
 * reported by its code only.
 */

type Json = Record<string, unknown>;

/**
 * The founders' labels: from the Slack founders setting (THREADFLO_HQ_SLACK_FOUNDERS) when it is set, else the two
 * founders. Logistics' owners and payers and Today's to-do lists use the same labels.
 */
export const founderLabels = (env: Record<string, string | undefined> = process.env) => {
  const founders = slackFounders(env);
  return founders ? [...founders.values()] : ["mady", "advik"];
};
/** The date in India, YYYY-MM-DD: renewals and due dates are counted against it. */
export const indiaToday = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const tables: Record<LogisticsKind, string> = {
  account: "threadflo_hq.logistics_accounts", cost: "threadflo_hq.logistics_costs", contact: "threadflo_hq.logistics_contacts",
  document: "threadflo_hq.logistics_documents", rule: "threadflo_hq.logistics_rules",
};
// Field → column, in the order they are written.
const columns: { [K in LogisticsKind]: [keyof FieldsOf[K], string, string?][] } = {
  account: [["service", "service"], ["purpose", "purpose"], ["owner", "owner"], ["sharedWith", "shared_with", "::text[]"], ["loginWhere", "login_where"],
    ["twoFactor", "two_factor"], ["plan", "plan"], ["costAmount", "cost_amount", "::numeric"], ["costCurrency", "cost_currency"],
    ["costCadence", "cost_cadence"], ["payer", "payer"], ["renewsOn", "renews_on", "::date"], ["notes", "notes"]],
  cost: [["name", "name"], ["amount", "amount", "::numeric"], ["currency", "currency"], ["cadence", "cadence"], ["payer", "payer"],
    ["renewsOn", "renews_on", "::date"], ["note", "note"]],
  contact: [["name", "name"], ["role", "role"], ["detail", "detail"]],
  document: [["title", "title"], ["detail", "detail"], ["url", "url"]],
  rule: [["position", "position", "::integer"], ["text", "text"]],
};
const order: Record<LogisticsKind, string> = {
  account: "lower(service), id", cost: "lower(name), id", contact: "lower(name), id", document: "lower(title), id", rule: "position, created_at, id",
};
// Numbers and dates come back as text, so no float or time zone ever touches them.
const selects: Record<LogisticsKind, string> = Object.fromEntries((Object.keys(columns) as LogisticsKind[]).map(kind => [kind,
  ["id", "updated_by", "to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS updated_at",
    ...columns[kind].map(([, column, cast]) => cast === "::numeric" ? `${column}::text AS ${column}` : cast === "::date" ? `to_char(${column}, 'YYYY-MM-DD') AS ${column}` : column)].join(", ")])) as Record<LogisticsKind, string>;

const unstored = (error: unknown) => ["42P01", "42501", "3F000", "42703"].includes(String((error as { code?: unknown })?.code));

// Migration 007 is applied by hand, some time after this code. Until it is seen once, each use first asks whether the
// tables exist, so a page load never puts an error in the database log.
let stored = false;
export async function logisticsStored(db: Pick<Pool, "query">) {
  if (stored) return true;
  const { rows: [row] } = await db.query(`SELECT to_regclass('threadflo_hq.logistics_accounts') IS NOT NULL AND to_regclass('threadflo_hq.logistics_costs') IS NOT NULL
    AND to_regclass('threadflo_hq.logistics_contacts') IS NOT NULL AND to_regclass('threadflo_hq.logistics_documents') IS NOT NULL
    AND to_regclass('threadflo_hq.logistics_rules') IS NOT NULL AS found`);
  stored = Boolean(row?.found);
  return stored;
}
/** For tests that drop and re-create the tables. */
export const forgetLogisticsStored = () => { stored = false; };

type Row = Record<string, unknown>;
function view(kind: LogisticsKind, row: Row) {
  const entry: Json = { id: row.id, updatedAt: row.updated_at, updatedBy: row.updated_by };
  for (const [field, column] of columns[kind]) entry[field as string] = row[column] ?? null;
  return entry;
}

/**
 * Everything Logistics shows. Never throws: Keys & settings come from this runtime and are shown whatever the database
 * says. `db` is null when the database cannot be reached from here.
 */
export async function logisticsView(db: Pool | null, { people, settings, today }: { people: string[]; settings: SettingView[]; today: string }): Promise<LogisticsView> {
  const empty = { people, today, settings, accounts: [], costs: [], contacts: [], documents: [], rules: [] };
  if (!db) return { state: "unavailable", ...empty };
  try {
    if (!(await logisticsStored(db))) return { state: "unstored", ...empty };
    const read = async (kind: LogisticsKind) => (await db.query<Row>(`SELECT ${selects[kind]} FROM ${tables[kind]} WHERE deleted_at IS NULL
      ORDER BY ${order[kind]} LIMIT 500`)).rows.map(row => view(kind, row));
    const [accounts, costs, contacts, documents, rules] = await Promise.all((["account", "cost", "contact", "document", "rule"] as const).map(read));
    return { state: "ready", people, today, settings, accounts: accounts as AccountView[], costs: costs as CostView[], contacts: contacts as ContactView[],
      documents: documents as DocumentView[], rules: rules as RuleView[] };
  } catch (error) {
    console.error("[hq-logistics] view", (error as { code?: unknown })?.code ?? "unknown");
    return { state: unstored(error) ? "unstored" : "unavailable", ...empty };
  }
}

const kindOf = (value: unknown) => { if (!isLogisticsKind(value)) throw new LogisticsError("invalid_command"); return value; };
const idOf = (value: unknown) => { if (typeof value !== "string" || !uuid.test(value)) throw new LogisticsError("invalid_command"); return value; };
const sinceOf = (value: unknown) => {
  if (typeof value !== "string" || value.length > 40 || Number.isNaN(Date.parse(value))) throw new LogisticsError("invalid_command");
  return value;
};

/**
 * A founder adds an entry (no `id`) or edits one (`id` and `since`, the `updatedAt` they were shown). An edit made on an
 * older copy is refused with `entry_changed`, so one founder never silently overwrites the other's change.
 */
export async function saveEntry(db: Pool, founder: string, input: Json, people: readonly string[]) {
  const kind = kindOf(input.kind);
  const fields = readFields(kind, input.fields, people);
  if (!(await logisticsStored(db).catch(() => false))) throw new LogisticsError("logistics_unstored");
  const values = columns[kind].map(([field]) => (fields as Record<string, unknown>)[field as string] ?? null);
  const casts = columns[kind].map(([, , cast], index) => `$${index + 3}${cast ?? ""}`);
  if (input.id === undefined || input.id === null) {
    const id = randomUUID();
    await db.query(`INSERT INTO ${tables[kind]} (id, created_by, updated_by, ${columns[kind].map(([, column]) => column).join(", ")})
      VALUES ($1, $2, $2, ${casts.join(", ")})`, [id, founder, ...values]);
    return { ok: true, id };
  }
  const id = idOf(input.id);
  const since = sinceOf(input.since);
  const sets = columns[kind].map(([, column], index) => `${column}=${casts[index]}`);
  const { rowCount } = await db.query(`UPDATE ${tables[kind]} SET ${sets.join(", ")}, updated_by=$2, updated_at=clock_timestamp()
    WHERE id=$1 AND deleted_at IS NULL AND updated_at=$${values.length + 3}::timestamptz`, [id, founder, ...values, since]);
  if (!rowCount) throw await missingOrChanged(db, kind, id);
  return { ok: true, id };
}

/** Deleting is soft: the entry disappears from HQ and stays in the database. */
export async function deleteEntry(db: Pool, founder: string, input: Json) {
  const kind = kindOf(input.kind);
  const id = idOf(input.id);
  const since = sinceOf(input.since);
  if (!(await logisticsStored(db).catch(() => false))) throw new LogisticsError("logistics_unstored");
  const { rowCount } = await db.query(`UPDATE ${tables[kind]} SET deleted_at=clock_timestamp(), deleted_by=$2, updated_by=$2, updated_at=clock_timestamp()
    WHERE id=$1 AND deleted_at IS NULL AND updated_at=$3::timestamptz`, [id, founder, since]);
  if (!rowCount) throw await missingOrChanged(db, kind, id);
  return { ok: true };
}

async function missingOrChanged(db: Pool, kind: LogisticsKind, id: string) {
  const { rowCount } = await db.query(`SELECT 1 FROM ${tables[kind]} WHERE id=$1 AND deleted_at IS NULL`, [id]);
  return new LogisticsError(rowCount ? "entry_changed" : "unknown_entry");
}

/** HTTP status for a refusal. */
export const logisticsStatus = (code: LogisticsError["code"]) =>
  code === "invalid_command" || code === "private_text" ? 400 : code === "unknown_entry" ? 404 : code === "logistics_unstored" ? 503 : 409;
