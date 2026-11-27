import pg from "pg";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { decryptSecret, encryptSecret } from "@/lib/integrations/accounting/crypto";
import { parseLossless } from "./json";
import { ResearchError } from "./contract";

export type Db = pg.Pool;
export type Tx = pg.PoolClient;
export type Role = "research_app" | "research_worker";

const types = {
  getTypeParser: ((oid: number, format?: "text" | "binary") => {
    // json/jsonb: keep large and high-precision numbers exactly as stored.
    if (oid === 114 || oid === 3802) return (text: string) => parseLossless(text);
    // bigint counts stay numbers (they are row counts, not source identifiers).
    if (oid === 20) return (text: string) => Number(text);
    return pg.types.getTypeParser(oid, format as "text");
  }) as typeof pg.types.getTypeParser,
};

/**
 * Refuses any database that is not a research store, and any URL that points at the
 * operational Supabase project. Research evidence must never share the operational database.
 */
export function assertResearchUrl(url: string | undefined): string {
  if (!url) throw new ResearchError("RESEARCH_DATABASE_URL is not configured", "not_configured", 503);
  const host = new URL(url).hostname;
  const operational = [process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_DB_URL, process.env.DATABASE_URL]
    .filter(Boolean)
    .map((u) => { try { return new URL(u!).hostname.split(".")[0]; } catch { return ""; } })
    .filter((ref) => ref && ref !== "127" && ref !== "localhost");
  if (operational.some((ref) => host.includes(ref)) || url === process.env.DATABASE_URL) throw new ResearchError("RESEARCH_DATABASE_URL points at the operational database", "not_isolated", 503);
  return url;
}

export function createResearchPool(url = process.env.RESEARCH_DATABASE_URL, max = 8): Db {
  return new pg.Pool({ connectionString: assertResearchUrl(url), max, types });
}

let shared: Db | null = null;
let verified: Promise<void> | null = null;
export async function researchPool(): Promise<Db> {
  shared ??= createResearchPool();
  verified ??= verifyStore(shared).catch((e) => { verified = null; throw e; });
  await verified;
  return shared;
}

export async function verifyStore(db: Db) {
  const { rows } = await db.query(
    `select (select value from research.store_meta where key = 'store') as store, to_regclass('public.businesses') is not null as operational,
            (select rolsuper from pg_roles where rolname = current_user) as superuser`,
  ).catch(() => ({ rows: [] as any[] }));
  if (rows[0]?.store !== "threadflo_research") throw new ResearchError("database is not a Threadflo research store", "not_isolated", 503);
  if (rows[0].operational) throw new ResearchError("research store shares a database with operational tables", "not_isolated", 503);
  if (rows[0].superuser && process.env.NODE_ENV === "production") throw new ResearchError("production research connections must not use a superuser", "not_isolated", 503);
}

/** Every research read/write runs inside a transaction as a non-owner role with the actor set, so RLS applies. */
export async function withActor<T>(db: Db, actor: string, fn: (tx: Tx) => Promise<T>, role: Role = "research_app", isolation: "read committed" | "repeatable read" = "read committed"): Promise<T> {
  const tx = await db.connect();
  try {
    // Repeatable read gives multi-query reads (profiles, comparisons) one consistent snapshot even while imports commit.
    await tx.query(isolation === "repeatable read" ? "begin isolation level repeatable read" : "begin");
    await tx.query(`set local role ${role}`);
    await tx.query("select set_config('research.actor', $1, true)", [actor]);
    const out = await fn(tx);
    await tx.query("commit");
    return out;
  } catch (e) {
    await tx.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    tx.release();
  }
}

/** Unscoped access for migrations and the claim step only. */
export async function asOwner<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try { return await fn(tx); } finally { tx.release(); }
}

export async function migrate(db: Db) {
  const dir = join(process.cwd(), "lib/research/migrations");
  await db.query("create table if not exists public.research_migrations(name text primary key, applied_at timestamptz default now())");
  const done = new Set((await db.query("select name from public.research_migrations")).rows.map((r) => r.name));
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    const tx = await db.connect();
    try {
      await tx.query("begin");
      await tx.query(readFileSync(join(dir, name), "utf8"));
      await tx.query("insert into public.research_migrations(name) values ($1)", [name]);
      await tx.query("commit");
    } catch (e) {
      await tx.query("rollback");
      throw e;
    } finally { tx.release(); }
  }
}

function key() {
  const raw = process.env.RESEARCH_CREDENTIAL_KEY;
  if (!raw) throw new ResearchError("RESEARCH_CREDENTIAL_KEY is not configured", "not_configured", 503);
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new ResearchError("RESEARCH_CREDENTIAL_KEY must be 32 bytes, base64", "not_configured", 503);
  return buf;
}
export const sealCredentials = (c: Record<string, string>) => encryptSecret(JSON.stringify(c), key());
export const openCredentials = (s: string) => JSON.parse(decryptSecret(s, key())) as Record<string, string>;
