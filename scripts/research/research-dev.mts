/**
 * Local Research Explorer with a persistent throwaway PostgreSQL cluster and SYNTHETIC providers.
 * Never touches Supabase, staging or production.  npm run research:dev  → http://localhost:3190/internal/research
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

const root = join(process.cwd(), ".research-dev");
const data = join(root, "pg"), port = Number(process.env.RESEARCH_DEV_PG_PORT || 55432), appPort = process.env.PORT || "3190";
mkdirSync(root, { recursive: true });
const keyFile = join(root, "credential.key");
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64"), { mode: 0o600 });
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "", NEXT_PUBLIC_OPERATIONAL_BACKEND: "", DATABASE_URL: "",
  SATVASEEKR_STRICT_ENV: "", SATVASEEKR_EXPECTED_DB_HINT: "", SATVASEEKR_APP_ENV: "development", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development", BRIDGE_USE_MEMORY: "1",
  RESEARCH_DATABASE_URL: `postgresql://postgres@127.0.0.1:${port}/research_dev`, RESEARCH_CREDENTIAL_KEY: readFileSync(keyFile, "utf8").trim(),
  RESEARCH_EXPLORER_ENABLED: "1", RESEARCH_DEV_IDENTITY: "1", RESEARCH_DEV_USER: "user-alice", RESEARCH_SIMULATORS: "1",
  RESEARCH_DEV_FAULTS_FILE: join(root, "faults.json"), NEXT_DIST_DIR: ".next-research",
};
if (!existsSync(join(data, "PG_VERSION"))) execFileSync("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "--no-sync"], { stdio: "ignore", env: { ...env, LC_ALL: "C" } });
if (spawnSync("pg_ctl", ["-D", data, "status"]).status !== 0)
  execFileSync("pg_ctl", ["-D", data, "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`, "-l", join(root, "pg.log"), "-w", "start"], { stdio: "ignore", env: { ...process.env, LC_ALL: "C" } });
const pg = (await import("pg")).default;
const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", database: "postgres" });
await admin.connect();
if (!(await admin.query("select 1 from pg_database where datname = 'research_dev'")).rowCount) await admin.query("create database research_dev");
await admin.end();
Object.assign(process.env, env);
const { createResearchPool, migrate } = await import("../../lib/research/db");
const db = createResearchPool(env.RESEARCH_DATABASE_URL);
await migrate(db);
if (!(await db.query("select 1 from research.researchers limit 1")).rowCount) {
  const r = async (ext: string, name: string) => (await db.query("insert into research.researchers(external_user_id, display_name) values ($1,$2) returning id", [ext, name])).rows[0].id;
  const alice = await r("user-alice", "Alice (synthetic researcher)"), bob = await r("user-bob", "Bob (synthetic researcher)");
  await r("user-nobody", "Nobody (no grants)");
  const t = async (label: string) => (await db.query("insert into research.tenants(label, consent_reference, consent_recorded_at) values ($1, 'SYNTHETIC-LOCAL-CONSENT', now()) returning id", [label])).rows[0].id;
  const t1 = await t("Synthetic Merchant One"), t2 = await t("Synthetic Merchant Two");
  const g = (res: string, ten: string, s: string[]) => db.query("insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,$3,'research-dev','local synthetic review')", [res, ten, s]);
  await g(alice, t1, ["read", "import", "export", "sensitive", "manage", "delete"]);
  await g(alice, t2, ["read"]);
  await g(bob, t2, ["read", "import", "manage", "export"]);
  console.log("seeded synthetic researchers (user-alice, user-bob, user-nobody) and tenants");
}
await db.end();
if (process.argv.includes("--setup-only")) process.exit(0);
console.log(`\nResearch Explorer (SYNTHETIC, local only): http://localhost:${appPort}/internal/research\nSign in with any email + 8-char password (local test mode).\n`);
const worker = spawn("node", ["--import", "tsx", "scripts/research/research-worker.mts"], { stdio: "inherit", env });
const next = spawn("npx", ["next", "dev", "-p", appPort], { stdio: "inherit", env });
const stop = () => { worker.kill("SIGTERM"); next.kill("SIGTERM"); spawnSync("pg_ctl", ["-D", data, "-m", "fast", "stop"], { stdio: "ignore" }); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
next.on("exit", stop);
