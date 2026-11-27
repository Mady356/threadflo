/**
 * Local-only: fill the research-dev database (npm run research:dev -- --setup-only) with SYNTHETIC Tally and Zoho Books
 * evidence collected through the real adapters, so the Research Explorer can show it. Never points at a hosted database.
 *   node --import tsx scripts/research/tally-zoho-seed-dev.mts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(process.cwd(), ".research-dev");
const port = Number(process.env.RESEARCH_DEV_PG_PORT ?? 55432);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("invalid local research port");
const address = (role: string) => `postgresql://${role}@127.0.0.1:${port}/research_dev`;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = readFileSync(join(root, "sealing-private.key"), "utf8").trim();
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = readFileSync(join(root, "sealing-public.key"), "utf8").trim();
process.env.RESEARCH_FIXTURE_TESTING = "1";
process.env.ZOHO_RESEARCH_CLIENT_ID = "synthetic-research-client";
process.env.ZOHO_RESEARCH_CLIENT_SECRET = "synthetic-research-secret";
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[k];

const { createResearchPool, verifyStore } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { enqueueRun, workOnce } = await import("../../lib/research/engine");
const { connectWithCredentials, beginOAuth, completeOAuth, fetchProviderDocument, useWorkerPool } = await import("../../lib/research/testing");
const { computeProfile } = await import("../../lib/research/profile");
const { runComparison } = await import("../../lib/research/compare");
const { TallyCompanySim, SyntheticBridgeChannel } = await import("../../lib/research/simulators/tally");
const { ZohoBooksSim, ZohoOrgSim, zohoTransport } = await import("../../lib/research/simulators/zoho");
const { createTallyBridgeResearchClient } = await import("../../lib/research/hosts/tally-bridge-client");
const { ZOHO_READ_SCOPES } = await import("../../lib/research/adapters/zoho");
const { tallyResearch } = await import("../../lib/research/adapters/tally");

const db = createResearchPool(address("postgres"), 4);
const webDb = createResearchPool(address("research_web"), 4);
const workerDb = createResearchPool(address("research_collector"), 4);
await verifyStore(db);
useWorkerPool(workerDb);
const actor = (await db.query("select id from research.researchers where external_user_id = 'user-alice'")).rows[0].id;
const tenant = (await db.query("select id from research.tenants where label = 'Synthetic Merchant One'")).rows[0].id;
await db.query("update research.tenants set operational_business_id = 'biz-synthetic-1' where id = $1 and operational_business_id is null", [tenant]);

const co = new TallyCompanySim();
const bridge = new SyntheticBridgeChannel();
bridge.connections.set("erp-synthetic-1", { businessId: "biz-synthetic-1", provider: "tally", deviceId: "dev-synthetic-1", company: co.name, companyGuid: co.guid, status: "connected" });
bridge.loaded.set("dev-synthetic-1", co);
const local = () => createTallyBridgeResearchClient(bridge, { operationalBusinessId: "biz-synthetic-1" });
const zoho = new ZohoBooksSim();
const org = new ZohoOrgSim("600000000001234", "Synthetic Zoho Textiles (SIMULATED)");
zoho.addOrg("in", org);
zoho.grant("dev-code", "in", [org.orgId], ZOHO_READ_SCOPES.join(","));
const zt = zohoTransport(zoho);
const W = { db: workerDb, workerId: "seed", sleep: async () => undefined, localConnector: local, transport: zt };

async function collect(conn: string, dataset: string, mode: any = "full", extra = {}) {
  const { run } = await enqueueRun(webDb, actor, { connectionId: conn, dataset, mode, ...extra });
  for (let i = 0; i < 500; i++) {
    const r = (await db.query("select status from research.import_runs where id = $1", [run.id])).rows[0];
    if (!["queued", "running"].includes(r.status)) return r.status;
    await db.query("update research.import_runs set next_attempt_at = now() where id = $1 and status = 'queued'", [run.id]);
    await workOnce({ ...W, pageSize: 50 } as any);
  }
}

const t = await connectWithCredentials(webDb, actor, { tenantId: tenant, provider: "tally.bridge", credentials: { erp_connection_id: "erp-synthetic-1", device_id: "dev-synthetic-1", company_guid: co.guid, as_of: "2026-03-31" } }, zt, local());
for (const d of tallyResearch.manifest.datasets) console.log("tally", d.key, await collect(t.connection.id, d.key));
const { state } = await beginOAuth(webDb, actor, { tenantId: tenant, provider: "zoho.books.in", redirectUri: "http://localhost:3190/api/internal/research?op=oauth_callback" });
const z = await completeOAuth(webDb, actor, { state, code: "dev-code" }, zt);
for (const d of ["organization", "items", "contacts", "invoices", "customerpayments", "creditnotes", "bills", "expenses", "salesorders", "bankaccounts", "banktransactions", "journals"]) console.log("zoho", d, await collect(z.connection.id, d));
const ds = async (conn: string, key: string) => (await db.query("select id from research.datasets where connection_id = $1 and dataset_key = $2", [conn, key])).rows[0].id;
for (const id of (await db.query("select external_id from research.source_records where dataset_id = $1", [await ds(z.connection.id, "invoices")])).rows.map((r) => r.external_id)) await collect(z.connection.id, "invoices", "single", { externalId: id });
const bill = (await db.query("select id from research.source_records where external_id = '4600000000009001'")).rows[0].id;
await fetchProviderDocument(webDb, actor, bill, zt);
for (const [c, k] of [[t.connection.id, "vouchers"], [t.connection.id, "items"], [z.connection.id, "invoices"], [z.connection.id, "items"]]) await computeProfile(webDb, actor, await ds(c, k));
await runComparison(webDb, actor, { left: { datasetId: await ds(t.connection.id, "vouchers"), keyPath: "REFERENCE" }, right: { datasetId: await ds(z.connection.id, "invoices"), keyPath: "reference_number" }, normalize: ["trim", "lowercase"] });
await Promise.all([db.end(), webDb.end(), workerDb.end()]);
console.log("seeded SYNTHETIC Tally and Zoho evidence");
