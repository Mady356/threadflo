/** Disposable review environment: normal Explorer routes + the standard research worker. */
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startCluster } from "../security-pg17-harness";
import { createResearchPool, migrate } from "../../lib/research/db";
import { generateSealingKeyPair } from "../../lib/research/sealing";

const cluster = await startCluster("logistics_explorer");
if (typeof cluster === "string") throw new Error(cluster);
const owner = createResearchPool(`postgresql://postgres@127.0.0.1:${cluster.port}/logistics_explorer`);
const port = process.env.LOGISTICS_EXPLORER_PORT ?? "3194";
const faultsFile = join(tmpdir(), `threadflo-logistics-faults-${process.pid}.json`);
const base: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "development", NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "", SUPABASE_DB_URL: "", DATABASE_URL: "", NEXT_PUBLIC_OPERATIONAL_BACKEND: "", SATVASEEKR_STRICT_ENV: "", SATVASEEKR_APP_ENV: "development", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development", BRIDGE_USE_MEMORY: "1", RESEARCH_DEV_FAULTS_FILE: faultsFile };
for (const key of ["RESEARCH_CREDENTIAL_PRIVATE_KEYS", "RESEARCH_CREDENTIAL_KEY", "RESEARCH_DATABASE_URL", "RESEARCH_WORKER_DATABASE_URL", "RESEARCH_WEB_DATABASE_URL", "RESEARCH_FIXTURE_TESTING", "RESEARCH_LIVE_MODE", "RESEARCH_LIVE_AUTHORIZATION_REF", "RESEARCH_LIVE_PROVIDERS"]) delete base[key];
const keys = generateSealingKeyPair();
const webEnv = { ...base, RESEARCH_WEB_DATABASE_URL: `postgresql://research_web@127.0.0.1:${cluster.port}/logistics_explorer`, RESEARCH_CREDENTIAL_PUBLIC_KEY: keys.publicKey, RESEARCH_DEV_IDENTITY: "1", RESEARCH_DEV_USER: "user-alice", RESEARCH_EXPLORER_ENABLED: "1", NEXT_DIST_DIR: ".next-logistics" };
const workerEnv = { ...base, RESEARCH_WORKER_DATABASE_URL: `postgresql://research_collector@127.0.0.1:${cluster.port}/logistics_explorer`, RESEARCH_CREDENTIAL_PUBLIC_KEY: keys.publicKey, RESEARCH_CREDENTIAL_PRIVATE_KEYS: keys.privateKey, RESEARCH_SIMULATORS: "1" };
let worker: ReturnType<typeof spawn> | undefined, web: ReturnType<typeof spawn> | undefined;
try {
  await migrate(owner, { fixtureOnly: true });
  for (const account of ["A", "B"]) {
    const actor = (await owner.query("insert into research.researchers(external_user_id,display_name) values ($1,$2) returning id", [account === "A" ? "user-alice" : "user-bob", `Synthetic logistics researcher ${account}`])).rows[0].id;
    const tenant = (await owner.query("insert into research.tenants(label,consent_reference,consent_recorded_at) values ($1,$2,now()) returning id", [`SYNTHETIC logistics merchant ${account}`, `SYNTHETIC-INT-RESEARCH-06-${account}`])).rows[0].id;
    await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'logistics-review','fixture-only review')", [actor, tenant, ["read", "import", "export", "manage", "delete", "sensitive"]]);
  }
  await owner.query("insert into research.researchers(external_user_id,display_name) values ('user-nobody','No research grants')");
  writeFileSync(faultsFile, "{}", { mode: 0o600 });
  worker = spawn(process.execPath, ["--import", "tsx", "scripts/research/research-worker.mts"], { stdio: "inherit", env: workerEnv });
  web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", port, "--hostname", "127.0.0.1"], { stdio: "inherit", env: webEnv });
  console.log(`SYNTHETIC standard-worker Explorer: http://127.0.0.1:${port}/internal/research (no provider connection pre-seeded)`);
  await new Promise<void>(resolve => {
    web!.once("exit", () => resolve()); worker!.once("exit", () => resolve());
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve());
  });
} finally {
  web?.kill("SIGTERM"); worker?.kill("SIGTERM");
  await owner.end(); await cluster.stop(); rmSync(faultsFile, { force: true });
}
