/**
 * Isolated local real-provider research environment (separate from the synthetic `research:dev` launcher).
 *
 *   npm run research:local -- init                      research DB container, migrations, dedicated logins, keys in Keychain
 *   npm run research:local -- release <commit>          reproducible release image + release-scoped worker login
 *   npm run research:local -- session <provider> [shop] start the egress proxy and one bounded collector session
 *   npm run research:local -- verify <commit> <provider> [shop]   reviewer check of the running release (local-release.mts)
 *   npm run research:local -- web                       broker + Explorer (production build) + HTTPS on https://research.localhost:8443
 *   npm run research:local -- stop | emergency-stop | backup | status
 *
 * Secrets are generated here and kept in the macOS login Keychain under account `threadflo-research-local`. They are never
 * printed or written to disk. Live mode stays `disabled` unless RESEARCH_LIVE_MODE=authorized is set for an approved session.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer as createHttpsServer } from "node:https";
import { request as httpRequest } from "node:http";
import { readFileSync } from "node:fs";
import pg from "pg";
import { generateSealingKeyPair } from "../../lib/research/sealing";
import { egressAllowlist } from "../../lib/research/egress-proxy";
import { systemBin } from "./local-release.mts";

const ACCOUNT = "threadflo-research-local";
const COMPOSE = ["compose", "-p", "threadflo-research-local", "-f", "deploy/research-local/compose.yaml"];
let DB_PORT = Number(process.env.RESEARCH_LOCAL_DB_PORT ?? "56432");
const STATE = ".research-local";
const sh = (cmd: string, args: string[], env?: NodeJS.ProcessEnv) => execFileSync(systemBin(cmd), args, { encoding: "utf8", env: env ?? process.env, stdio: ["ignore", "pipe", "pipe"] }).trim();

const keychain = {
  get(name: string): string | undefined {
    try { return sh("security", ["find-generic-password", "-a", ACCOUNT, "-s", name, "-w"]); } catch { return undefined; }
  },
  // shortcut: `security -w <value>` puts the value in argv for a moment; acceptable on this single-user Mac, use a vault for hosted.
  set(name: string, value: string) { sh("security", ["add-generic-password", "-U", "-a", ACCOUNT, "-s", name, "-w", value]); },
  ensure(name: string, make: () => string) { return this.get(name) ?? (this.set(name, make()), this.get(name)!); },
  need(name: string) {
    const v = this.get(name);
    if (!v) throw new Error(`Keychain item ${name} (account ${ACCOUNT}) is missing; see the owner checklist`);
    return v;
  },
};
const password = () => randomBytes(24).toString("base64url");
const url = (login: string, pw: string, host = "127.0.0.1", port = DB_PORT) => `postgresql://${login}:${encodeURIComponent(pw)}@${host}:${port}/research`;
const composeEnv = (extra: Record<string, string> = {}) => ({
  ...process.env, RESEARCH_LOCAL_OWNER_PASSWORD: keychain.need("owner-db-password"), RESEARCH_LOCAL_IMAGE: extra.RESEARCH_LOCAL_IMAGE ?? "unset",
  RESEARCH_EGRESS_PROVIDER: extra.RESEARCH_EGRESS_PROVIDER ?? "unset", RESEARCH_WORKER_DATABASE_URL: "unset", RESEARCH_CREDENTIAL_PRIVATE_KEYS: "unset",
  RESEARCH_CREDENTIAL_PUBLIC_KEY: "unset", ...extra,
});
async function owner<T>(fn: (c: pg.Client) => Promise<T>) {
  containerPort();
  const c = new pg.Client({ connectionString: url("research_owner", keychain.need("owner-db-password")) });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}
/** Connect only to this project's container: read the published port from Docker, never assume it. */
function containerPort() {
  const mapped = sh("docker", [...COMPOSE, "port", "db", "5432"], composeEnv());
  const m = /^127\.0\.0\.1:(\d+)$/.exec(mapped);
  if (!m) throw new Error(`research DB container is not published on loopback (${mapped || "not running"})`);
  DB_PORT = Number(m[1]);
}
async function waitForDb() {
  containerPort();
  for (let i = 0; i < 60; i++) {
    try { await owner((c) => c.query("select 1")); return; } catch { await new Promise((r) => setTimeout(r, 1000)); }
  }
  throw new Error("research DB container did not become ready");
}
/** Dedicated login: exactly one group, no inherited owner capability. Password rotates on every call. */
async function login(c: pg.Client, name: string, group: string) {
  const pw = password();
  await c.query(`do $$ begin if not exists (select from pg_roles where rolname = '${name}') then
    create role ${name} login nosuperuser nocreatedb nocreaterole nobypassrls noreplication; end if; end $$`);
  await c.query(`alter role ${name} with login password '${pw.replace(/'/g, "''")}'`);
  await c.query(`grant ${group} to ${name}`);
  keychain.set(`db-${name}`, pw);
}

