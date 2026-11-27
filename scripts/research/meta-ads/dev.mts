/**
 * Disposable fixture review using the unchanged Research Explorer and shared collector.
 * Accounts are pre-seeded through the shared lifecycle with an injected Meta simulator.
 * This is not a live connection or a production worker integration.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { startCluster } from "../../security-pg17-harness";
import { MetaGraphSim, MetaAccountSim, metaTransport, dayStr } from "./simulator";

for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[key];
process.env.RESEARCH_CREDENTIAL_KEY = randomBytes(32).toString("base64");
const cluster = await startCluster("meta_explorer");
if (typeof cluster === "string") throw new Error(cluster);
const { createResearchPool, migrate } = await import("../../../lib/research/db");
const { connectWithCredentials, fetchProviderDocument } = await import("../../../lib/research/connections");
const { enqueueRun, drain } = await import("../../../lib/research/engine");
await import("../../../lib/research/adapters/index");
const dbUrl = `postgresql://postgres@127.0.0.1:${cluster.port}/meta_explorer`;
const db = createResearchPool(dbUrl);
const sim = new MetaGraphSim();
const account = sim.addAccount(new MetaAccountSim("act_9007199254740993", { id: "100000000000001", name: "SYNTHETIC portfolio A" }, { name: "SYNTHETIC apparel account A", currency: "INR", tz: "Asia/Kolkata", seed: 7 }));
sim.token("synthetic-meta-explorer", ["ads_read"], [account.act]);
const transport = metaTransport(sim);
const worker = { db, workerId: "meta-fixture-explorer", transport, sleep: async () => undefined, pageSize: 100 };
let web: ReturnType<typeof spawn> | undefined;
let stopping = false;
try {
  await migrate(db);
  const actor = (await db.query("insert into research.researchers(external_user_id,display_name) values ('user-alice','SYNTHETIC Meta researcher') returning id")).rows[0].id;
  const tenant = (await db.query("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC Meta merchant','SYNTHETIC-INT-RESEARCH-07',now()) returning id")).rows[0].id;
  await db.query("insert into research.researchers(external_user_id,display_name) values ('user-nobody','No research grants')");
  await db.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'meta-fixture-review','synthetic review only')", [actor, tenant, ["read", "import", "export", "manage", "delete"]]);
  const { connection } = await connectWithCredentials(db, actor, { tenantId: tenant, provider: "meta.ads", credentials: { access_token: "synthetic-meta-explorer", ad_account_id: account.act, business_id: account.business.id } }, transport);
  const collect = async (dataset: string) => {
    const { run } = await enqueueRun(db, actor, { connectionId: connection.id, dataset, mode: "range", since: dayStr(4), until: dayStr(2) });
    await drain(worker);
    const status = (await db.query("select status,issues from research.import_runs where id=$1", [run.id])).rows[0];
    if (status.status !== "completed") throw new Error(`${dataset}: ${JSON.stringify(status)}`);
  };
  const { META_REPORTS } = await import("../../../lib/research/adapters/meta-ads");
  const reportKey = META_REPORTS.find(d => d.level === "ad" && d.breakdowns.length === 0)!.key;
  for (const key of ["ad_account", "campaigns", "adsets", "ads", "adcreatives", "adimages", reportKey]) await collect(key);
  sim.revision = 2;
  await collect(reportKey);
  const image = (await db.query("select s.id from research.source_records s join research.datasets d on d.id=s.dataset_id where d.dataset_key='adimages' limit 1")).rows[0];
  await fetchProviderDocument(db, actor, image.id, transport);
  const port = process.env.META_EXPLORER_PORT ?? "3195";
  const env = { ...process.env, NODE_ENV: "development", NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "", SUPABASE_DB_URL: "", DATABASE_URL: "", NEXT_PUBLIC_OPERATIONAL_BACKEND: "", SATVASEEKR_STRICT_ENV: "", SATVASEEKR_APP_ENV: "development", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development", BRIDGE_USE_MEMORY: "1", RESEARCH_DATABASE_URL: dbUrl, RESEARCH_EXPLORER_ENABLED: "1", RESEARCH_DEV_IDENTITY: "1", RESEARCH_DEV_USER: "user-alice", RESEARCH_SIMULATORS: "1", NEXT_DIST_DIR: ".next-meta-research" };
  web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", port, "--hostname", "127.0.0.1"], { stdio: "inherit", env });
  console.log(`SYNTHETIC Meta Explorer http://127.0.0.1:${port}/internal/research; fixture accounts pre-seeded; collection uses injected simulator; live egress disabled`);
  const finished = new Promise<void>(resolve => { web!.once("exit", () => { stopping = true; resolve(); }); for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { stopping = true; resolve(); }); });
  const collector = (async () => { while (!stopping) { await drain(worker); await new Promise(r => setTimeout(r, 300)); } })();
  await finished;
  await collector;
} finally {
  stopping = true;
  web?.kill("SIGTERM");
  await db.end();
  await cluster.stop();
}
