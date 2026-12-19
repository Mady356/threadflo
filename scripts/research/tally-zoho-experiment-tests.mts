/** Synthetic worker-backed regressions for immutable experiment evidence and unknown balances. */
import assert from "node:assert/strict";
import { startCluster } from "../security-pg17-harness";
import type { ResearchAdapter, SourceRecordInput } from "../../lib/research/contract";
const { generateSealingKeyPair } = await import("../../lib/research/sealing");
const key = generateSealingKeyPair();
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = key.publicKey;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = key.privateKey;
for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[name];
const { createResearchPool, migrate, assertLoginRole } = await import("../../lib/research/db");
const { registerAdapter } = await import("../../lib/research/registry");
const { RESEARCH_CONTRACT_VERSION } = await import("../../lib/research/contract");
const { requestConnect, operationStatus } = await import("../../lib/research/connections");
const { drainOps } = await import("../../lib/research/operations");
const { enqueueRun, workOnce } = await import("../../lib/research/engine");
const { tallyExperiments, zohoExperiments } = await import("../../lib/research/experiments/tally-zoho");
const keys = ["ledgers", "vouchers", "items", "batches", "invoices", "customerpayments", "creditnotes", "bills", "vendorpayments", "vendorcredits", "contacts", "expenses", "journals", "banktransactions", "salesorders"];
let mode: "complete" | "partial" | "missing_opening" | "missing_closing" | "nonfinite" = "complete";
let jobWorkScenario: "none" | "missing" | "ambiguous" = "none";
let financialUnknowns = false;
const native = (dataset: string, detail = false): SourceRecordInput[] => {
  if (financialUnknowns) {
    const record = (id: string, payload: Record<string, any>): SourceRecordInput => ({ objectType: dataset, externalId: id, completeness: "detail", payload });
    const party = "SYNTHETIC Party", item = "SYNTHETIC Stock";
    if (dataset === "ledgers") return [record("unknown-party", { NAME: party, PARENT: "Sundry Debtors", OPENINGBALANCE: "0.00", CLOSINGBALANCE: "0.00" })];
    if (dataset === "items") return [record("unknown-stock", { NAME: item, BASEUNITS: "pcs", OPENINGBALANCE: "1 pcs", CLOSINGBALANCE: "2 pcs" })];
    if (dataset === "vouchers") return [record("unknown-voucher", { GUID: "unknown-voucher", VOUCHERTYPENAME: "Sales", "ALLLEDGERENTRIES.LIST": [{ LEDGERNAME: party, "BILLALLOCATIONS.LIST": [{ NAME: "voucher-only", AMOUNT: "10.00" }, { NAME: "bad-native", AMOUNT: "20.00" }, { NAME: "bad-voucher", AMOUNT: "unavailable" }, { NAME: "known-zero", AMOUNT: "0.00" }] }], "ALLINVENTORYENTRIES.LIST": [{ STOCKITEMNAME: item, ISDEEMEDPOSITIVE: "Yes", ACTUALQTY: "1 pcs", "BATCHALLOCATIONS.LIST": [{ GODOWNNAME: "SYNTHETIC Unknown" }, { GODOWNNAME: "SYNTHETIC Zero", ACTUALQTY: "0 pcs" }] }] })];
    if (dataset === "bills") return [record("native-only", { PARENT: party, NAME: "native-only", CLOSINGBALANCE: "30.00" }), record("bad-native", { PARENT: party, NAME: "bad-native", CLOSINGBALANCE: "unavailable" }), record("bad-voucher", { PARENT: party, NAME: "bad-voucher", CLOSINGBALANCE: "40.00" }), record("known-zero", { PARENT: party, NAME: "known-zero", CLOSINGBALANCE: "0.00" })];
    if (dataset === "batches") return [record("missing-closing", { STOCKITEMNAME: item, BATCHNAME: "Missing", GODOWNNAME: "SYNTHETIC Unknown" }), record("invalid-closing", { STOCKITEMNAME: item, BATCHNAME: "Invalid", CLOSINGBALANCE: "unavailable" }), record("zero-closing", { STOCKITEMNAME: item, BATCHNAME: "Zero", CLOSINGBALANCE: "0 pcs" }), record("positive-closing", { STOCKITEMNAME: item, BATCHNAME: "Positive", CLOSINGBALANCE: "1 pcs" })];
  }
  if (dataset === "ledgers") {
    const payload: Record<string, any> = { GUID: "ledger-native", NAME: "SYNTHETIC Cash", PARENT: "Cash-in-Hand", OPENINGBALANCE: mode === "partial" ? "100.00" : "0.00", CLOSINGBALANCE: mode === "partial" ? "100.00" : "0.00" };
    if (mode === "missing_opening") delete payload.OPENINGBALANCE;
    if (mode === "missing_closing") delete payload.CLOSINGBALANCE;
    if (mode === "nonfinite") payload.CLOSINGBALANCE = "not available";
    const rows: SourceRecordInput[] = [{ objectType: dataset, externalId: "ledger-native", completeness: "detail", payload }];
    if (mode === "partial") rows.push({ objectType: dataset, externalId: "partial-only-ledger", completeness: "detail", payload: { NAME: "SYNTHETIC Partial Only", OPENINGBALANCE: "50.00", CLOSINGBALANCE: "50.00" } });
    return rows;
  }
  if (dataset === "vouchers" && jobWorkScenario !== "none") {
    const material = (id: string, worker: string, incoming: boolean): SourceRecordInput => ({ objectType: dataset, externalId: id, completeness: "detail", payload: { GUID: id, VOUCHERTYPENAME: incoming ? "Material In" : "Material Out", PARTYLEDGERNAME: worker, ...(jobWorkScenario === "ambiguous" ? { ORDERNUMBER: "SYN-JOB-1" } : {}), [incoming ? "INVENTORYENTRIESIN.LIST" : "INVENTORYENTRIESOUT.LIST"]: [{ STOCKITEMNAME: "SYNTHETIC Material", ACTUALQTY: "1 pcs", "BATCHALLOCATIONS.LIST": [{ GODOWNNAME: "SYNTHETIC Godown" }] }] } });
    return jobWorkScenario === "missing" ? [material("unlinked-out", "SYNTHETIC Worker A", false), material("unlinked-in", "SYNTHETIC Worker B", true)]
      : [material("worker-a-out", "SYNTHETIC Worker A", false), material("worker-a-in", "SYNTHETIC Worker A", true), material("worker-b-out", "SYNTHETIC Worker B", false), material("worker-b-in", "SYNTHETIC Worker B", true), { objectType: dataset, externalId: "ambiguous-charge", completeness: "detail", payload: { GUID: "ambiguous-charge", VOUCHERTYPENAME: "Journal", NARRATION: "Charges SYN-JOB-1", "ALLLEDGERENTRIES.LIST": [{ LEDGERNAME: "SYNTHETIC Job Work", AMOUNT: "25.00" }] } }];
  }
  if (dataset === "vouchers") return [{ objectType: dataset, externalId: "voucher-native", completeness: "detail", state: mode === "partial" ? "cancelled" : "present", payload: { GUID: "voucher-native", DATE: "20260101", MASTERID: 1, VOUCHERTYPENAME: "Journal", ISCANCELLED: mode === "partial" ? "Yes" : "No", ISOPTIONAL: "No", "ALLLEDGERENTRIES.LIST": [{ LEDGERNAME: "SYNTHETIC Cash", AMOUNT: "100.00" }, { LEDGERNAME: "SYNTHETIC Cash", AMOUNT: "-100.00" }] } }];
  if (dataset === "items") return [{ objectType: dataset, externalId: "item-native", completeness: detail ? "detail" : "summary", payload: { item_id: "item-native", sku: "SYNTHETIC-SKU", ...(detail ? { custom_fields: [{ label: "Article Code", value: "SYNTHETIC-ARTICLE" }] } : {}) } }];
  if (dataset === "invoices") return [{ objectType: dataset, externalId: "invoice-native", completeness: detail ? "detail" : "summary", payload: { invoice_id: "invoice-native", invoice_number: "SYNTHETIC-INV", total: "100.00", balance: "0.00", status: "paid" } }];
  if (dataset === "customerpayments") return [{ objectType: dataset, externalId: "payment-native", completeness: detail ? "detail" : "summary", payload: { payment_id: "payment-native", amount: "100.00", ...(detail ? { invoices: [{ invoice_id: "invoice-native", amount_applied: "100.00" }] } : {}) } }];
  return [];
};
const adapter: ResearchAdapter = {
  manifest: { id: "synthetic.experiment-pinning", displayName: "SYNTHETIC experiment evidence", adapterVersion: "1", contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: true, kind: "api",
    auth: { method: "api_key", requiredPermissions: [], readOnlyCredentials: "yes", credentialFields: ["api_key"] }, endpoints: [{ host: "experiment.fixture.test", method: "GET", path: "/records" }], rateLimit: { requestsPerSecond: 1000, maxRetries: 0, baseBackoffMs: 1 },
    capabilities: { oauth: false, fetchRecord: true, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: keys.map((key) => ({ key, label: key, objectTypes: [key], identity: { field: "native_id", semantics: "Synthetic experiment record", scope: "dataset" }, pagination: { kind: "none", maxPageSize: 10, reportsTotal: true }, history: { available: true, note: "Synthetic" }, incremental: { supported: false, note: "Full snapshots" }, deletion: { semantics: "unknown", note: "No deletion inference" }, listCompleteness: "summary", consistency: "none" })), sensitivePaths: [], limitations: ["Synthetic research fixture only"] },
  validate: async () => ({ externalAccountId: "SYNTHETIC-EXPERIMENT-ACCOUNT", displayName: "SYNTHETIC experiment merchant", grantedPermissions: [] }),
  fetchPage: async (_ctx, request) => ({ records: native(request.dataset), nextCursor: null, expectedTotal: native(request.dataset).length, ...(mode === "partial" ? { sourceChanged: { reason: "SYNTHETIC newer source changed mid-scan" } } : {}) }),
  fetchRecord: async (_ctx, dataset, externalId) => native(dataset, true).find((row) => row.externalId === externalId) ?? null,
};
registerAdapter(adapter);
const cluster = await startCluster("research_experiment_pinning");
if (typeof cluster === "string") throw new Error(`BLOCKED: ${cluster}`);
const url = (login: string) => `postgresql://${login}@127.0.0.1:${cluster.port}/research_experiment_pinning`;
const owner = createResearchPool(url("postgres")), web = createResearchPool(url("research_web")), worker = createResearchPool(url("research_collector"));
const one = async (sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0];
const by = (results: any[], id: string) => results.find((result) => result.id === id);
let count = 0;
const check = async (name: string, fn: () => Promise<void>) => { await fn(); console.log(`PASS EP${String(++count).padStart(2, "0")} ${name}`); };
try {
  await migrate(owner, { fixtureOnly: true }); await assertLoginRole(web, "web"); await assertLoginRole(worker, "worker");
  const actor = (await one("insert into research.researchers(external_user_id,display_name) values ('synthetic-experiment','SYNTHETIC experiment researcher') returning id")).id;
  const tenant = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC experiment merchant','SYNTHETIC-TEST-ONLY',now()) returning id")).id;
  await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'test','Synthetic experiment regression')", [actor,tenant,["read","import","manage","sensitive"]]);
  const pending = await requestConnect(web,actor,{tenantId:tenant,provider:adapter.manifest.id,credentials:{api_key:"SYNTHETIC-ONLY"}});
  await drainOps({db:worker,workerId:"experiment-ops"});
  const connected = await operationStatus(web,actor,pending.operation); assert.equal(connected.status,"succeeded");
  const connectionId = (connected.result as any).connection.id;
  const collect = async (dataset: string, extra: { mode?: "single"; externalId?: string } = {}) => {
    const {run}=await enqueueRun(web,actor,{connectionId,dataset,mode:extra.mode??"full",externalId:extra.externalId});
    await workOnce({db:worker,workerId:"experiment-worker"}); return one("select * from research.import_runs where id=$1",[run.id]);
  };
  const baselineLedger=await collect("ledgers"),baselineVoucher=await collect("vouchers");
  const baseVersion=(await one("select current_version_id from research.source_records where dataset_id=$1",[baselineLedger.dataset_id])).current_version_id;
  await check("Partial later scans cannot contaminate complete experiment balances, membership, state or history",async()=>{
    mode="partial";
    assert.equal((await collect("ledgers")).status,"partially_completed");
    assert.equal((await collect("vouchers")).status,"partially_completed");
    const current=await one("select v.payload from research.source_records r join research.record_versions v on v.id=r.current_version_id where r.dataset_id=$1 and r.external_id='ledger-native'",[baselineLedger.dataset_id]);
    assert.equal(current.payload.CLOSINGBALANCE,"100.00","newer partial evidence actually exists in the current pointer");
    const results=await tallyExperiments(web,actor,connectionId),e10=by(results,"E10"),e09=by(results,"E09");
    assert.equal(e10.status,"evidence_supported");
    assert.deepEqual(e10.evidence.ledgers,[{ledger:"SYNTHETIC Cash",reconstructed:0,native:0,status:"match"}]);
    const pin=e10.sourceEvidence!.datasets.find((source:any)=>source.dataset==="ledgers");
    assert.equal(pin.runId,baselineLedger.id);assert.equal(pin.versions.length,1);assert.equal(pin.versions[0].versionId,baseVersion);
    assert.deepEqual(e09.evidence.cancelled,[]);assert.deepEqual(e09.evidence.editedSinceFirstSeen,[]);
    assert.equal(e09.sourceEvidence!.datasets[0].runId,baselineVoucher.id);
    mode="complete";
  });
  await check("Missing or nonnumeric native balances are insufficient evidence rather than zero",async()=>{
    for(const phase of ["missing_opening","missing_closing","nonfinite"] as const){
      mode=phase;assert.equal((await collect("ledgers")).status,"completed");
      const e10=by(await tallyExperiments(web,actor,connectionId),"E10");
      assert.equal(e10.status,"insufficient_evidence");assert.equal(e10.evidence.ledgers[0].status,"insufficient_evidence");
      assert.equal(e10.evidence.ledgers[0].native,null);assert.equal(e10.evidence.sumOfClosing,null);
      assert.ok(e10.reasons.some((reason:string)=>reason.includes("missing or nonfinite")));
    }
    mode="complete";
  });
  await check("Completed single-record detail does not silently replace the selected full-scan summary evidence",async()=>{
    for(const key of ["items","invoices","customerpayments","creditnotes","bills","vendorpayments","vendorcredits"]) assert.equal((await collect(key)).status,"completed");
    const itemDataset=await one("select id,last_complete_run_id from research.datasets where connection_id=$1 and dataset_key='items'",[connectionId]);
    assert.equal((await collect("items",{mode:"single",externalId:"item-native"})).status,"completed");
    assert.equal((await collect("customerpayments",{mode:"single",externalId:"payment-native"})).status,"completed");
    const current=await one("select v.completeness from research.source_records r join research.record_versions v on v.id=r.current_version_id where r.dataset_id=$1",[itemDataset.id]);assert.equal(current.completeness,"detail");
    const results=await zohoExperiments(web,actor,connectionId),e02=by(results,"E02"),e05=by(results,"E05");
    assert.equal(e02.status,"insufficient_evidence");assert.ok(e02.reasons.some((reason:string)=>reason.includes("detail")));
    assert.equal(e02.sourceEvidence!.datasets[0].runId,itemDataset.last_complete_run_id);assert.equal(e02.sourceEvidence!.datasets[0].versions[0].completeness,"summary");
    assert.equal(e05.status,"insufficient_evidence");assert.ok(e05.reasons.some((reason:string)=>reason.includes("allocations")));
  });
  await check("Unavailable datasets expose empty source pins and no false supported result",async()=>{
    const e03=by(await tallyExperiments(web,actor,connectionId),"E03");
    assert.equal(e03.status,"insufficient_evidence");
    const batches=e03.sourceEvidence!.datasets.find((source:any)=>source.dataset==="batches");assert.equal(batches.complete,false);assert.equal(batches.runId,null);assert.deepEqual(batches.versions,[]);
  });
  await check("Missing job references remain separate and reused order text cannot join different job workers",async()=>{
    jobWorkScenario="missing";assert.equal((await collect("vouchers")).status,"completed");
    const missing=by(await tallyExperiments(web,actor,connectionId),"E07");assert.equal(missing.status,"insufficient_evidence");
    assert.equal(missing.evidence.orders.length,0);assert.equal(missing.evidence.unlinkedVouchers.length,2);
    assert.ok(missing.evidence.unlinkedVouchers.every((voucher:any)=>voucher.order===null));
    jobWorkScenario="ambiguous";assert.equal((await collect("vouchers")).status,"completed");
    const ambiguous=by(await tallyExperiments(web,actor,connectionId),"E07");assert.equal(ambiguous.status,"insufficient_evidence");
    assert.equal(ambiguous.evidence.orders.length,2);assert.deepEqual(ambiguous.evidence.ambiguousOrders,["SYN-JOB-1"]);
    assert.ok(ambiguous.evidence.orders.every((group:any)=>group.charges.length===0&&group.status==="insufficient_evidence"));
    assert.equal(ambiguous.evidence.unlinkedCharges.length,1);jobWorkScenario="none";
  });
  await check("Missing and nonfinite bill evidence stays unknown while an observed zero remains zero",async()=>{
    financialUnknowns=true;
    for(const key of ["ledgers","items","vouchers","bills","batches"])assert.equal((await collect(key)).status,"completed");
    const e05=by(await tallyExperiments(web,actor,connectionId),"E05");assert.equal(e05.status,"insufficient_evidence");
    const bills=e05.evidence.bills,find=(name:string)=>bills.find((bill:any)=>bill.bill===name);
    assert.equal(find("voucher-only").native,null);assert.equal(find("native-only").fromVouchers,null);
    assert.equal(find("bad-native").native,null);assert.equal(find("bad-voucher").fromVouchers,null);
    assert.equal(bills.filter((bill:any)=>bill.status==="insufficient_evidence").length,4);
    assert.deepEqual(find("known-zero"),{party:"SYNTHETIC Party",bill:"known-zero",kind:"receivable",fromVouchers:0,native:0,status:"match"});
    assert.equal(bills.filter((bill:any)=>bill.status==="mismatch").length,0);
  });
  await check("Unknown batch closing quantities remain visible instead of being excluded as zero stock",async()=>{
    const e03=by(await tallyExperiments(web,actor,connectionId),"E03");assert.equal(e03.status,"insufficient_evidence");
    const lots=e03.evidence.lots;assert.equal(lots.length,3);assert.equal(lots.some((lot:any)=>lot.batch==="Zero"),false);
    for(const batch of ["Missing","Invalid"]){const lot=lots.find((row:any)=>row.batch===batch);assert.equal(lot.qty,null);assert.equal(lot.status,"insufficient_evidence");}
    assert.equal(lots.find((lot:any)=>lot.batch==="Positive").qty,1);
  });
  await check("Unknown batch movement does not become a zero godown distribution",async()=>{
    const e01=by(await tallyExperiments(web,actor,connectionId),"E01");assert.equal(e01.status,"insufficient_evidence");
    assert.equal(e01.evidence.items[0].status,"match","known item totals still reconcile");
    const unknown=e01.evidence.godownMovements.find((row:any)=>row.godown==="SYNTHETIC Unknown");assert.equal(unknown.movement,null);assert.equal(unknown.status,"insufficient_evidence");
    const zero=e01.evidence.godownMovements.find((row:any)=>row.godown==="SYNTHETIC Zero");assert.equal(zero.movement,0);assert.equal(zero.status,"observed");
  });
  console.log(`${count}/${count} experiment evidence checks PASS`);
} finally { await Promise.all([owner.end(),web.end(),worker.end()]);await cluster.stop(); }
