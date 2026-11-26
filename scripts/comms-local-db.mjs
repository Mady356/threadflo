// Private, loopback-only PostgreSQL for Communications tests and local dev.
//
// Runs a throwaway cluster under .threadflo-local/ (git-ignored) on a fixed
// port with a Unix socket in the same folder, so nothing touches a system
// Postgres service. Databases are always named threadflo_production_isolated_*
// so the existing Production test guard accepts them and nothing else.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import pg from "pg";
import { applyFullChain } from "./full-chain-schema.mjs";

const ROOT = resolve(new URL("..", import.meta.url).pathname);
export const LOCAL_DIR = join(ROOT, ".threadflo-local");
const DATA = join(LOCAL_DIR, "pg");
// macOS limits Unix socket paths to 103 bytes. Managed worktree paths exceed
// that; keep only the socket in a short, private, checkout-specific temp path.
const SOCKET_DIR = join(tmpdir(), `tfpg-${createHash('sha256').update(ROOT).digest('hex').slice(0,12)}`);
export const PORT = Number(process.env.THREADFLO_LOCAL_PG_PORT || 55432);
const PG_USER=process.env.THREADFLO_LOCAL_PG_USER||"postgres";

function bin(name) {
  for (const dir of ["/opt/homebrew/opt/postgresql@17/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/lib/postgresql/17/bin"]) {
    if (existsSync(join(dir, name))) return join(dir, name);
  }
  return name;
}

export function databaseUrl(name) {
  return `postgresql://${encodeURIComponent(PG_USER)}@127.0.0.1:${PORT}/${name}`;
}

/** Starts the private cluster if needed. Idempotent. */
export async function ensureCluster() {
  mkdirSync(LOCAL_DIR, { recursive: true });
  mkdirSync(SOCKET_DIR, { recursive: true, mode: 0o700 });
  if (!existsSync(join(DATA, "PG_VERSION"))) {
    execFileSync(bin("initdb"), ["-D", DATA, "-U", PG_USER, "--auth=trust", "-E", "UTF8", "--no-instructions"], { stdio: "ignore" });
  }
  const status = spawnSync(bin("pg_ctl"), ["-D", DATA, "status"], { stdio: "ignore" });
  if (status.status !== 0) {
    execFileSync(bin("pg_ctl"), [
      "-D", DATA, "-l", join(LOCAL_DIR, "pg.log"), "-w", "start",
      "-o", `-p ${PORT} -k ${SOCKET_DIR} -c listen_addresses=127.0.0.1`,
    ], { stdio: "ignore" });
  }
  const admin = new pg.Client({ connectionString: databaseUrl("postgres") });
  await admin.connect();
  // Supabase platform roles referenced by grants in the migrations.
  await admin.query(`do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  end $$;`);
  await admin.end();
}

export function stopCluster() {
  spawnSync(bin("pg_ctl"), ["-D", DATA, "-m", "fast", "stop"], { stdio: "ignore" });
}

/** Creates (or recreates) an isolated database with the full migration chain. */
export async function createDatabase(name, { fresh = true } = {}) {
  if (!/^threadflo_production_isolated_[a-z0-9_]+$/.test(name)) throw Error("Refusing a database name outside threadflo_production_isolated_*");
  await ensureCluster();
  const admin = new pg.Client({ connectionString: databaseUrl("postgres") });
  await admin.connect();
  const exists = (await admin.query("select 1 from pg_database where datname = $1", [name])).rowCount > 0;
  if (exists && !fresh) {
    await admin.end();
    return { url: databaseUrl(name), created: false };
  }
  if (exists) await admin.query(`drop database ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();

  const db = new pg.Client({ connectionString: databaseUrl(name) });
  await db.connect();
  await db.query("create extension if not exists pg_trgm");
  // The full current migration chain (Production, Sales, Purchase, More, Communications, Vision, security),
  // so share/communications code runs against the same schema the application uses.
  try {
    await applyFullChain(db, { root: ROOT });
  } catch (e) {
    await db.end();
    throw e;
  }
  await db.end();
  return { url: databaseUrl(name), created: true };
}
