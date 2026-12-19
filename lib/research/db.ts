import pg from "pg";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseLossless } from "./json";
import { AccessDenied, ResearchError } from "./contract";
import { assertDatabaseBoundary, integrationEnvironment } from "./environment";
import type { ResearchIdentityTicket } from "./identity";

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
  try { assertDatabaseBoundary(url); }
  catch (e) { throw new ResearchError((e as Error).message, "not_isolated", 503); }
  return url;
}

export function createResearchPool(url = process.env.RESEARCH_DATABASE_URL, max = 8): Db {
  return new pg.Pool({ connectionString: assertResearchUrl(url), max, types });
}

let shared: Db | null = null;
let verified: Promise<void> | null = null;
/** The web tier's pool. It connects as the research_web login and refuses to run with any worker capability. */
export async function researchPool(): Promise<Db> {
  shared ??= createResearchPool(process.env.RESEARCH_WEB_DATABASE_URL);
  verified ??= (async () => { assertWebEnvironment(); await verifyStore(shared!); await assertLoginRole(shared!, "web"); })().catch((e) => { verified = null; throw e; });
  await verified;
  return shared;
}

const isolationError = (m: string) => new ResearchError(`credential isolation: ${m}`, "credential_isolation", 503);

/** Variables that give a process worker or owner capability. None may be present in the web process. */
export const WORKER_ONLY_ENV = [
  "RESEARCH_CREDENTIAL_PRIVATE_KEYS", "RESEARCH_CREDENTIAL_KEY", "RESEARCH_DATABASE_URL", "RESEARCH_WORKER_DATABASE_URL",
  "RESEARCH_IDENTITY_DATABASE_URL", "RESEARCH_REFRESH_HMAC_KEY", "RESEARCH_BRIDGE_VERIFIER_DATABASE_URL", "RESEARCH_RETENTION_DATABASE_URL",
  "RESEARCH_SHOPIFY_CLIENT_SECRET", "RESEARCH_RAZORPAY_CLIENT_SECRET", "ZOHO_RESEARCH_CLIENT_SECRET", "RESEARCH_TALLY_BRIDGE_TOKEN",
];

/** Fails closed when the web process holds private keys, provider client secrets or owner/worker database URLs. */
export function assertWebEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const regionalSecrets = Object.keys(env).filter((name) => /^(?:RESEARCH_[A-Z0-9_]*CLIENT_SECRET(?:_[A-Z0-9_]+)?|ZOHO_RESEARCH_CLIENT_SECRET(?:_[A-Z0-9_]+)?)$/.test(name));
  const present = [...new Set([...WORKER_ONLY_ENV, ...regionalSecrets])].filter((name) => env[name]);
  if (present.length) throw isolationError(`the web process must not hold ${present.join(", ")}`);
  if (env.RESEARCH_FIXTURE_TESTING) throw isolationError("RESEARCH_FIXTURE_TESTING is for test harnesses only");
  if (!env.RESEARCH_WEB_DATABASE_URL) throw isolationError("RESEARCH_WEB_DATABASE_URL is not configured");
  if (!env.RESEARCH_CREDENTIAL_PUBLIC_KEY) throw isolationError("RESEARCH_CREDENTIAL_PUBLIC_KEY is not configured");
}

/**
 * Checks the database login a pool actually uses. The web login must reach research_app and nothing more:
 * no superuser, BYPASSRLS, CREATEROLE, schema ownership, admin option or membership of research_worker.
 * The worker login must reach research_worker and must not be a superuser or owner.
 */
export async function assertLoginRole(db: Db, tier: "web" | "worker" | "retention") {
  const r = (await db.query(
    `select r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb, r.rolreplication,
            pg_has_role(current_user, 'research_worker', 'MEMBER') as worker, pg_has_role(current_user, 'research_app', 'MEMBER') as app,
            pg_has_role(current_user, 'research_identity_broker', 'MEMBER') as broker,
            coalesce((select pg_has_role(current_user, oid, 'MEMBER') from pg_roles where rolname='research_bridge_verifier'),false) as bridge_verifier,
            coalesce((select pg_has_role(current_user, oid, 'MEMBER') from pg_roles where rolname='research_retention'),false) as retention,
            exists (select 1 from pg_namespace n where n.nspname = 'research' and pg_has_role(current_user, n.nspowner, 'MEMBER')) as owner,
            exists (select 1 from pg_auth_members m where m.member = r.oid and m.admin_option) as admin
       from pg_roles r where r.rolname = current_user`)).rows[0];
  if (!r) throw isolationError("cannot inspect the database login");
  const bad = [r.rolsuper && "superuser", r.rolbypassrls && "BYPASSRLS", r.rolcreaterole && "CREATEROLE", r.owner && "schema owner", r.admin && "role admin option"].filter(Boolean);
  if (r.bridge_verifier) bad.push("member of research_bridge_verifier");
  if (r.broker) bad.push("member of research_identity_broker");
  if (tier === "retention") {
    if (!r.retention || r.app || r.worker || r.rolcreatedb || r.rolreplication) bad.push("expected a dedicated retention login");
  } else if (r.retention) bad.push("member of research_retention");
  if (tier === "web") {
    if (r.worker) bad.push("member of research_worker");
    if (!r.app) bad.push("not a member of research_app");
  } else if (tier === "worker" && !r.worker) bad.push("not a member of research_worker");
  if (bad.length) throw isolationError(`the ${tier} database login is ${bad.join(", ")}`);
}

