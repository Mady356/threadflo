#!/usr/bin/env node
/**
 * Start (if needed) a throwaway loopback PostgreSQL for the External Intelligence
 * fixture and create the isolated database. Never touches a hosted database.
 *   node scripts/external-intelligence-local-db.mjs        # start + create
 *   node scripts/external-intelligence-local-db.mjs stop   # stop the throwaway cluster
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

export const DATABASE_URL = process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL || "postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001";
const url = new URL(DATABASE_URL);
if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Loopback databases only");
const port = url.port || "5432";
const dbName = url.pathname.slice(1);
const dataDir = resolve(".tmp/external-intelligence-pg");

function bin(name) {
  if (process.env.PG_BIN) return resolve(process.env.PG_BIN, name);
  try {
    return resolve(execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim(), name);
  } catch {}
  const root = "/usr/lib/postgresql";
  if (existsSync(root)) {
    const v = readdirSync(root).sort((a, b) => Number(b) - Number(a))[0];
    if (v && existsSync(`${root}/${v}/bin/${name}`)) return `${root}/${v}/bin/${name}`;
  }
  return name;
}
// initdb refuses root; run the server as the postgres user in containers.
const asRoot = typeof process.getuid === "function" && process.getuid() === 0;
function pg(name, args, opts = {}) {
  const cmd = asRoot ? ["runuser", ["-u", "postgres", "--", bin(name), ...args]] : [bin(name), args];
  return spawnSync(cmd[0], cmd[1], { encoding: "utf8", ...opts });
}
const ready = () => pg("pg_isready", ["-h", url.hostname, "-p", port]).status === 0;

export function startDatabase() {
  if (!ready()) {
    if (!existsSync(`${dataDir}/PG_VERSION`)) {
      mkdirSync(dataDir, { recursive: true });
      if (asRoot) execFileSync("chown", ["-R", "postgres", resolve(".tmp/external-intelligence-pg")]);
      const init = pg("initdb", ["-D", dataDir, "-U", "postgres", "--auth=trust", "-E", "UTF8"]);
      if (init.status !== 0) throw new Error(`initdb failed: ${init.stderr}`);
    }
    const start = pg("pg_ctl", ["-D", dataDir, "-l", `${dataDir}/server.log`, "-o", `-p ${port} -k /tmp -c listen_addresses=127.0.0.1`, "-w", "start"]);
    if (start.status !== 0) throw new Error(`Postgres did not start: ${start.stderr || start.stdout}`);
  }
  const exists = pg("psql", ["-h", url.hostname, "-p", port, "-U", "postgres", "-tAc", `select 1 from pg_database where datname='${dbName}'`]);
  if (exists.stdout.trim() !== "1") {
    const created = pg("createdb", ["-h", url.hostname, "-p", port, "-U", "postgres", dbName]);
    if (created.status !== 0) throw new Error(`createdb failed: ${created.stderr}`);
  }
  return DATABASE_URL;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv[2] === "stop") {
    const r = pg("pg_ctl", ["-D", dataDir, "-m", "fast", "stop"]);
    console.log(r.stdout || r.stderr);
  } else console.log(`External Intelligence fixture database ready: ${startDatabase()}`);
}
