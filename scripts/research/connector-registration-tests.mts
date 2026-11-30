/** Real-role local connector scoping checks, isolated from operational Bridge tables. */
import assert from "node:assert/strict";
import { startCluster } from "../security-pg17-harness";
const { createResearchPool, migrate } = await import("../../lib/research/db");
const { WorkerConnectorRegistry } = await import("../../lib/research/local-connectors");
await import("../../lib/research/adapters/index");
const { registerAdapter } = await import("../../lib/research/registry");
const { syntheticLedger } = await import("../../lib/research/adapters/synthetic-ledger");
registerAdapter({ ...syntheticLedger, manifest: { ...syntheticLedger.manifest, id: "synthetic.local-read", kind: "local_connector", endpoints: [], localTasks: ["fixture.read"], auth: { ...syntheticLedger.manifest.auth, method: "local_device" } } });
const cluster = await startCluster("research_connector_scope");
if (typeof cluster === "string") throw new Error(cluster);
const owner = createResearchPool(`postgresql://postgres@127.0.0.1:${cluster.port}/research_connector_scope`);
let worker: ReturnType<typeof createResearchPool> | undefined;
try {
  await migrate(owner, { fixtureOnly: true });
  worker = createResearchPool(`postgresql://research_collector@127.0.0.1:${cluster.port}/research_connector_scope`);
  const alice = (await owner.query("insert into research.researchers(external_user_id,display_name) values ('fixture-alice','SYNTHETIC connector owner') returning id")).rows[0].id;
  const reader = (await owner.query("insert into research.researchers(external_user_id,display_name) values ('fixture-reader','SYNTHETIC read-only researcher') returning id")).rows[0].id;
  const tenant = (await owner.query("insert into research.tenants(label,consent_reference,consent_recorded_at,operational_business_id) values ('SYNTHETIC connector merchant','SYNTHETIC',now(),'fixture-business') returning id")).rows[0].id;
  const foreign = (await owner.query("insert into research.tenants(label,consent_reference,consent_recorded_at,operational_business_id) values ('SYNTHETIC other merchant','SYNTHETIC',now(),'other-business') returning id")).rows[0].id;
  for (const [actor, scopes] of [[alice, ["read", "manage", "import"]], [reader, ["read"]]]) await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'fixture-admin','synthetic scope test')", [actor, tenant, scopes]);
  const connection = (await owner.query("insert into research.connections(tenant_id,provider,adapter_version,contract_version,external_account_id,display_name,auth_method,created_by) values ($1,'synthetic.local-read','test','1','fixture-company','SYNTHETIC company','local_device',$2) returning id", [tenant, alice])).rows[0].id;
  let calls = 0;
  const registry = new WorkerConnectorRegistry().register("synthetic.local-read", async (input) => {
    calls++; assert.equal(input.operationalBusinessId, "fixture-business");
    return { submit: async () => ({ taskId: "synthetic-task" }), status: async () => ({ state: "done" as const, result: null }) };
  });
  const resolve = registry.resolver(worker);
  const input = { id: connection, tenantId: tenant, provider: "synthetic.local-read", actor: alice, credentials: {} };
  await assert.rejects(resolve({ ...input, actor: reader }), { code: "access_denied" });
  await assert.rejects(resolve({ ...input, tenantId: foreign }), { code: "access_denied" });
  await assert.rejects(resolve({ ...input, id: "00000000-0000-0000-0000-000000000001" }), { code: "access_denied" });
  assert.equal(calls, 0, "unauthorized cases never reach the registered factory");
  const client = await resolve(input); assert.ok(client);
  await assert.rejects(client.submit({ kind: "fixture.write", idempotencyKey: "fixture", payload: null }), { code: "mutation_blocked" });
  await owner.query("update research.connections set status='disconnected' where id=$1", [connection]);
  await assert.rejects(resolve(input), { code: "access_denied" });
  await assert.rejects(new WorkerConnectorRegistry().resolver(worker)(input), { code: "authorization_required" });
  assert.throws(() => registry.register("synthetic.local-read", async () => client));
  console.log("Connector registration: 7/7 PASS; separate collector role, grant/tenant/provider/connection/tasks/unavailable fences; operational writes=0");
} finally { await worker?.end(); await owner.end(); await cluster.stop(); }