export async function verifyStore(db: Db) {
  const { rows } = await db.query(
    `select (select value from research.store_meta where key = 'store') as store,
            (select value from research.store_meta where key = 'integration_environment') as environment,
            to_regclass('public.businesses') is not null as operational,
            (select rolsuper from pg_roles where rolname = current_user) as superuser`,
  ).catch(() => ({ rows: [] as any[] }));
  if (rows[0]?.store !== "threadflo_research") throw new ResearchError("database is not a Threadflo research store", "not_isolated", 503);
  const storedEnvironment = rows[0].environment ?? "research";
  if (storedEnvironment !== integrationEnvironment()) throw new ResearchError(`database environment is ${storedEnvironment}; this process is ${integrationEnvironment()}`, "not_isolated", 503);
  if (rows[0].operational) throw new ResearchError("research store shares a database with operational tables", "not_isolated", 503);
  if (rows[0].superuser && process.env.NODE_ENV === "production") throw new ResearchError("production research connections must not use a superuser", "not_isolated", 503);
}

const identitySession = Symbol.for("threadflo.research.identity-session");
type IdentityBoundDb = Db & { [identitySession]?: () => Promise<ResearchIdentityTicket | null> };

/** Request-scoped handle. The underlying pool and any caller-set database variables carry no identity. */
export function bindResearchIdentity(db: Db, issue: () => Promise<ResearchIdentityTicket | null>): Db {
  return new Proxy(db, { get(target, name) {
    if (name === identitySession) return issue;
    const value = Reflect.get(target, name);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

/** Every research read/write runs inside a transaction as a non-owner role with the actor set, so RLS applies. */
export async function withActor<T>(db: Db, actor: string, fn: (tx: Tx) => Promise<T>, role: Role = "research_app", isolation: "read committed" | "repeatable read" = "read committed"): Promise<T> {
  const issue = (db as IdentityBoundDb)[identitySession];
  const identity = issue && await issue();
  if (issue && (identity?.actor !== actor || role !== "research_app")) throw new AccessDenied("Researcher authorization is no longer current");
  const tx = await db.connect();
  try {
    // Repeatable read gives multi-query reads (profiles, comparisons) one consistent snapshot even while imports commit.
    await tx.query(isolation === "repeatable read" ? "begin isolation level repeatable read" : "begin");
    await tx.query(`set local role ${role}`);
    if (identity) {
      const { rows: [bound] } = await tx.query("select research.activate_actor_ticket($1) as actor", [identity.ticket]);
      if (bound?.actor !== actor) throw new AccessDenied("Researcher authorization is no longer current");
    } else {
      // Only the trusted collector and stores explicitly initialized as fixtures accept this setting.
      await tx.query("select set_config('research.actor', $1, true)", [actor]);
    }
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

/** A raw pooled connection: migrations (owner pool) and the worker claim step (collector pool). */
export async function asOwner<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try { return await fn(tx); } finally { tx.release(); }
}

export async function migrate(db: Db, { fixtureOnly = false }: { fixtureOnly?: boolean } = {}) {
  const { rows: [target] } = await db.query("select to_regclass('public.businesses') is not null or to_regclass('auth.users') is not null as operational");
  if (target.operational) throw new Error("Research migrations require a dedicated research database");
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
      throw new Error(`Research migration ${name} failed`, { cause: e });
    } finally { tx.release(); }
  }
  const registry = await import("./registry");
  await import("./adapters/index");
  const rules = registry.listAdapters().map(({ manifest }) => ({
    provider: manifest.id, paths: manifest.sensitivePaths, identifiers: manifest.identifierSemantics ?? [],
  }));
  await db.query(`insert into research.privacy_rules(provider,paths,identifiers)
    select x.provider,x.paths,x.identifiers from jsonb_to_recordset($1::jsonb) as x(provider text,paths jsonb,identifiers jsonb)
    on conflict (provider) do update set paths=excluded.paths,identifiers=excluded.identifiers`, [JSON.stringify(rules)]);
  if (fixtureOnly) {
    const { rows: [server] } = await db.query("select inet_server_addr() <<= inet '127.0.0.0/8' or inet_server_addr() = inet '::1' as loopback");
    if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV || !server?.loopback)
      throw new Error("Development identity can only be initialized on a loopback fixture store");
    await db.query("insert into research.store_meta(key,value) values ('fixture_identity','enabled') on conflict (key) do nothing");
  }
}
