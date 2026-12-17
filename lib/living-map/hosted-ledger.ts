import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { SharedKnowledge } from "./shared-knowledge";
import { hostedDatabaseSettings } from "./hosted-settings";

// Hosted Control Room ledger.
//
// The knowledge ledger (notes, scoped sessions, decisions, activity and idempotency
// receipts) keeps its existing synchronous SQLite logic. In hosted mode Postgres is
// the durable copy: each request loads the ledger into a private in-memory SQLite
// database, runs the unchanged store code, and a write request stores the changed
// rows back in the same Postgres transaction. A single row lock serializes writers,
// so approvals keep the ordering guarantees they have locally.
//
// The engineering worker ledger (goals, attempts, delivery) is not hosted. Hosted
// requests see an empty goal store, so linked goals stay hidden until a separately
// reviewed status projection exists.

export type SqlClient = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
export type LedgerConnection = { client: SqlClient; release: (failure?: unknown) => void | Promise<void> };
export type HostedRun<T> = (store: SharedKnowledge, goals: WorkspaceStore, root: string) => T | Promise<T>;

const ledger = "knowledge";
export const hostedLimits = { rows: 50_000, bytes: 25 * 1024 * 1024 };
type Row = Record<string, string | number | null>;
type Table = { name: string; columns: string[]; key: string[] };

function quote(name: string) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error("ledger_schema_invalid");
  return `"${name}"`;
}

export function ledgerTables(store: SharedKnowledge): Table[] {
  const names = store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name") as { name: string }[];
  return names.map(({ name }) => {
    const info = store.all(`PRAGMA table_info(${quote(name)})`) as { name: string; pk: number }[];
    const key = info.filter(column => column.pk > 0).sort((a, b) => a.pk - b.pk).map(column => column.name);
    if (!key.length) throw new Error("ledger_schema_invalid");
    return { name, columns: info.map(column => column.name), key };
  });
}

const rowKey = (table: Table, row: Row) => JSON.stringify(table.key.map(column => row[column]));

function plain(row: Record<string, unknown>): Row {
  for (const value of Object.values(row)) {
    if (value !== null && typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value)))
      throw new Error("ledger_value_unsupported");
  }
  return row as Row;
}

export function snapshot(store: SharedKnowledge, tables = ledgerTables(store)) {
  const result = new Map<string, Map<string, string>>();
  for (const table of tables) {
    const rows = new Map<string, string>();
    for (const row of store.all(`SELECT * FROM ${quote(table.name)}`) as Record<string, unknown>[]) {
      const value = plain(row);
      rows.set(rowKey(table, value), JSON.stringify(value));
    }
    result.set(table.name, rows);
  }
  return result;
}

