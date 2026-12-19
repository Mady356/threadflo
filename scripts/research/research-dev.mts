/**
 * Local Research Explorer with a persistent throwaway PostgreSQL cluster and SYNTHETIC providers.
 * Never touches Supabase, staging or production.  npm run research:dev  → http://localhost:3190/internal/research
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixturePublicEnv, fixtureWorkerEnv, fixtureBusinessId } from "./fixture-config";

const webOnly = process.argv.includes("--web-only");
const collectorOnly = process.argv.includes("--collector-only");
if (webOnly && collectorOnly) throw new Error("Choose --web-only or --collector-only");
const root = process.env.RESEARCH_DEV_DIR || join(process.cwd(), ".research-dev");
if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV || process.env.VERCEL_GIT_PULL_REQUEST_ID) throw new Error("Research development fixtures cannot run in production or hosted previews");
const data = join(root, "pg"), port = Number(process.env.RESEARCH_DEV_PG_PORT || 55432), appPort = process.env.PORT || "3190";
mkdirSync(root, { recursive: true });
// Sealing key pair: the public half goes to the web process, the private half only to the worker.
const privFile = join(root, "sealing-private.key"), pubFile = join(root, "sealing-public.key");
if (!existsSync(privFile)) {
  const { generateSealingKeyPair } = await import("../../lib/research/sealing");
  const k = generateSealingKeyPair();
  writeFileSync(privFile, k.privateKey, { mode: 0o600 });
  writeFileSync(pubFile, k.publicKey);
}
const db = (user: string) => `postgresql://${user}@127.0.0.1:${port}/research_dev`;
const base = {
  ...process.env, ...fixturePublicEnv, RESEARCH_SIMULATORS: "1", RESEARCH_SHOPIFY_ALL_ORDERS: "0",
  NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "", NEXT_PUBLIC_OPERATIONAL_BACKEND: "", DATABASE_URL: "",
  SATVASEEKR_STRICT_ENV: "", SATVASEEKR_APP_ENV: "development", BRIDGE_USE_MEMORY: "1",
  RESEARCH_FIXTURE_STATE_FILE: join(root, "fixture-state.json"), RESEARCH_CREDENTIAL_PUBLIC_KEY: readFileSync(pubFile, "utf8").trim(), RESEARCH_DEV_FAULTS_FILE: join(root, "faults.json"),
};
for (const k of ["RESEARCH_DATABASE_URL", "RESEARCH_WORKER_DATABASE_URL", "RESEARCH_IDENTITY_DATABASE_URL", "RESEARCH_IDENTITY_BROKER_ORIGIN", "RESEARCH_BRIDGE_VERIFIER_DATABASE_URL", "RESEARCH_RETENTION_DATABASE_URL", "RESEARCH_REFRESH_HMAC_KEY", "RESEARCH_CREDENTIAL_PRIVATE_KEYS", "RESEARCH_CREDENTIAL_KEY", "RESEARCH_FIXTURE_TESTING", "RESEARCH_LIVE_MODE", "RESEARCH_LIVE_AUTHORIZATION_REF", "RESEARCH_SHOPIFY_CLIENT_SECRET", "RESEARCH_RAZORPAY_CLIENT_SECRET", "ZOHO_RESEARCH_CLIENT_SECRET", "RESEARCH_TALLY_BRIDGE_ORIGIN", "RESEARCH_TALLY_BRIDGE_TOKEN"]) delete (base as Record<string, unknown>)[k];
// Remove inherited regional/provider app configuration before applying synthetic worker secrets.
for (const name of Object.keys(base)) if (/^(?:RESEARCH_[A-Z0-9_]*CLIENT_(?:ID|SECRET)(?:_[A-Z0-9_]+)?|ZOHO_RESEARCH_CLIENT_(?:ID|SECRET)(?:_[A-Z0-9_]+)?)$/.test(name) && !Object.hasOwn(fixturePublicEnv, name)) delete (base as Record<string, unknown>)[name];
// The web process gets the research_web login and the public key only; it refuses to start with anything more.
const webEnv = {
  ...base, SATVASEEKR_EXPECTED_DB_HINT: "", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development",
  RESEARCH_WEB_DATABASE_URL: db("research_web"), RESEARCH_EXPLORER_ENABLED: "1", RESEARCH_ISOLATED_WEB: "1", RESEARCH_DEV_IDENTITY: "1", RESEARCH_DEV_USER: "user-alice", NEXT_DIST_DIR: process.env.NEXT_DIST_DIR || ".next-research",
};
const workerEnv = { ...base, ...fixtureWorkerEnv, RESEARCH_SHOPIFY_METAOBJECT_TYPE: "textile_spec", RESEARCH_WORKER_DATABASE_URL: db("research_collector"), RESEARCH_CREDENTIAL_PRIVATE_KEYS: readFileSync(privFile, "utf8").trim(), RESEARCH_SIMULATORS: "1" };
if (collectorOnly) {
  if (!existsSync(join(data, "PG_VERSION")) || spawnSync("pg_ctl", ["-D", data, "status"], { stdio: "ignore" }).status !== 0)
    throw new Error("Start the matching fixture web/database process with npm run research:dev -- --web-only");
  const args = process.argv.slice(2).filter(arg => arg !== "--collector-only");
  if (!args.includes("--once") && !args.includes("--session")) args.unshift("--session");
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/research/research-worker.mts", ...args], { stdio: "inherit", env: workerEnv });
  process.on("SIGINT", () => child.kill("SIGINT"));
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  try {
    const [code] = await once(child, "exit");
    process.exit(code ?? 1);
  } catch {
    throw new Error("Fixture collector could not start");
  }
}
const env = base;
if (!existsSync(join(data, "PG_VERSION"))) execFileSync("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "--no-sync"], { stdio: "inherit", env: { ...env, LC_ALL: "C" } });
if (spawnSync("pg_ctl", ["-D", data, "status"]).status !== 0)
  execFileSync("pg_ctl", ["-D", data, "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`, "-l", join(root, "pg.log"), "-w", "start"], { stdio: "inherit", env: { ...process.env, LC_ALL: "C" } });
const pg = (await import("pg")).default;
const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", database: "postgres" });
await admin.connect();
if (!(await admin.query("select 1 from pg_database where datname = 'research_dev'")).rowCount) await admin.query("create database research_dev");
await admin.end();
const { createResearchPool, migrate } = await import("../../lib/research/db");
const owner = createResearchPool(db("postgres"));
await migrate(owner, { fixtureOnly: true });
if (!(await owner.query("select 1 from research.researchers limit 1")).rowCount) {
  const r = async (ext: string, name: string) => (await owner.query("insert into research.researchers(external_user_id, display_name) values ($1,$2) returning id", [ext, name])).rows[0].id;
  const alice = await r("user-alice", "Alice (synthetic researcher)"), bob = await r("user-bob", "Bob (synthetic researcher)");
  await r("user-nobody", "Nobody (no grants)");
  const t = async (label: string) => (await owner.query("insert into research.tenants(label, consent_reference, consent_recorded_at) values ($1, 'SYNTHETIC-LOCAL-CONSENT', now()) returning id", [label])).rows[0].id;
  const t1 = await t("Synthetic Merchant One"), t2 = await t("Synthetic Merchant Two");
  const g = (res: string, ten: string, s: string[]) => owner.query("insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,$3,'research-dev','local synthetic review')", [res, ten, s]);
  await g(alice, t1, ["read", "import", "export", "sensitive", "manage", "delete"]);
  await g(alice, t2, ["read"]);
  await g(bob, t2, ["read", "import", "manage", "export"]);
  console.log("seeded synthetic researchers (user-alice, user-bob, user-nobody) and tenants");
}
await owner.query("update research.tenants set operational_business_id=$1 where consent_reference='SYNTHETIC-LOCAL-CONSENT' and label='Synthetic Merchant One'", [fixtureBusinessId]);
await owner.end();
if (process.argv.includes("--setup-only")) process.exit(0);
console.log(`\nResearch Explorer (SYNTHETIC, local only): http://localhost:${appPort}/internal/research\nSign in with any email + 8-char password (local test mode).\n`);
const worker = webOnly ? undefined : spawn(process.execPath, ["--import", "tsx", "scripts/research/research-worker.mts"], { stdio: "inherit", env: workerEnv });
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "localhost", "-p", appPort], { stdio: "inherit", env: webEnv });
const stop = () => { worker?.kill("SIGTERM"); next.kill("SIGTERM"); spawnSync("pg_ctl", ["-D", data, "-m", "fast", "stop"], { stdio: "ignore" }); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
next.on("exit", stop);