async function init() {
  keychain.ensure("owner-db-password", password);
  const keys = keychain.get("sealing-private-key") ? null : generateSealingKeyPair();
  if (keys) { keychain.set("sealing-private-key", keys.privateKey); keychain.set("sealing-public-key", keys.publicKey); }
  keychain.ensure("refresh-hmac-key", () => randomBytes(48).toString("base64url"));
  sh("docker", [...COMPOSE, "up", "-d", "db"], composeEnv({ RESEARCH_LOCAL_DB_PORT: String(DB_PORT) }));
  await waitForDb();
  const env = { ...process.env, RESEARCH_DATABASE_URL: url("research_owner", keychain.need("owner-db-password")) };
  const { migrate, createResearchPool } = await import("../../lib/research/db");
  const pool = createResearchPool(env.RESEARCH_DATABASE_URL);
  await migrate(pool);
  await pool.end();
  await owner(async (c) => {
    // The fixture-era generic logins exist from migrations; they get no password here, so they cannot authenticate.
    await c.query("alter role research_web nologin; alter role research_collector nologin");
    await login(c, "ttt_web", "research_app");
    await login(c, "ttt_broker", "research_identity_broker");
    await login(c, "ttt_retention", "research_retention");
    const { rows } = await c.query(`select rolname from pg_roles where rolname like 'ttt_%' or rolname like 'rw_%' order by 1`);
    const fixture = (await c.query("select exists (select from research.store_meta where key='fixture_identity') as f")).rows[0].f;
    if (fixture) throw new Error("this store carries a fixture identity marker; it must never be used for real providers");
    console.log(JSON.stringify({ initialized: true, db: `127.0.0.1:${DB_PORT}/research`, logins: rows.map((r) => r.rolname), liveAuthorization: "not recorded" }));
  });
}

async function release(commit: string) {
  const { build } = await import("./local-release.mts");
  const record = build(commit);
  const worker = `rw_${record.commit.slice(0, 12)}`;
  await owner((c) => login(c, worker, "research_worker"));
  mkdirSync(STATE, { recursive: true });
  writeFileSync(join(STATE, "current-release.json"), JSON.stringify({ commit: record.commit, image: record.image, imageId: record.imageId, workerLogin: worker }, null, 2));
  console.log(JSON.stringify({ commit: record.commit, image: record.image, buildDigest: record.imageId, bundles: record.bundles, workerLogin: worker,
    next: "start a session with live disabled, then the reviewer runs verify and the owner records research.trial_deployments" }, null, 2));
}

function current() {
  const f = join(STATE, "current-release.json");
  if (!existsSync(f)) throw new Error("no release built; run `release <commit>` first");
  return JSON.parse(readFileSync(f, "utf8")) as { commit: string; image: string; imageId: string; workerLogin: string };
}

function session(provider: string, shop?: string) {
  egressAllowlist(provider, shop); // reviewed provider and host only
  const r = current();
  const secrets: Record<string, string | undefined> = {
    // Only the session's own data centre client: zoho.books.com → ZOHO_RESEARCH_CLIENT_*_COM.
    ...Object.fromEntries(["in", "com"].flatMap((dc) => provider === `zoho.books.${dc}` ? [
      [`ZOHO_RESEARCH_CLIENT_ID_${dc.toUpperCase()}`, keychain.get(`ZOHO_RESEARCH_CLIENT_ID_${dc.toUpperCase()}`)],
      [`ZOHO_RESEARCH_CLIENT_SECRET_${dc.toUpperCase()}`, keychain.get(`ZOHO_RESEARCH_CLIENT_SECRET_${dc.toUpperCase()}`)]] : [])),
    RESEARCH_SHOPIFY_CLIENT_ID: provider === "shopify.research" ? keychain.get("RESEARCH_SHOPIFY_CLIENT_ID") : undefined,
    RESEARCH_SHOPIFY_CLIENT_SECRET: provider === "shopify.research" ? keychain.get("RESEARCH_SHOPIFY_CLIENT_SECRET") : undefined,
    RESEARCH_RAZORPAY_CLIENT_ID: provider === "razorpay.research" ? keychain.get("RESEARCH_RAZORPAY_CLIENT_ID") : undefined,
    RESEARCH_RAZORPAY_CLIENT_SECRET: provider === "razorpay.research" ? keychain.get("RESEARCH_RAZORPAY_CLIENT_SECRET") : undefined,
  };
  const env = composeEnv({
    RESEARCH_LOCAL_IMAGE: r.image, RESEARCH_EGRESS_PROVIDER: provider, RESEARCH_EGRESS_SHOP: shop ?? "",
    RESEARCH_WORKER_DATABASE_URL: url(r.workerLogin, keychain.need(`db-${r.workerLogin}`), "db", 5432),
    RESEARCH_CREDENTIAL_PRIVATE_KEYS: keychain.need("sealing-private-key"), RESEARCH_CREDENTIAL_PUBLIC_KEY: keychain.need("sealing-public-key"),
    RESEARCH_REFRESH_HMAC_KEY: keychain.need("refresh-hmac-key"),
    // Live access opens only when the owner passes both values for an exactly approved trial.
    RESEARCH_LIVE_MODE: process.env.RESEARCH_LIVE_MODE === "authorized" ? "authorized" : "disabled",
    RESEARCH_LIVE_AUTHORIZATION_REF: process.env.RESEARCH_LIVE_MODE === "authorized" ? process.env.RESEARCH_LIVE_AUTHORIZATION_REF ?? "" : "",
    ...Object.fromEntries(Object.entries(secrets).filter(([, v]) => v).map(([k, v]) => [k, v!])),
  });
  sh("docker", [...COMPOSE, "--profile", "session", "up", "-d", "--force-recreate", "egress-proxy", "collector"], env);
  console.log(JSON.stringify({ session: "started", provider, shop: shop ?? null, release: r.commit, live: env.RESEARCH_LIVE_MODE,
    logs: "docker compose -p threadflo-research-local logs -f collector egress-proxy" }));
}