export function hydrate(store: SharedKnowledge, rows: { tbl: string; key?: string; row: Row }[], tables = ledgerTables(store)) {
  const byName = new Map(tables.map(table => [table.name, table]));
  let bytes = 0;
  if (rows.length > hostedLimits.rows) throw new Error("ledger_too_large");
  store.db.exec("PRAGMA foreign_keys=OFF");
  try {
    store.transaction(() => {
      for (const { tbl, key, row } of rows) {
        const table = byName.get(tbl);
        if (!table) throw new Error("ledger_schema_invalid");
        // Stored keys must be the canonical key, or a later upsert would leave a duplicate behind.
        if (key !== undefined && key !== rowKey(table, plain(row))) throw new Error("ledger_key_mismatch");
        const columns = Object.keys(row);
        if (!columns.length || columns.some(column => !table.columns.includes(column))) throw new Error("ledger_schema_invalid");
        bytes += JSON.stringify(row).length;
        if (bytes > hostedLimits.bytes) throw new Error("ledger_too_large");
        store.write(`INSERT INTO ${quote(tbl)} (${columns.map(quote).join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
          ...columns.map(column => plain(row)[column]));
      }
      if (store.all("PRAGMA foreign_key_check").length) throw new Error("ledger_integrity_failed");
    });
  } finally { store.db.exec("PRAGMA foreign_keys=ON"); }
}

export function changes(before: ReturnType<typeof snapshot>, after: ReturnType<typeof snapshot>) {
  const upserts: { tbl: string; key: string; row: string }[] = [];
  const deletes: { tbl: string; key: string }[] = [];
  for (const [tbl, rows] of after) {
    const prior = before.get(tbl) ?? new Map<string, string>();
    for (const [key, row] of rows) if (prior.get(key) !== row) upserts.push({ tbl, key, row });
    for (const key of prior.keys()) if (!rows.has(key)) deletes.push({ tbl, key });
  }
  for (const [tbl, rows] of before) if (!after.has(tbl)) for (const key of rows.keys()) deletes.push({ tbl, key });
  return { upserts, deletes };
}

export async function runHostedLedger<T>(connection: LedgerConnection, write: boolean, run: HostedRun<T>): Promise<T> {
  const { client } = connection;
  const store = new SharedKnowledge(":memory:");
  const goals = new WorkspaceStore(":memory:");
  // Fixture authority is refused in hosted mode; this directory only satisfies the existing signature.
  const root = mkdtempSync(join(tmpdir(), "threadflo-control-room-"));
  let open = false;
  let failure: unknown;
  try {
    await client.query(write ? "BEGIN ISOLATION LEVEL READ COMMITTED" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    open = true;
    // Set per transaction: transaction poolers reject or ignore startup parameters.
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL lock_timeout = '8s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '20s'");
    if (write) {
      await client.query("INSERT INTO control_room.ledger_head(ledger) VALUES ($1) ON CONFLICT (ledger) DO NOTHING", [ledger]);
      await client.query("SELECT revision FROM control_room.ledger_head WHERE ledger=$1 FOR UPDATE", [ledger]);
    }
    const { rows } = await client.query("SELECT tbl, key, row FROM control_room.ledger_rows WHERE ledger=$1 ORDER BY tbl, key", [ledger]);
    const tables = ledgerTables(store);
    hydrate(store, rows as { tbl: string; key: string; row: Row }[], tables);
    const before = write ? snapshot(store, tables) : null;
    const result = await run(store, goals, root);
    if (write && before) {
      const next = snapshot(store, tables);
      // Refuse the write that would cross the limit, so the ledger stays readable.
      let count = 0, bytes = 0;
      for (const rows of next.values()) for (const row of rows.values()) { count += 1; bytes += row.length; }
      if (count > hostedLimits.rows || bytes > hostedLimits.bytes) throw new Error("ledger_too_large");
      const { upserts, deletes } = changes(before, next);
      for (const item of deletes)
        await client.query("DELETE FROM control_room.ledger_rows WHERE ledger=$1 AND tbl=$2 AND key=$3", [ledger, item.tbl, item.key]);
      for (const item of upserts) {
        await client.query(`INSERT INTO control_room.ledger_rows(ledger, tbl, key, row) VALUES ($1,$2,$3,$4::jsonb)
          ON CONFLICT (ledger, tbl, key) DO UPDATE SET row=excluded.row, updated_at=now()`, [ledger, item.tbl, item.key, item.row]);
      }
      if (upserts.length || deletes.length) {
        const digest = createHash("sha256").update(JSON.stringify([upserts, deletes])).digest("hex");
        await client.query("UPDATE control_room.ledger_head SET revision=revision+1, digest=$2, updated_at=now() WHERE ledger=$1", [ledger, digest]);
      }
    }
    await client.query("COMMIT");
    open = false;
    return result;
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (open) await client.query("ROLLBACK").catch(() => undefined);
    store.close();
    goals.close();
    rmSync(root, { recursive: true, force: true });
    await connection.release(failure);
  }
}

let pool: Pool | null = null;

async function hostedConnection(): Promise<LedgerConnection> {
  const settings = hostedDatabaseSettings();
  if (!settings) throw new Error("knowledge_unavailable");
  if (!pool) {
    pool = new Pool({
      connectionString: settings.url, max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000,
      ssl: { ca: settings.ca, rejectUnauthorized: true, servername: settings.host },
    });
    // A dropped idle connection is discarded by pg; without a listener it would crash the process.
    pool.on("error", () => undefined);
  }
  const client = await pool.connect();
  const ignore = () => undefined;
  client.on("error", ignore);
  return { client, release: failure => {
    client.off("error", ignore);
    // Destroy the connection after any failure instead of returning it to the pool.
    client.release(failure ? (failure instanceof Error ? failure : new Error("ledger_failed")) : undefined);
  } };
}

export function withHostedLedger<T>(write: boolean, run: HostedRun<T>) {
  return hostedConnection().then(connection => runHostedLedger(connection, write, run));
}
