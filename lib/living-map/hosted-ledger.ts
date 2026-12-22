import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { Pool } from "pg";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { SharedKnowledge } from "./shared-knowledge";
import { clientPrincipal } from "./scoped-session-service";

const maximumBytes = 8 * 1024 * 1024;
let pool: Pool | undefined;

export function hostedDatabase() {
  const config = hostedHqConfig();
  if (!config || !process.env.THREADFLO_HQ_DATABASE_URL) throw new Error("workspace_unavailable");
  if (pool) return pool;
  const url = new URL(process.env.THREADFLO_HQ_DATABASE_URL);
  const login = process.env.THREADFLO_HQ_CHATGPT_READER === "1" ? "threadflo_hq_chatgpt_reader" : "threadflo_hq_runtime";
  const direct = url.hostname === `db.${config.ref}.supabase.co` && url.username === login && url.port === "5432";
  const pooled = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) &&
    url.username === `${login}.${config.ref}` && ["5432", "6543"].includes(url.port);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || (!direct && !pooled) ||
      url.pathname !== "/postgres" || !url.password || url.search || url.hash) throw new Error("workspace_unavailable");
  pool = new Pool({ connectionString: url.href, ssl: { rejectUnauthorized: true,
    ca: process.env.THREADFLO_HQ_DATABASE_CA || undefined }, max: 2, connectionTimeoutMillis: 3000 });
  pool.on("error", () => { /* An idle connection can close on serverless suspension. */ });
  return pool;
}

export async function hostedClientPrincipal(header: string | null) {
  if (!header || !/^Bearer [A-Za-z0-9_-]{43,100}$/.test(header)) return null;
  return readHostedGrant(hostedDatabase(), header);
}

export async function readHostedGrant(db: Pool, header: string) {
  const digest = createHash("sha256").update(header.slice(7)).digest("hex");
  const { rows: [grant] } = await db.query<{ principal: string; session_id: string; component: string;
    expires_at: Date; can_write: boolean }>(
    `select principal, session_id, component, expires_at, can_write from threadflo_hq.client_grants
     where token_hash = $1 and revoked_at is null and expires_at > statement_timestamp()`, [digest]);
  if (!grant) return null;
  return clientPrincipal(header, JSON.stringify([{ id: grant.principal, sha256: digest,
    session: grant.session_id, read: [grant.component], write: grant.can_write ? [grant.component] : [],
    expires: grant.expires_at.toISOString() }]));
}

/**
 * Preserve the reviewed SQLite transactions while the single small founder
 * workspace uses a managed durable commit point. Scratch files belong to one
 * request and are never shared or recovered. PG serializes all writers.
 */
export async function withPostgresLedger<T>(db: Pool, write: boolean,
  run: (store: SharedKnowledge, goals: WorkspaceStore) => T | Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "threadflo-hq-"));
  const filename = join(dir, "state.sqlite");
  try {
    const client = await db.connect();
    try {
      await client.query(write ? "BEGIN" : "BEGIN READ ONLY");
      await client.query("SET LOCAL statement_timeout = '5s'");
      // A second founder's write waits for the ledger lock; fail clearly instead of queueing indefinitely.
      await client.query("SET LOCAL lock_timeout = '4s'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout = '8s'");
      const { rows: [row] } = await client.query<{ snapshot: Buffer | null }>(
        `SELECT snapshot FROM threadflo_hq.ledger WHERE slot = true ${write ? "FOR UPDATE" : ""}`);
      if (!row || (row.snapshot && row.snapshot.length > maximumBytes)) throw new Error("workspace_unavailable");
      await writeFile(filename, row.snapshot ?? new Uint8Array(0), { mode: 0o600, flag: "wx" });
      const store = new SharedKnowledge(filename);
      let result: T;
      try {
        const goals = new WorkspaceStore(filename);
        try { result = await run(store, goals); }
        finally { goals.close(); }
        store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } finally { store.close(); }
      if (write) {
        const snapshot = await readFile(filename);
        if (snapshot.length > maximumBytes) throw new Error("workspace_unavailable");
        if (!row.snapshot?.equals(snapshot)) {
          await client.query(
            "UPDATE threadflo_hq.ledger SET snapshot=$1, revision=revision+1, updated_at=clock_timestamp() WHERE slot=true",
            [snapshot]);
        }
      }
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export function withHostedLedger<T>(write: boolean, run: (store: SharedKnowledge, goals: WorkspaceStore) => T | Promise<T>) {
  if (write && process.env.THREADFLO_HQ_CHATGPT_READER === "1") throw new Error("scope_denied");
  return withPostgresLedger(hostedDatabase(), write, run);
}