function web() {
  const r = current();
  const port = 3290, brokerPort = 3293;
  const certDir = join(STATE, "tls");
  if (!existsSync(join(certDir, "cert.pem"))) {
    mkdirSync(certDir, { recursive: true });
    sh("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", "/CN=research.localhost",
      "-addext", "subjectAltName=DNS:research.localhost", "-keyout", join(certDir, "key.pem"), "-out", join(certDir, "cert.pem")]);
    console.log(`Trust ${join(certDir, "cert.pem")} once in Keychain Access (owner checklist L3).`);
  }
  if (!existsSync(join(certDir, "broker-cert.pem")))
    sh("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", "/CN=127.0.0.1",
      "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", join(certDir, "broker-key.pem"), "-out", join(certDir, "broker-cert.pem")]);
  const releaseDir = join(STATE, "web", r.commit.slice(0, 12));
  if (!existsSync(releaseDir)) sh("git", ["worktree", "add", "--detach", releaseDir, r.commit]);
  if (!existsSync(join(releaseDir, "node_modules"))) sh("ln", ["-s", join(process.cwd(), "node_modules"), join(releaseDir, "node_modules")]);
  const supabaseOrigin = keychain.need("identity-supabase-origin"), supabaseKey = keychain.need("identity-supabase-public-key");
  const identityEnv = supabaseOrigin === "https://hedaspnaeqwekzdeuukd.supabase.co" ? "production" : "staging";
  const webEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_DIST_DIR: ".next-research-local",
    // The app's environment-binding check requires the declared environment to match the identity project
    // (production = heda…, owner decision 29 Nov 2026). The broker only verifies sign-ins; nothing is written there.
    SATVASEEKR_APP_ENV: identityEnv, NEXT_PUBLIC_SATVASEEKR_APP_ENV: identityEnv, NEXT_PUBLIC_OPERATIONAL_BACKEND: "supabase",
    RESEARCH_EXPLORER_ENABLED: "1", RESEARCH_ISOLATED_WEB: "1",
    RESEARCH_WEB_DATABASE_URL: url("ttt_web", keychain.need("db-ttt_web")), RESEARCH_CREDENTIAL_PUBLIC_KEY: keychain.need("sealing-public-key"),
    // The Explorer requires an HTTPS broker origin; a loopback TLS front with its own certificate, trusted only by this process.
    RESEARCH_IDENTITY_BROKER_ORIGIN: "https://127.0.0.1:8444", NODE_EXTRA_CA_CERTS: join(process.cwd(), certDir, "broker-cert.pem"), RESEARCH_OAUTH_CALLBACK_URL: "https://research.localhost:8443/api/internal/research/oauth/callback",
    NEXT_PUBLIC_SUPABASE_URL: supabaseOrigin, NEXT_PUBLIC_SUPABASE_ANON_KEY: supabaseKey,
    ZOHO_RESEARCH_CLIENT_ID_IN: keychain.get("ZOHO_RESEARCH_CLIENT_ID_IN") ?? "", ZOHO_RESEARCH_CLIENT_ID_COM: keychain.get("ZOHO_RESEARCH_CLIENT_ID_COM") ?? "",
    RESEARCH_SHOPIFY_CLIENT_ID: keychain.get("RESEARCH_SHOPIFY_CLIENT_ID") ?? "",
    RESEARCH_RAZORPAY_CLIENT_ID: keychain.get("RESEARCH_RAZORPAY_CLIENT_ID") ?? "",
  };
  if (!existsSync(join(releaseDir, ".next-research-local", "BUILD_ID")))
    execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { cwd: releaseDir, env: webEnv, stdio: "inherit" });
  const broker = spawn(process.execPath, ["--import", "tsx", "scripts/research/identity-broker.mts"], { cwd: releaseDir, stdio: "inherit", env: {
    PATH: process.env.PATH, NODE_ENV: "production", RESEARCH_IDENTITY_BROKER_PORT: String(brokerPort),
    RESEARCH_IDENTITY_DATABASE_URL: url("ttt_broker", keychain.need("db-ttt_broker")),
    RESEARCH_IDENTITY_SUPABASE_ORIGIN: supabaseOrigin, RESEARCH_IDENTITY_SUPABASE_PUBLIC_KEY: supabaseKey } });
  const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: releaseDir, stdio: "inherit", env: webEnv });
  // HTTPS on loopback for the OAuth browser redirect; proxies to the Explorer only.
  const tls = createHttpsServer({ key: readFileSync(join(certDir, "key.pem")), cert: readFileSync(join(certDir, "cert.pem")) }, (req, res) => {
    const up = httpRequest({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: { ...req.headers, "x-forwarded-proto": "https" } }, (u) => {
      res.writeHead(u.statusCode ?? 502, u.headers); u.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end());
    req.pipe(up);
  }).listen(8443, "127.0.0.1", () => console.log("Explorer: https://research.localhost:8443/internal/research"));
  // Broker TLS front: loopback only, forwards just the ticket endpoint.
  const brokerTls = createHttpsServer({ key: readFileSync(join(certDir, "broker-key.pem")), cert: readFileSync(join(certDir, "broker-cert.pem")) }, (req, res) => {
    if (req.method !== "POST" || req.url !== "/identity/ticket") { res.writeHead(404).end(); return; }
    const up = httpRequest({ host: "127.0.0.1", port: brokerPort, path: req.url, method: req.method, headers: req.headers }, (u) => {
      res.writeHead(u.statusCode ?? 502, u.headers); u.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end());
    req.pipe(up);
  }).listen(8444, "127.0.0.1");
  const stop = () => { broker.kill("SIGTERM"); next.kill("SIGTERM"); tls.close(); brokerTls.close(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}

async function emergencyStop() {
  // Collector and proxy first: removes all provider egress immediately.
  try { sh("docker", [...COMPOSE, "--profile", "session", "stop", "collector", "egress-proxy"], composeEnv()); } catch { /* already stopped */ }
  await owner(async (c) => {
    await c.query("update research.trial_provider_approvals set revoked_at = now() where revoked_at is null");
    await c.query("update research.trial_deployments set revoked_at = now() where revoked_at is null");
    await c.query("delete from research.store_meta where key = 'live_authorization'");
    const { rows } = await c.query("select rolname from pg_roles where rolname like 'rw_%'");
    for (const r of rows) await c.query(`alter role ${r.rolname} nologin`);
  });
  console.log(JSON.stringify({ emergencyStop: true, next: "revoke the provider-side grant in each provider console (owner checklist)" }));
}

function backup() {
  const dir = join(STATE, "backups");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `research-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`);
  // pg_dump runs inside the DB container; the custom-format dump stays on this Mac (FileVault-encrypted disk).
  const dump = execFileSync(systemBin("docker"), [...COMPOSE, "exec", "-T", "db", "pg_dump", "-U", "research_owner", "-Fc", "research"], { env: composeEnv(), maxBuffer: 1 << 30 });
  writeFileSync(file, dump, { mode: 0o600 });
  console.log(JSON.stringify({ backup: file, bytes: dump.length }));
}

const [cmd, a, b, c] = process.argv.slice(2);
try {
  if (cmd === "init") await init();
  else if (cmd === "release" && a) await release(a);
  else if (cmd === "session" && a) session(a, b);
  else if (cmd === "verify" && a && b) {
    const { verify } = await import("./local-release.mts");
    const result = verify(a, b, c);
    console.log(JSON.stringify(result, null, 2));
    if (result.problems.length) process.exit(1);
  }
  else if (cmd === "web") web();
  else if (cmd === "stop") sh("docker", [...COMPOSE, "--profile", "session", "stop"], composeEnv());
  else if (cmd === "emergency-stop") await emergencyStop();
  else if (cmd === "backup") backup();
  else if (cmd === "status") console.log(sh("docker", [...COMPOSE, "--profile", "session", "ps", "--format", "json"], composeEnv()));
  else { console.error("usage: init | release <commit> | session <provider> [shop] | verify <commit> <provider> [shop] | web | stop | emergency-stop | backup | status"); process.exit(2); }
} catch (e) {
  console.error(`research-local: ${(e as Error).message}`);
  process.exit(1);
}
