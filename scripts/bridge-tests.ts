import {shopRequest,shopPlan,parseShopReply,validateShopPage,shopHash} from "@/lib/bridge/erp/tally-shop";
import {reconcileShop,ledgerRole,nativeNumber,expectedShopVoucher,voucherFacts} from "@/lib/bridge/shop-reconciliation";
import {financialPlan,pumpFinancial} from "@/lib/bridge/financial-automation";
import {returnVoucher,purchaseAmountVoucher} from "@/lib/bridge/financial-vouchers";
/**
 * Threadflo Bridge service tests (memory store). Run: npm run test:bridge
 * Covers pairing/auth, tenant scoping, print queue claiming and fencing,
 * duplicate-label protection, ERP connector flow and friendly errors.
 */
import assert from "node:assert/strict";
import { assertRecovery } from "./recovery-conformance";
import { MemoryBridgeStore, setBridgeStore, TenantScopeError } from "@/lib/bridge/store";
import * as svc from "@/lib/bridge/service";
import { buildAdjustmentXml, buildSettlementXml, buildVoucherXml, parseImportResponse, TallyConnector, classifyTallyError } from "@/lib/bridge/erp/tally";
import { SuccessConnector } from "@/lib/bridge/erp/success";
import { ErpCapabilityError } from "@/lib/bridge/erp/connector";
import { ean13Modules, sanitizeLayout, STARTER_TEMPLATES, templateFields, labelIdentityFits, PRODUCT_LABEL_PAPERS, productLabelV1 } from "@/lib/bridge/labels";
import { isPrivateHost, normalizePairingCode, verifyAccessToken, issueAccessToken } from "@/lib/bridge/security";
import { mergeSettings } from "@/lib/bridge/settings";
import { friendlyError } from "@/lib/bridge/messages";
import { summarisePilots } from "@/lib/bridge/pilot-health-model";
import { getWeekSummary, weekSentence } from "@/lib/bridge/week-summary";
import { automationGate, gatedOutbox, released, OPEN_GATE } from "@/lib/bridge/review-gate";
import { getTallyReview, releaseTallyReview, setTallyReviewMode } from "@/lib/bridge/tally-review";
import { bridgeAttention } from "@/lib/bridge/attention";
import { nudgeLayout, nudgeAwayFrom, cleanNudge, setupCheckLayout, sameCheckCode, newCheckCode } from "@/lib/bridge/setup-check-model";
import { getSetupCheck, printSetupCheck, confirmSetupCheck, nudgeSetupCheck } from "@/lib/bridge/setup-check";
import { parseTallyReceipts } from "@/lib/bridge/erp/tally-receipts";
import { stageReceipts, listReceiptEvidence } from "@/lib/bridge/receipt-review";
import { validateSourceRecords } from "@/lib/bridge/identity-review";
import { connectionScope } from "@/lib/bridge/connection-scope";
import { tallyCollectionObjects } from "@/lib/bridge/erp/xml";
import { canUseBridgePreview } from "@/lib/bridge/preview";
import { validateDocument } from "@/lib/bridge/document-layout";
import { saleVoucher } from "@/lib/bridge/sale-voucher";
import { purchaseExport, postedPurchaseVoucher } from "@/lib/bridge/purchase-export";
import { pumpPurchases } from "@/lib/bridge/purchase-automation";
import { purchaseExportStatus } from "@/lib/bridge/purchase-status";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { resolvePairedStore, suggestTallyMappings } from "@/lib/bridge/tally-setup";
import type { BridgeContext, PrintJobRow, SyncJobRow, ErpConnectionRow, BridgeDeviceRow } from "@/lib/bridge/types";

const tests: [string, () => Promise<void> | void][] = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);

test("shop XML reads are company-fenced and cover nested groups without financial imports",()=>{
 const q={dataset:"vouchers" as const,mode:"page" as const,from:128,to:256,asOf:"2026-10-01"};
 const xml=shopRequest(q,"Shop & Co");assert.match(xml,/Shop &amp; Co/);assert.match(xml,/MasterID &gt; 128/);assert.match(xml,/TALLYREQUEST>Export/);assert.doesNotMatch(xml,/IMPORTDATA|ACTION="Create"/);assert.match(xml,/<FETCH>GUID,MASTERID,ALTERID,/);
 assert.match(shopRequest({...q,dataset:"items"},"Shop"),/OPENINGBALANCE,CLOSINGBALANCE,OPENINGVALUE,CLOSINGVALUE/);
 assert.throws(()=>shopRequest({...q,from:-1},"Shop"));
 assert.throws(()=>shopRequest({...q,dataset:"bills"},"Shop"),/parent/);
 const c={provider:"tally",config:{company:"Shop",companyGuid:"guid",expectedCompanyGuid:"guid"}} as unknown as ErpConnectionRow;
 const plan=shopPlan(c,q);assert.equal(plan.idempotent,true);assert.equal(plan.direction,"pull");assert.equal((plan.instruction as {expectedCompanyGuid:string}).expectedCompanyGuid,"guid");
 assert.match(shopRequest({...q,dataset:"company",from:0,to:0},"Shop","guid"),/BridgeShopCompany/);
});
test("shop parser retains rich typed nested data and rejects partial or ambiguous pages",()=>{
 const body='<ENVELOPE><BODY><DATA><COLLECTION><LEDGER NAME="Buyer"><GUID>guid</GUID><ALTERID TYPE="Number">3</ALTERID><MASTERID>129</MASTERID><PARTYGSTIN>07TEST</PARTYGSTIN><ADDRESS.LIST><ADDRESS>Line 1</ADDRESS><ADDRESS>Line 2</ADDRESS></ADDRESS.LIST><CLOSINGBALANCE>-55.00</CLOSINGBALANCE></LEDGER></COLLECTION></DATA></BODY></ENVELOPE>';
 const reply=parseShopReply(body);assert.equal(reply.records[0].sourceId,"guid");assert.deepEqual(reply.records[0].data['ADDRESS.LIST'],{ADDRESS:['Line 1','Line 2']});
 const q={dataset:"ledgers" as const,mode:"page" as const,from:128,to:256,asOf:"2026-10-01"};
 assert.equal((validateShopPage(q,reply) as unknown[]).length,1);assert.throws(()=>validateShopPage({...q,to:128},reply),/range/);
 assert.throws(()=>parseShopReply(body.slice(0,-8)),/malformed/);assert.throws(()=>parseShopReply('<!DOCTYPE test>'+body),/Unsafe/);
 assert.throws(()=>parseShopReply(body.replace('</COLLECTION>',body.match(/<LEDGER.*<\/LEDGER>/)![0]+'</COLLECTION>')),/Duplicate/);
 const summary=parseShopReply('<ENVELOPE><BODY><DATA><COLLECTION><BRIDGESHOPSUMMARY><ROWCOUNT>5</ROWCOUNT><LASTID>600</LASTID><VERSIONTOTAL>20</VERSIONTOTAL></BRIDGESHOPSUMMARY></COLLECTION></DATA></BODY></ENVELOPE>');
 assert.deepEqual(validateShopPage({...q,mode:"summary"},summary),{count:5,maxId:600,versionTotal:"20"});
 const nativeSummary=parseShopReply('<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION><OBJECT><BUCKET TYPE="String">shop</BUCKET><ROWCOUNT TYPE="Number"> 1</ROWCOUNT><LASTID TYPE="Number"> 29</LASTID><VERSIONTOTAL TYPE="Number"> 207</VERSIONTOTAL></OBJECT></COLLECTION></DATA></BODY></ENVELOPE>');
 assert.deepEqual(validateShopPage({...q,mode:"summary"},nativeSummary),{count:1,maxId:29,versionTotal:"207"});
 assert.throws(()=>parseShopReply('<ENVELOPE><BODY><DATA><COLLECTION><OBJECT><ROWCOUNT>1</ROWCOUNT><LASTID>29</LASTID><VERSIONTOTAL>207</VERSIONTOTAL></OBJECT></COLLECTION></DATA></BODY></ENVELOPE>'),/name/);
 assert.equal(nativeNumber('1,250.50 pcs'),1250.5);assert.equal(nativeNumber('unavailable'),null);
});
test("shop reconciliation handles nested party groups, prior invoices and on-account balances",()=>{
 assert.equal(ledgerRole('Retail buyers',new Map([['Retail buyers','Sundry Debtors']])),'customer');assert.equal(ledgerRole('loop',new Map([['loop','loop']])),'account');
 const base={version:'1',masterId:1};const rows=[{...base,dataset:'groups' as const,sourceId:'g',name:'Retail buyers',data:{PARENT:'Sundry Debtors'}},{...base,dataset:'ledgers' as const,sourceId:'c',name:'Buyer',data:{PARENT:'Retail buyers',CLOSINGBALANCE:'-55.00'}},{...base,dataset:'bills' as const,sourceId:'c:bill',name:'INV1',data:{CLOSINGBALANCE:'-50.00'}},{...base,dataset:'vouchers' as const,sourceId:'v',name:'1',data:{REMOTEGUID:'threadflo-existing',VOUCHERTYPENAME:'Sales',AMOUNT:'-210.00'}}];
 const known=[{remoteId:'threadflo-existing',kind:'Sales',total:210}],report=reconcileShop(rows,known);
 assert.equal(report.blocking,0);assert.equal(report.links[0].state,'linked');assert.equal(report.balances[0].onAccount,-5);assert.equal(report.issues[0].blocking,false);
 assert.equal(reconcileShop([...rows,{...rows[3],sourceId:'duplicate'}],known).blocking,1);
 assert.equal(reconcileShop(rows,[{...known[0],total:211}]).links[0].state,'conflict');
 assert.notEqual(shopHash(report),shopHash({...report,blocking:1}));
});

test("shop voucher reconciliation rejects changed party, date and bill allocations with the same total",()=>{
 const xml=buildSettlementXml({localId:'shop-fixture',number:'R1',date:'2026-10-01',kind:'Receipt',partyLedger:'Buyer',paymentLedger:'Cash',billReference:'INV1',amount:50},'Shop');
 const expected=expectedShopVoucher(xml)!;assert.equal(expected.total,50);
 const data={REMOTEGUID:expected.remoteId,VOUCHERTYPENAME:'Receipt',DATE:'20261001',PARTYLEDGERNAME:'Buyer',AMOUNT:'50.00','ALLLEDGERENTRIES.LIST':[{LEDGERNAME:'Buyer',AMOUNT:'50.00','BILLALLOCATIONS.LIST':{NAME:'INV1',BILLTYPE:'Agst Ref',AMOUNT:'50.00'}},{LEDGERNAME:'Cash',AMOUNT:'-50.00'}]};
 const row={dataset:'vouchers' as const,sourceId:'v',version:'1',masterId:1,name:'R1',data};
 assert.equal(reconcileShop([row],[expected]).blocking,0);
 assert.equal(reconcileShop([{...row,data:{...data,PARTYLEDGERNAME:'Wrong buyer'}}],[expected]).blocking,1);
 assert.equal(reconcileShop([{...row,data:{...data,DATE:'20261002'}}],[expected]).blocking,1);
 const ledgers=structuredClone(data['ALLLEDGERENTRIES.LIST']);ledgers[0]['BILLALLOCATIONS.LIST']!.NAME='Wrong bill';
 assert.equal(reconcileShop([{...row,data:{...data,'ALLLEDGERENTRIES.LIST':ledgers}}],[expected]).blocking,1);
});

test("shop invoices reconcile inventory accounting allocations against Tally's complete GL list once",()=>{
 const inventory=[{STOCKITEMNAME:'Item A',BILLEDQTY:'1 pcs',RATE:'100.00/pcs',AMOUNT:'100.00','ACCOUNTINGALLOCATIONS.LIST':{LEDGERNAME:'Sales',AMOUNT:'100.00'}},{STOCKITEMNAME:'Item B',BILLEDQTY:'1 pcs',RATE:'100.00/pcs',AMOUNT:'100.00','ACCOUNTINGALLOCATIONS.LIST':{LEDGERNAME:'Sales',AMOUNT:'100.00'}}];
 const party={LEDGERNAME:'Buyer',AMOUNT:'-200.00'},base={VOUCHERTYPENAME:'Sales',DATE:'20261001',PARTYLEDGERNAME:'Buyer','ALLINVENTORYENTRIES.LIST':inventory};
 const request={...base,'LEDGERENTRIES.LIST':party},actual={...base,'ALLLEDGERENTRIES.LIST':[party,{LEDGERNAME:'Sales',AMOUNT:'200.00'}],'LEDGERENTRIES.LIST':party};
 assert.deepEqual(voucherFacts(request),voucherFacts(actual));
 assert.notDeepEqual(voucherFacts(request),voucherFacts({...actual,'ALLLEDGERENTRIES.LIST':[party,{LEDGERNAME:'Different sales',AMOUNT:'200.00'}]}));
 assert.notDeepEqual(voucherFacts(request),voucherFacts({...actual,'ALLLEDGERENTRIES.LIST':[party,{LEDGERNAME:'Sales',AMOUNT:'201.00'}]}));
});

test("shop parent names stay data and cannot become TDL expressions",()=>{
 const q={dataset:'bills' as const,mode:'page' as const,from:0,to:0,asOf:'2026-10-01',parent:'" $$HTTPPost : untrusted-name',parentId:'stable-parent-guid'};
 const xml=shopRequest(q,'Shop');assert.match(xml,/CollectionFieldByKey/);assert.match(xml,/stable-parent-guid/);assert.doesNotMatch(xml,/HTTPPost|untrusted-name/);
 assert.throws(()=>shopRequest({...q,parentId:'" + $$Function'},'Shop'),/stable GUID/);
});

test("paired store resolution rejects ambiguity, foreign stores and rebinding", () => {
  assert.equal(resolvePairedStore({entities:["a"]}),"a");
  assert.equal(resolvePairedStore({entities:["a","b"],location:"b"}),"b");
  assert.equal(resolvePairedStore({entities:["a","b"],bound:"a"}),"a");
  assert.throws(()=>resolvePairedStore({entities:["a","b"]}),/could not be determined/);
  assert.throws(()=>resolvePairedStore({entities:["a"],location:"foreign"}),/context has changed/);
  assert.throws(()=>resolvePairedStore({entities:["a","b"],bound:"a",location:"b"}),/context has changed/);
});

test("ledger suggestions preserve exact saved choices and leave tax ambiguity unresolved", () => {
  const suggested=suggestTallyMappings([{name:"Sales One",parent:"Sales Accounts"},{name:"Sales Two",parent:"Sales Accounts"},{name:"Output CGST 5%"},{name:"Output CGST 9%"},{name:"Purchase Accounts"}],[]);
  assert.equal(suggested["sales_ledger:default"],"");
  assert.equal(suggested["gst_ledger:output_cgst"],"");
  assert.equal(suggested["purchase_ledger:default"],"Purchase Accounts");
  assert.equal(suggestTallyMappings([{name:"Output CGST 9%"}],[{kind:"gst_ledger",local_key:"output_cgst",remote_value:"Output CGST 9%"}])["gst_ledger:output_cgst"],"Output CGST 9%");
});

test("master bootstrap verifies the GUID before dispatch and completes fenced reads", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const company = "Threadflo Test Textiles", companyGuid = "b8bf8f00-fd50-47ae-b192-cba84bdc9f35";
  const connection = await svc.createErpConnection(ctxA, {
    provider: "tally", mode: "bridge_local_http", deviceId: device.id, config: { company, companyGuid },
  });
  const { jobIds } = await svc.readTallyMasterSnapshot(ctxA, connection.id);
  assert.equal(jobIds.length, 1, "only verification can run before a GUID is learned");
  assert.deepEqual((await svc.readTallyMasterSnapshot(ctxA, connection.id)).jobIds, jobIds);
  assert.equal(await store.count("sync_jobs", { business_id: ctxA.businessId, operation: "get_customers" }), 0);
  const claimed = await svc.poll(device, { waitSeconds: 0 });
  const verification = claimed.syncJobs.find(j => j.id === jobIds[0])!;
  const result = { ok: true, body: `<ENVELOPE><COMPANY NAME="${company}"><GUID>${companyGuid}</GUID></COMPANY></ENVELOPE>` };
  await svc.reportSyncJob(device, verification.id, { attempt: verification.attempt, result });
  assert.equal((await svc.reportSyncJob(device, verification.id, { attempt: verification.attempt, result })).accepted, false);
  const [verified] = await store.select<ErpConnectionRow>("erp_connections", { business_id: ctxA.businessId, id: connection.id });
  assert.equal(verified.config.companyGuid, companyGuid);
  assert.equal(connectionScope(verified), connectionScope(connection));
  const jobs = (await svc.poll(device, { waitSeconds: 0 })).syncJobs;
  assert.deepEqual(jobs.map(j => j.operation).sort(), ["get_customers", "get_items", "get_ledgers", "get_suppliers"]);
  for (const job of jobs) {
    if (job.instruction.transport !== "local_http") throw new Error("Expected a fenced HTTP read");
    assert.equal(job.instruction.expectedCompany, company);
    assert.equal(job.instruction.expectedCompanyGuid, companyGuid);
    await svc.reportSyncJob(device, job.id, { attempt: job.attempt, result: { ok: true, body: '<ENVELOPE><BODY><DATA><COLLECTION></COLLECTION></DATA></BODY></ENVELOPE>' } });
    const [saved] = await store.select<SyncJobRow>("sync_jobs", { business_id: ctxA.businessId, id: job.id });
    assert.equal(saved.status, "completed");
  }
  assert.equal(await store.count("sync_jobs", { business_id: ctxA.businessId, operation: "get_customers" }), 1);
  await assert.rejects(svc.readTallyMasterSnapshot(ctxB, connection.id), /wasn't found/i);
  await assert.rejects(svc.readTallyMasterSnapshot(staff, connection.id), /owners and admins/i);
});

test("failed bootstrap never queues masters and supports a new read-only verification", async () => {
  for (const result of [
    { ok: false, code: "not_permitted", detail: "Target not configured" },
    { ok: true, body: '<ENVELOPE><COMPANY NAME="Fixture"><GUID>wrong-guid</GUID></COMPANY></ENVELOPE>' },
  ]) {
    fresh(); const { device } = await pair(ctxA);
    const c = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Fixture", companyGuid: "selected-guid" } });
    const { jobIds } = await svc.readTallyMasterSnapshot(ctxA, c.id);
    const job = (await svc.poll(device, { waitSeconds: 0 })).syncJobs.find(j => j.id === jobIds[0])!;
    await svc.reportSyncJob(device, job.id, { attempt: job.attempt, result });
    assert.equal(await store.count("sync_jobs", { business_id: ctxA.businessId, operation: "get_customers" }), 0);
    const [saved] = await store.select<ErpConnectionRow>("erp_connections", { business_id: ctxA.businessId, id: c.id });
    assert.ok(!saved.config.companyGuid);
    assert.notEqual((await svc.readTallyMasterSnapshot(ctxA, c.id)).jobIds[0], job.id);
  }
});

test("legacy unverified master reports fail visibly instead of looping", async () => {
  fresh(); const { device } = await pair(ctxA);
  const c = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Fixture", companyGuid: "selected-guid" } });
  const connector = new TallyConnector({mode: "bridge_local_http", config: c.config, mappings: {}});
  const legacy = await svc.enqueuePlan(ctxA.businessId, c, connector.getCustomers());
  const job = (await svc.poll(device, { waitSeconds: 0 })).syncJobs.find(j => j.id === legacy.id)!;
  const result = { ok: true, body: '<ENVELOPE><BODY><DATA><COLLECTION></COLLECTION></DATA></BODY></ENVELOPE>' };
  assert.deepEqual(await svc.reportSyncJob(device, job.id, {attempt: job.attempt, result}), {accepted: true, status: "failed"});
  const [saved] = await store.select<SyncJobRow>("sync_jobs", {business_id: ctxA.businessId, id: job.id});
  assert.equal(saved.error_code, "source_snapshot_failed");
  assert.equal(saved.lease_expires_at, null);
  assert.match(saved.error_detail!, /Verify the selected Tally company/);
  assert.equal((await svc.reportSyncJob(device, job.id, {attempt: job.attempt, result})).accepted, false);
  assert.equal((await svc.poll(device, {waitSeconds: 0})).syncJobs.length, 0);
});

test("master reads reject unpinned and conflicting Tally identities", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const connection = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Fixture" } });
  await assert.rejects(svc.readTallyMasterSnapshot(ctxA, connection.id), /stable GUID/);
  await store.update("erp_connections", { business_id: ctxA.businessId, id: connection.id }, {
    config: { company: "Fixture", companyGuid: "verified-guid", expectedCompanyGuid: "different-guid" },
  });
  await assert.rejects(svc.readTallyMasterSnapshot(ctxA, connection.id), /identity.*conflict/i);
  assert.equal(await store.count("sync_jobs", { business_id: ctxA.businessId, operation: "get_customers" }), 0);
});

test("permission guidance distinguishes HTTP targets, folders and unknown transports", () => {
  const http = friendlyError("not_permitted", { mode: "bridge_local_http", system: "TallyPrime" });
  assert.match(http.body, /host.*port|address/i);
  assert.doesNotMatch(http.body, /folder/i);
  assert.match(friendlyError("not_permitted", { mode: "bridge_files" }).body, /folder/i);
  assert.doesNotMatch(friendlyError("not_permitted").body, /folder/i);
  assert.match(friendlyError("tally_company_mismatch").body, /GUID/);
  assert.match(friendlyError("tally_company_unpinned").body, /company/);
});

test("desktop Tally setup waits for the assigned device to verify the exact target", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const { device: otherDevice } = await pair(ctxA);
  const company = "Threadflo Bridge QA";
  const companyGuid = "fixture-guid";
  const connection = await svc.createErpConnection(ctxA, {
    provider: "tally", deviceId: device.id, config: { company, companyGuid },
  }, { waitForTallyTarget: true });

  const job = await svc.testErpConnection(ctxA, connection.id);
  assert.equal(job.status, "paused");
  assert.equal(job.error_code, "tally_target_pending");
  assert.equal(job.attempt_count, 0);
  assert.equal((await svc.listJobs(ctxA)).find((entry) => entry.id === job.id)?.canResume, false);
  await assert.rejects(svc.syncJobAction(ctxA, job.id, "resume"), /Wait for Bridge/);
  assert.equal(await store.count("sync_jobs", { business_id: ctxA.businessId, connection_id: connection.id }), 1);
  assert.equal((await svc.poll(device, { waitSeconds: 0 })).syncJobs.length, 0);

  const beforeConfig = await svc.heartbeat(device, {}, null);
  assert.equal(beforeConfig.config.erpTargets[0].companyGuid, companyGuid);
  const verified = { connections: { [connection.id]: { reachable: true, company, companyGuid, code: null } } };
  await svc.heartbeat(otherDevice, verified, null);
  await svc.heartbeat(device, { connections: { [connection.id]: { reachable: true, company, companyGuid: "wrong-guid", code: null } } }, null);
  await svc.heartbeat(device, { connections: { [connection.id]: { reachable: true, company, companyGuid, code: "tally_company_mismatch" } } }, null);
  assert.equal((await svc.poll(device, { waitSeconds: 0 })).syncJobs.length, 0);

  await Promise.all([svc.heartbeat(device, verified, null), svc.heartbeat(device, verified, null)]);
  const work = await svc.poll(device, { waitSeconds: 0 });
  assert.deepEqual(work.syncJobs.map((entry) => [entry.id, entry.attempt]), [[job.id, 1]]);
  const result = { ok: true, body: `<COMPANY NAME="${company}"><GUID>${companyGuid}</GUID></COMPANY>` };
  await svc.reportSyncJob(device, job.id, { attempt: 1, result });
  const [completed] = await store.select<SyncJobRow>("sync_jobs", { business_id: ctxA.businessId, id: job.id });
  assert.equal(completed.status, "completed");
  assert.equal(await store.count("sync_attempts", { business_id: ctxA.businessId, job_id: job.id }), 1);
});

test("HTTP permission failure retains diagnostics and reaches connection and job views", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const connection = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Fixture", companyGuid: "fixture-guid" } });
  const { syncJobs: [job] } = await svc.poll(device, { waitSeconds: 0 });
  const detail = "127.0.0.1:9000 is not an allowed local ERP address for this computer";
  await svc.reportSyncJob(device, job.id, { attempt: job.attempt, result: { ok: false, code: "not_permitted", retryable: false, detail } });
  const view = (await svc.listErpConnections(ctxA)).connections.find(c => c.id === connection.id)!;
  assert.match(view.error!.body, /host and port/);
  assert.doesNotMatch(view.error!.body, /folder/);
  const jobView = (await svc.listJobs(ctxA)).find(j => j.id === job.id)!;
  assert.match(jobView.error!.body, /host and port/);
  assert.ok(jobView.technical?.includes(detail), "the native rejection detail is retained");
});

test("document payload is bounded and rejects missing paper/text and malformed QR", () => {
  const d={version:1,paper:"A4",title:"Invoice",lines:["₹10,000 · textile"]};
  assert.equal(validateDocument(d).lines[0],d.lines[0]);
  for(const value of [null,{...d,paper:"RAW"},{...d,lines:[]},{...d,lines:["x".repeat(2001)]},{...d,qr:[[true]]}]) assert.throws(()=>validateDocument(value));
});
test("document queue requires compatible printer, carries immutable snapshot and deduplicates", async () => {
  fresh();const {device}=await pair(ctxA);
  const labelPrinter=await withPrinter(ctxA,device);
  const document=validateDocument({version:1,paper:"A5",title:"Job slip",lines:["Textile · 12 pcs"]});
  await assert.rejects(svc.createPrintJob(ctxA,{kind:"document",document,labels:[],printerId:labelPrinter.id}),/document printer/);
  await svc.heartbeat(device,{printers:[{systemName:"Fixture Laser",driver:"Laser",status:"online"}]},null);
  const printer=await svc.addPrinter(ctxA,{deviceId:device.id,systemName:"Fixture Laser",purpose:"documents"});
  const input={kind:"document" as const,document,labels:[],printerId:printer.id,idempotencyKey:"document-request"};
  const a=await svc.createPrintJob(ctxA,input),b=await svc.createPrintJob(ctxA,input);
  assert.equal(a.job.id,b.job.id);assert.equal(b.duplicate,true);
  document.lines[0]="Client edited after enqueue";
  const work=await svc.poll(device);
  assert.equal(work.printJobs[0].document?.lines[0],"Textile · 12 pcs");
  assert.equal(work.printJobs[0].template,null);assert.equal(work.printJobs[0].quantity,1);
});
test("document printer tests use the GDI document protocol instead of unsupported TEXT", async () => {
  fresh();const {device}=await pair(ctxA);
  await svc.heartbeat(device,{printers:[{systemName:"Microsoft Print to PDF",driver:"PDF",status:"online"}]},null);
  const printer=await svc.addPrinter(ctxA,{deviceId:device.id,systemName:"Microsoft Print to PDF",purpose:"documents"});
  await assert.rejects(svc.testPrint(ctxA,printer.id,"label-template"),/label printer/);
  const job=await svc.testPrint(ctxA,printer.id);
  assert.equal(job.kind,"document");
  const work=(await svc.poll(device)).printJobs[0];
  assert.equal(work.document?.paper,"A4");assert.equal(work.template,null);assert.equal(work.quantity,1);
  assert.ok(work.document?.lines.includes("Amount: ₹210.00"));assert.ok(work.document?.lines.includes("हिन्दी पाठ"));
});
test("automatic vouchers use only exact reviewed identities and preserve inclusive totals", () => {
  const snapshot={id:"sale",customer_id:"customer",total:1050,document:{document:{form:"si",h:{date:"2026-10-12",tax_inclusive:true},lines:[{pid:"product",name:"Untrusted current name",qty:1,rate:1050,gst:5,unit:"pcs"}]}}} as unknown as Parameters<typeof saleVoucher>[0];
  const mappings=[{kind:"customer",canonical_id:"customer",decision:"linked",evidence:{name:"Approved debtor"}},{kind:"product",canonical_id:"product",decision:"linked",evidence:{name:"Approved textile",unit:"pcs"}}];
  const v=saleVoucher(snapshot,"SAL-1",mappings);
  assert.equal(v.party.ledgerName,"Approved debtor");assert.equal(v.lines[0].itemName,"Approved textile");assert.equal(v.total,1050);assert.equal(v.lines[0].taxable,1000);
  assert.throws(()=>saleVoucher(snapshot,"SAL-1",[]),/approved/);
  assert.throws(()=>saleVoucher({...snapshot,total:2000},"SAL-1",mappings),/totals/);
  assert.throws(()=>saleVoucher(snapshot,"SAL-1",[...mappings,mappings[1]]),/Exactly one/);
});
test("Tally mixed-success import is not accepted as completed",()=>{
  const c=new TallyConnector({mode:"bridge_local_http",config:{company:"Fixture"},mappings:{}});
  for(const body of ["<RESPONSE><CREATED>1</CREATED><ERRORS>1</ERRORS></RESPONSE>","<RESPONSE><ALTERED>1</ALTERED></RESPONSE>"])
    assert.equal(c.interpret("create_sale",{ok:true,body}).ok,false);
});

test("Tally receipt evidence uses GUID/version and exact bill allocations", () => {
  const xml = '<ENVELOPE><VOUCHER><GUID>stable-guid</GUID><ALTERID>12</ALTERID><DATE>20261010</DATE><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><ALLLEDGERENTRIES.LIST><LEDGERNAME>Customer &amp; Co</LEDGERNAME><BILLALLOCATIONS.LIST><NAME>SALE/10</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>4000.00</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST></VOUCHER></ENVELOPE>';
  const [receipt] = parseTallyReceipts(xml);
  assert.equal(receipt.amount, 4000); assert.equal(receipt.party, "Customer & Co"); assert.equal(receipt.sourceVersion, "12");
  assert.equal(receipt.sourceId, parseTallyReceipts(xml.replace("4000.00", "5000.00"))[0].sourceId);
  assert.throws(() => parseTallyReceipts(xml.replace("4000.00", "-4000.00")), /Unsupported/);
  assert.throws(() => parseTallyReceipts(xml.replace("<GUID>stable-guid</GUID>", "")), /stable/);
  assert.throws(() => parseTallyReceipts('<!DOCTYPE x>' + xml), /Unsafe/);
  assert.throws(() => parseTallyReceipts(xml.slice(0,-11)), /Incomplete/);
  const cash='<ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-4000.00</AMOUNT><BILLALLOCATIONS.LIST></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>';
  const alias='<LEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-4000.00</AMOUNT></LEDGERENTRIES.LIST>';
  const realShape=xml.replace('</VOUCHER>',cash+alias+'</VOUCHER>');
  assert.equal(parseTallyReceipts(realShape)[0].paymentLedger,'Cash');
  assert.equal(parseTallyReceipts(realShape)[0].amount,4000);
});

test("receipt staging is immutable, tenant scoped and does not apply money", async () => {
  fresh();
  const conn = (await store.insert<ErpConnectionRow>("erp_connections", { business_id: ctxA.businessId, provider: "tally", display_name: "Tally", config: { company: "Fixture" } }))[0];
  const receipt = { sourceId: "id:allocation", voucherId: "id", sourceVersion: "1", amount: 4000, party: "Customer", billReference: "SALE/10", date: "2026-10-10", cancelled: false };
  await stageReceipts(conn, [receipt]); await stageReceipts(conn, [receipt]);
  const rows = await listReceiptEvidence(ctxA, conn.id);
  assert.equal(rows.length, 1); assert.equal(rows[0].status, "pending");
  assert.equal((await listReceiptEvidence(ctxB, conn.id)).length, 0);
  await assert.rejects(stageReceipts(conn, [{ ...receipt, amount: 5000 }]), /different data/);
  await stageReceipts(conn,[{...receipt,paymentLedger:'Cash'}]);
  const repaired=await listReceiptEvidence(ctxA,conn.id);assert.equal(repaired.length,1);assert.equal(repaired[0].evidence.paymentLedger,'Cash');
  await assert.rejects(stageReceipts(conn,[{...receipt,paymentLedger:'Other bank'}]),/different data/);
  await stageReceipts(conn,[{...receipt,sourceId:'reviewed',sourceVersion:'2'}]);
  await store.update('bridge_receipt_evidence',{business_id:ctxA.businessId,source_id:'reviewed'},{status:'applied',visit_id:'saved-visit',event_id:'saved-event'});
  await assert.rejects(stageReceipts(conn,[{...receipt,sourceId:'reviewed',sourceVersion:'2',paymentLedger:'Cash'}]),/different data/);
});

test("uncertain zero-progress print requires explicit audited reprint with unchanged identity", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const printer = await withPrinter(ctxA, device);
  const { job } = await svc.createPrintJob(ctxA, { title: "Uncertain fixture", printerId: printer.id, labels: label(2) });
  await store.update("print_jobs", { business_id: ctxA.businessId, id: job.id }, { status: "failed", error_code: "submission_uncertain", labels_printed: 0 });
  await assert.rejects(svc.printJobAction(ctxA, job.id, "retry"), /Check the printer/);
  const retried = await svc.printJobAction(ctxA, job.id, "retry", "all");
  assert.deepEqual(retried.payload, job.payload);
  assert.equal(await store.count("bridge_events", { business_id: ctxA.businessId, kind: "print_reprint_authorised", ref_id: job.id, audit: true }), 1);
});

let store: MemoryBridgeStore;
const ctxA: BridgeContext = { userId: "u-a", userName: "Meera", businessId: "biz-a", businessName: "Palki", role: "owner", canManage: true, canOperate: true };
const ctxB: BridgeContext = { ...ctxA, userId: "u-b", businessId: "biz-b", businessName: "Other" };
const staff: BridgeContext = { ...ctxA, userId: "u-s", role: "sales", canManage: false };
const viewer: BridgeContext = { ...ctxA, userId: "u-v", role: "viewer", canManage: false, canOperate: false };

function fresh() {
  store = new MemoryBridgeStore();
  store.locations.set("biz-a", [{ id: "loc-w", name: "Warehouse" }, { id: "loc-f", name: "Front Store" }]);
  setBridgeStore(store);
}

async function pair(ctx: BridgeContext, name = "Warehouse PC") {
  const { code } = await svc.createPairingCode(ctx, { locationId: "loc-w" });
  const paired = await svc.pairDevice({ code, name, os: "windows", osVersion: "11", bridgeVersion: "0.2.0", capabilities: ["printing", "erp_local_http"] }, "10.0.0.5");
  const device = await svc.authenticateDevice(`Bearer ${paired.accessToken}`);
  return { paired, device };
}

async function withPrinter(ctx: BridgeContext, device: BridgeDeviceRow, systemName = "ZDesigner ZD421-203dpi ZPL") {
  await svc.heartbeat(device, { printers: [{ systemName, driver: systemName, status: "online" }] }, null);
  return svc.addPrinter(ctx, { deviceId: device.id, systemName, purpose: "labels", locationId: "loc-w" });
}

const label = (copies: number) => [{ copies, fields: { item_name: "Cotton Kurta", size: "M", sku: "KUR-M", barcode: "8901234567890", piece_code: "TF7K3M9Q", mrp: "₹999" } }];

// ---------------------------------------------------------------------------

test("pairing code is single use and normalises input", async () => {
  fresh();
  const { code } = await svc.createPairingCode(ctxA, {});
  assert.match(code, /^TF-[2-9A-HJKMNP-Z]{3}-[2-9A-HJKMNP-Z]{3}$/);
  const typed = code.toLowerCase().replace(/-/g, " ");
  const paired = await svc.pairDevice({ code: typed, name: "Billing PC" }, "1.1.1.1");
  assert.ok(paired.deviceSecret.startsWith("tfd_"));
  await assert.rejects(svc.pairDevice({ code, name: "Again" }, "1.1.1.2"), /expired or was already used/);
  const devices = await store.select<BridgeDeviceRow>("bridge_devices", { business_id: "biz-a" });
  assert.equal(devices.length, 1);
  assert.notEqual(devices[0].secret_hash, paired.deviceSecret, "secret must be stored hashed");
});

test("expired pairing codes are rejected; a new code retires the old one", async () => {
  fresh();
  const first = await svc.createPairingCode(ctxA, {});
  const second = await svc.createPairingCode(ctxA, {});
  await assert.rejects(svc.pairDevice({ code: first.code }, null), /expired/);
  await store.update("bridge_pairing_codes", { business_id: "biz-a" }, { expires_at: new Date(Date.now() - 1000).toISOString() });
  await assert.rejects(svc.pairDevice({ code: second.code }, null), /expired/);
});

test("only owners/admins can create pairing codes", async () => {
  fresh();
  await assert.rejects(svc.createPairingCode(staff, {}), /owners and admins/);
});

test("admin pairing stays compatible with Bridge 0.2.0 and tenant state stays isolated", async () => {
  fresh();
  const admin: BridgeContext = { ...ctxA, userId: "u-admin", role: "admin", canManage: true };
  const { code, expiresAt } = await svc.createPairingCode(admin, {});
  assert.match(code, /^TF-[2-9A-HJKMNP-Z]{3}-[2-9A-HJKMNP-Z]{3}$/);
  assert.ok(new Date(expiresAt).getTime() > Date.now());
  const paired = await svc.pairDevice({
    code,
    name: "Windows acceptance PC",
    os: "windows",
    osVersion: "11",
    bridgeVersion: "0.2.0",
    capabilities: ["printing", "erp_local_http"],
  }, "10.0.0.20");
  assert.ok(paired.accessToken);
  assert.equal((await svc.listDevices(admin)).devices[0]?.bridgeVersion, "0.2.0");
  assert.equal((await svc.listDevices(ctxB)).devices.length, 0);
  await assert.rejects(svc.pairDevice({ code, name: "Second PC" }, "10.0.0.21"), /already used/);
});

test("device tokens: exchange, expiry, revocation", async () => {
  fresh();
  const { paired, device } = await pair(ctxA);
  const token = await svc.issueDeviceToken({ deviceId: device.id, deviceSecret: paired.deviceSecret });
  assert.ok(verifyAccessToken(token.accessToken));
  await assert.rejects(svc.issueDeviceToken({ deviceId: device.id, deviceSecret: "tfd_wrong" }), /Not signed in/);
  const expired = issueAccessToken(device, Date.now() - 60 * 60 * 1000).token;
  await assert.rejects(svc.authenticateDevice(`Bearer ${expired}`), /Not signed in/);
  // Flip a character in the middle of the signature (the last base64 character can carry unused bits).
  const sigStart = token.accessToken.lastIndexOf(".") + 10;
  const flipped = token.accessToken[sigStart] === "A" ? "B" : "A";
  const tampered = token.accessToken.slice(0, sigStart) + flipped + token.accessToken.slice(sigStart + 1);
  await assert.rejects(svc.authenticateDevice(`Bearer ${tampered}`), /Not signed in/);
  await svc.revokeDevice(ctxA, device.id);
  await assert.rejects(svc.authenticateDevice(`Bearer ${token.accessToken}`), /Not signed in|removed/);
  await assert.rejects(svc.issueDeviceToken({ deviceId: device.id, deviceSecret: paired.deviceSecret }), /removed/);
});

test("store refuses unscoped queries on tenant tables", async () => {
  fresh();
  await assert.rejects(store.select("print_jobs", {}), TenantScopeError);
  await assert.rejects(store.update("printers", { id: "x" }, { display_name: "y" }), TenantScopeError);
  await assert.rejects(store.insert("bridge_events", { kind: "x", title: "y" }), TenantScopeError);
});

test("tenant isolation: another business can't see or touch rows", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const printer = await withPrinter(ctxA, device);
  await svc.ensureOrganisation(ctxB);
  await assert.rejects(svc.updatePrinter(ctxB, printer.id, { displayName: "Hacked" }), /wasn't found/);
  await assert.rejects(svc.createPrintJob(ctxB, { printerId: printer.id, labels: label(1) }), /wasn't found|No printer/);
  assert.equal((await svc.listPrinters(ctxB)).printers.length, 0);
  const { device: deviceB } = await pair(ctxB, "Other PC");
  await svc.createPrintJob(ctxA, { printerId: printer.id, labels: label(2) });
  const work = await svc.poll(deviceB, { waitSeconds: 0 });
  assert.equal(work.printJobs.length, 0);
});

test("printer is detected from the OS name and becomes the default", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const zebra = await withPrinter(ctxA, device);
  assert.equal(zebra.language, "zpl");
  assert.equal(zebra.display_name, "Zebra ZD421-203dpi ZPL");
  assert.equal(svc.detectPrinterProfile("TSC TE244", null, "labels").language, "tspl");
  assert.equal(svc.detectPrinterProfile("HP LaserJet M404", null, "documents").language, "driver");
  const settings = await svc.getSettings("biz-a");
  assert.equal(settings.defaultPrinters.productLabels, zebra.id);
  await assert.rejects(svc.addPrinter(ctxA, { deviceId: device.id, systemName: "Not There", purpose: "labels" }), /Refresh/);
});

test("print job: default printer, idempotency, hold threshold, permissions", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const printer = await withPrinter(ctxA, device);
  const a = await svc.createPrintJob(staff, { labels: label(100), idempotencyKey: "po-1034-labels", requestedFrom: "threadflo_mobile", entityType: "purchase", entityId: "PO-1034" });
  assert.equal(a.job.printer_id, printer.id);
  assert.equal(a.job.quantity, 100);
  assert.equal(a.job.title, "Cotton Kurta (M)");
  assert.equal(a.job.template_snapshot?.name, "Product Label");
  const again = await svc.createPrintJob(staff, { labels: label(100), idempotencyKey: "po-1034-labels" });
  assert.equal(again.duplicate, true);
  assert.equal(again.job.id, a.job.id);
  await svc.saveSettings(ctxA, { holdLabelsAbove: 50 });
  const held = await svc.createPrintJob(staff, { labels: label(60) });
  assert.equal(held.job.status, "held");
  await assert.rejects(svc.createPrintJob(viewer, { labels: label(1) }), /permission/);
  await assert.rejects(svc.createPrintJob(staff, { labels: [{ copies: 0, fields: {} }] }), /between 1 and 10,000/);
  await assert.rejects(svc.createPrintJob(staff, { labels: label(20001) }), /10,000|20,000/);
});

test("purchase label preview: paper changes reject before queueing, exact layout is frozen", async () => {
  fresh();
  const {device}=await pair(ctxA);await withPrinter(ctxA,device);
  const reviewed=productLabelV1("50x30");
  await svc.saveSettings(ctxA,{productLabelPaper:"50x25"});
  await assert.rejects(svc.createPrintJob(ctxA,{labels:label(2),expectedLayout:reviewed,idempotencyKey:"reviewed-layout"}),/changed after preview/);
  assert.equal((await store.select("print_jobs",{business_id:ctxA.businessId})).length,0);
  const actual=productLabelV1("50x25"), result=await svc.createPrintJob(ctxA,{labels:label(2),expectedLayout:actual,idempotencyKey:"reviewed-layout"});
  assert.equal(result.job.template_snapshot?.height_mm,25);
  const longBarcode='UF-00000000-0000-4000-8000-000000000001';
  // The short piece code prints as an ordinary barcode on every standard paper. Words are cut to the paper, never the code.
  const piece={barcode:longBarcode,piece_code:'TF7K3M9Q'};
  for(const paper of PRODUCT_LABEL_PAPERS){
    const layout=productLabelV1(paper);assert.deepEqual(layout.elements.filter(e=>e.type==='qr'||e.type==='barcode').map(e=>[e.type,'field' in e&&e.field]),[['barcode','piece_code']]);
    for(const dpi of [203,300])assert.ok(labelIdentityFits(layout,piece,dpi),`${paper} at ${dpi} dpi`);
    for(const e of layout.elements)assert.ok(e.x+('size' in e?e.size:e.w)<=layout.widthMm&&e.y+('size' in e?e.size:e.type==='text'?e.fontSize*1.45:e.h)<=layout.heightMm,`${paper} ${e.id}`);
    const {job}=await svc.createPrintJob(ctxA,{labels:[{copies:1,fields:{...piece,item_name:'Hand embroidered maroon bridal lehenga with dupatta, silk'}}],productLabelPaper:paper,expectedLayout:layout});
    assert.deepEqual([job.payload[0].fields.barcode,job.payload[0].fields.piece_code],[longBarcode,'TF7K3M9Q']);if(paper!=='100x50')assert.match(job.payload[0].fields.item_name,/\.\.$/);
  }
  const item=await svc.createPrintJob(ctxA,{labels:[{copies:1,fields:{barcode:'8901234567890',item_name:'Kurta'}}],productLabelPaper:'50x30'});
  assert.deepEqual(item.job.template_snapshot?.elements.filter(e=>e.type==='barcode').map(e=>[e.type==='barcode'&&e.field,e.type==='barcode'&&e.w]),[['barcode',45]],'an item without a piece code still prints its own barcode');
  assert.equal(labelIdentityFits(actual,{barcode:longBarcode},203),false,'a label without its code is never printed');
  assert.equal(labelIdentityFits({...actual,elements:actual.elements.map(e=>e.type==='barcode'?{...e,field:'barcode' as const}:e)},piece,203),false,'the long code is still refused as bars');
  const wide=await svc.createPrintJob(ctxA,{labels:[{copies:1,fields:piece}],productLabelPaper:'100x50',expectedLayout:productLabelV1('100x50')});
  assert.equal(wide.job.template_snapshot?.width_mm,100);
  await svc.saveSettings(ctxA,{productLabelPaper:"100x50"});
  const replay=await svc.createPrintJob(ctxA,{labels:label(2),expectedLayout:actual,idempotencyKey:"reviewed-layout"});
  assert.equal(replay.job.id,result.job.id,"acknowledgement retry does not create another print");
});

test("agent claims, fencing tokens and completion", async () => {
  fresh();
  const { device } = await pair(ctxA);
  await withPrinter(ctxA, device);
  const { job } = await svc.createPrintJob(ctxA, { labels: label(10) });
  const work = await svc.poll(device, { waitSeconds: 0 });
  assert.equal(work.printJobs.length, 1);
  const claimed = work.printJobs[0];
  assert.equal(claimed.attempt, 1);
  assert.equal(claimed.startAt, 0);
  assert.equal(claimed.printer.language, "zpl");
  assert.ok(claimed.template && claimed.template.elements.length > 0);
  // Second poll gets nothing.
  assert.equal((await svc.poll(device, { waitSeconds: 0 })).printJobs.length, 0);
  // A stale attempt number is rejected.
  const stale = await svc.reportPrintJob(device, job.id, { attempt: 0, status: "completed", labelsPrinted: 10 });
  assert.equal(stale.accepted, false);
  await svc.reportPrintJob(device, job.id, { attempt: 1, status: "printing", labelsPrinted: 4 });
  const done = await svc.reportPrintJob(device, job.id, { attempt: 1, status: "completed", labelsPrinted: 10 });
  assert.equal(done.accepted, true);
  const row = (await store.select<PrintJobRow>("print_jobs", { business_id: "biz-a", id: job.id }))[0];
  assert.equal(row.status, "completed");
  assert.equal(row.labels_printed, 10);
  const overview = await svc.getOverview(ctxA);
  assert.equal(overview.activity[0].title, "10 product labels sent to OS print queue");
});

test("a Bridge claim failure still delivers the other queue's committed claim", async () => {
  for (const failedLane of ["print", "sync"] as const) {
    fresh();
    const { device } = await pair(ctxA);
    await withPrinter(ctxA, device);
    const { job: print } = await svc.createPrintJob(ctxA, { labels: label(2) });
    const connection = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Fixture" } });
    const [sync] = await store.select<SyncJobRow>("sync_jobs", { business_id: ctxA.businessId, connection_id: connection.id });
    assert(sync, "fixture has a real queued Bridge read");

    const claimPrint = store.claimPrintJobs.bind(store);
    const claimSync = store.claimSyncJobs.bind(store);
    let signalClaim!: () => void;
    const committed = new Promise<void>(resolve => { signalClaim = resolve; });
    const throwAfterOtherClaim = async () => {
      await committed;
      throw new Error(`${failedLane} claim failed after the other claim committed`);
    };
    store.claimPrintJobs = failedLane === "print" ? throwAfterOtherClaim
      : (...args) => claimPrint(...args).finally(signalClaim);
    store.claimSyncJobs = failedLane === "sync" ? throwAfterOtherClaim
      : (...args) => claimSync(...args).finally(signalClaim);

    try {
      const partial = await svc.poll(device, { waitSeconds: 0 });
      assert.deepEqual(partial.printJobs.map(job => [job.id, job.attempt]), failedLane === "sync" ? [[print.id, 1]] : []);
      assert.deepEqual(partial.syncJobs.map(job => [job.id, job.attempt]), failedLane === "print" ? [[sync.id, 1]] : []);
    } finally {
      store.claimPrintJobs = claimPrint;
      store.claimSyncJobs = claimSync;
    }

    const recovered = await svc.poll(device, { waitSeconds: 0 });
    assert.deepEqual(recovered.printJobs.map(job => [job.id, job.attempt]), failedLane === "print" ? [[print.id, 1]] : []);
    assert.deepEqual(recovered.syncJobs.map(job => [job.id, job.attempt]), failedLane === "sync" ? [[sync.id, 1]] : []);
    const subsequent = await svc.poll(device, { waitSeconds: 0 });
    assert.deepEqual(subsequent, { printJobs: [], syncJobs: [], discoverPrinters: false });
    assertRecovery("partial_execution", recovered.printJobs.length + recovered.syncJobs.length === 1 ? "recovered" : null,
      subsequent.printJobs.length + subsequent.syncJobs.length);
  }
});

test("a Bridge poll lost after claiming recovers safe jobs and holds an uncertain ERP write", async () => {
  fresh();
  const { device } = await pair(ctxA);
  await withPrinter(ctxA, device);
  const connection = await svc.createErpConnection(ctxA, {
    provider: "tally", deviceId: device.id, config: { company: "Fixture", companyGuid: "fixture-guid", expectedCompanyGuid: "fixture-guid" },
  });
  // Finish the setup probe so the second poll contains only the intended fixture work.
  const probe = await svc.poll(device, { waitSeconds: 0 });
  for (const job of probe.syncJobs) {
    await svc.reportSyncJob(device, job.id, {
      attempt: job.attempt, result: { ok: true, body: '<COMPANY NAME="Fixture"><NAME>Fixture</NAME><GUID>fixture-guid</GUID></COMPANY>' },
    });
  }
  const { job: print } = await svc.createPrintJob(ctxA, { labels: label(2) });
  const read = await svc.readTallyReceipts(ctxA, connection.id);
  const write = await svc.postVoucher(ctxA, "sale", {
    localId: "fixture-lost", number: "SI/10", date: "2026-10-06", party: { name: "Fixture" },
    lines: [{ itemName: "K", quantity: 1, unit: "pcs", rate: 1, taxable: 1, gstPercent: 0 }],
    cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 1,
  });

  // Both queue claims commit, then a later read aborts the response to the agent.
  const select = store.select.bind(store);
  store.select = (...args) => {
    if (args[0] === "bridge_devices") return Promise.reject(new Error("Fixture interrupted the response after both claims"));
    return select(...args);
  };
  try {
    await assert.rejects(svc.poll(device, { waitSeconds: 0 }), /response after both claims/);
  } finally {
    store.select = select;
  }

  const scope = { business_id: ctxA.businessId };
  const printState = () => store.select<PrintJobRow>("print_jobs", { ...scope, id: print.id }).then(([row]) => row);
  const syncState = (id: string) => store.select<SyncJobRow>("sync_jobs", { ...scope, id }).then(([row]) => row);
  assert.equal((await printState()).status, "claimed");
  assert.equal((await printState()).attempt_count, 1);
  assert.equal((await syncState(read.id)).status, "running");
  assert.equal((await syncState(read.id)).attempt_count, 1);
  assert.equal((await syncState(write.id)).status, "running");
  assert.equal((await syncState(write.id)).attempt_count, 1);

  const expired = { lease_expires_at: new Date(Date.now() - 1000).toISOString() };
  await store.update("print_jobs", { ...scope, id: print.id }, expired);
  await store.update("sync_jobs", { ...scope, id: read.id }, expired);
  await store.update("sync_jobs", { ...scope, id: write.id }, expired);
  const recovered = await svc.poll(device, { waitSeconds: 0 });
  assert.deepEqual(recovered.printJobs.map(job => [job.id, job.attempt, job.startAt]), [[print.id, 2, 0]]);
  assert.deepEqual(recovered.syncJobs.map(job => [job.id, job.attempt]), [[read.id, 2]]);
  const unsafe = await syncState(write.id);
  assert.equal(unsafe.status, "failed");
  assert.equal(unsafe.error_code, "interrupted");
  assert.equal(unsafe.attempt_count, 1);
  assertRecovery("lost_acknowledgement", recovered.printJobs[0]?.attempt === 2 && recovered.syncJobs[0]?.attempt === 2 ? "recovered" : null,
    recovered.syncJobs.filter(job => job.id === write.id).length);

  const stalePrint = await svc.reportPrintJob(device, print.id, { attempt: 1, status: "completed", labelsPrinted: 2 });
  const staleRead = await svc.reportSyncJob(device, read.id, { attempt: 1, result: { ok: true, body: "<DATA/>" } });
  assert.equal(stalePrint.accepted, false);
  assert.equal(staleRead.accepted, false);
  assertRecovery("replaced_claim", !stalePrint.accepted && !staleRead.accepted ? "fenced" : null, (await printState()).labels_printed);
  await assert.rejects(svc.syncJobAction(ctxA, write.id, "retry"), /blind resend is blocked/);
  assert.deepEqual(await syncState(write.id), unsafe);

  const reconciliation = await svc.syncJobAction(ctxA, write.id, "reconcile");
  assert.equal(reconciliation.is_idempotent, true);
  assert.equal(reconciliation.entity_id, write.id);
  assert.equal((await svc.syncJobAction(ctxA, write.id, "reconcile")).id, reconciliation.id);
  const subsequent = await svc.poll(device, { waitSeconds: 0 });
  assert.deepEqual(subsequent.printJobs, []);
  assert.deepEqual(subsequent.syncJobs.map(job => job.id), [reconciliation.id]);
  assert.deepEqual(await syncState(write.id), unsafe);
  assertRecovery("human_review", unsafe.error_code === "interrupted" ? "held" : null,
    subsequent.syncJobs.filter(job => job.id === write.id).length);
  assertRecovery("duplicate_delivery", subsequent.syncJobs[0]?.id === reconciliation.id ? "fenced" : null,
    subsequent.syncJobs.length - 1);
});

test("Bridge poll still fails when neither queue can provide a claim", async () => {
  fresh();
  const { device } = await pair(ctxA);
  store.claimSyncJobs = async () => { throw new Error("sync claim unavailable"); };
  await assert.rejects(svc.poll(device, { waitSeconds: 0 }), /sync claim unavailable/);
  store.claimPrintJobs = async () => { throw new Error("print claim unavailable"); };
  await assert.rejects(svc.poll(device, { waitSeconds: 0 }), /print claim unavailable/);
});

test("cancel during printing tells the agent to stop", async () => {
  fresh();
  const { device } = await pair(ctxA);
  await withPrinter(ctxA, device);
  const { job } = await svc.createPrintJob(ctxA, { labels: label(50) });
  await svc.poll(device, { waitSeconds: 0 });
  // Simulate someone cancelling: the agent's next progress report must be told to stop.
  await store.update("print_jobs", { business_id: "biz-a", id: job.id }, { status: "cancelled" });
  const progress = await svc.reportPrintJob(device, job.id, { attempt: 1, status: "printing", labelsPrinted: 10 });
  assert.equal(progress.stop, true);
});

test("interrupted print: explicit choice between remaining and all", async () => {
  fresh();
  const { device } = await pair(ctxA);
  await withPrinter(ctxA, device);
  const { job } = await svc.createPrintJob(ctxA, { labels: label(10) });
  await svc.poll(device, { waitSeconds: 0 });
  await svc.reportPrintJob(device, job.id, { attempt: 1, status: "printing", labelsPrinted: 6 });
  // Lease lapses (agent crashed mid-print) and another poll releases it.
  await store.update("print_jobs", { business_id: "biz-a", id: job.id }, { lease_expires_at: new Date(Date.now() - 1000).toISOString() });
  const afterExpiry = await svc.poll(device, { waitSeconds: 0 });
  let row = (await store.select<PrintJobRow>("print_jobs", { business_id: "biz-a", id: job.id }))[0];
  assert.equal(row.status, "failed");
  assert.equal(row.error_code, "interrupted");
  assertRecovery("human_review", row.error_code === "interrupted" ? "held" : null, afterExpiry.printJobs.length);
  const view = (await svc.listJobs(ctxA, "printing")).find((j) => j.id === job.id)!;
  assert.equal(view.remaining, 4);
  assert.equal(view.error?.action, "Print remaining");
  await assert.rejects(svc.printJobAction(ctxA, job.id, "retry"), /unacknowledged labels or all/);
  await svc.printJobAction(ctxA, job.id, "retry", "remaining");
  const work = await svc.poll(device, { waitSeconds: 0 });
  assert.equal(work.printJobs[0].startAt, 6);
  assert.equal(work.printJobs[0].attempt, 2);
  row = (await store.select<PrintJobRow>("print_jobs", { business_id: "biz-a", id: job.id }))[0];
  assert.equal(row.labels_printed, 6);
});

test("late completion after an offline print is accepted for the same attempt", async () => {
  fresh();
  const { device } = await pair(ctxA);
  await withPrinter(ctxA, device);
  const { job } = await svc.createPrintJob(ctxA, { labels: label(3) });
  await svc.poll(device, { waitSeconds: 0 });
  await store.update("print_jobs", { business_id: "biz-a", id: job.id }, { lease_expires_at: new Date(Date.now() - 1000).toISOString() });
  // Another device in the business polls and releases the expired lease (job was claimed, 0 printed -> queued).
  const { device: other } = await pair(ctxA, "Billing PC");
  await svc.poll(other, { waitSeconds: 0 });
  assert.equal((await store.select<PrintJobRow>("print_jobs", { business_id: "biz-a", id: job.id }))[0].status, "queued");
  const late = await svc.reportPrintJob(device, job.id, { attempt: 1, status: "completed", labelsPrinted: 3 });
  assert.equal(late.accepted, true);
  assert.equal((await store.select<PrintJobRow>("print_jobs", { business_id: "biz-a", id: job.id }))[0].status, "completed");
});

test("heartbeat marks vanished printers offline and records reconnects", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const printer = await withPrinter(ctxA, device);
  await svc.heartbeat(device, { printers: [] }, null);
  const view = (await svc.listPrinters(ctxA)).printers.find((p) => p.id === printer.id)!;
  assert.equal(view.online, false);
  assert.equal(view.statusDetail, "printer_not_found");
  await store.update("bridge_devices", { business_id: "biz-a", id: device.id }, { last_seen_at: new Date(Date.now() - 10 * 60_000).toISOString() });
  const stale = (await store.select<BridgeDeviceRow>("bridge_devices", { business_id: "biz-a", id: device.id }))[0];
  const res = await svc.heartbeat(stale, { printers: [{ systemName: printer.system_name, status: "online" }] }, null);
  assert.equal(res.config.heartbeatSeconds, 30);
  const sessions = await store.count("bridge_connections", { business_id: "biz-a", device_id: device.id });
  assert.equal(sessions, 2);
});

test("ERP: Tally connect, health check, voucher posting and friendly failure", async () => {
  fresh();
  const { device } = await pair(ctxA, "Billing Counter PC");
  const conn = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { port: 9000, company: "Palki Textiles" } });
  assert.equal(conn.is_primary, true);
  assert.equal(conn.status, "checking");
  // Health check was queued automatically.
  let work = await svc.poll(device, { waitSeconds: 0 });
  assert.equal(work.syncJobs.length, 1);
  const check = work.syncJobs[0];
  assert.equal(check.operation, "health_check");
  assert.equal((check.instruction as { transport: string }).transport, "local_http");
  await svc.reportSyncJob(device, check.id, { attempt: check.attempt, result: { ok: true, status: 200, body: `<ENVELOPE><COMPANY NAME="Palki Textiles"><NAME>Palki Textiles</NAME></COMPANY></ENVELOPE>` } });
  let row = (await store.select<ErpConnectionRow>("erp_connections", { business_id: "biz-a", id: conn.id }))[0];
  assert.equal(row.status, "connected");

  // Post a sale through the ERP service.
  const voucher = { localId: "sale-1", number: "SI/0001/26-27", date: "2026-10-06", party: { name: "Walk-in Customer" }, lines: [{ itemName: "Cotton Kurta", quantity: 2, unit: "pcs", rate: 500, taxable: 1000, gstPercent: 5 }], cgst: 25, sgst: 25, igst: 0, roundOff: 0, total: 1050 };
  const job = await svc.postVoucher(ctxA, "sale", voucher);
  const dup = await svc.postVoucher(ctxA, "sale", voucher);
  assert.equal(dup.id, job.id, "same voucher must not be queued twice");
  work = await svc.poll(device, { waitSeconds: 0 });
  const post = work.syncJobs.find((j) => j.id === job.id)!;
  assert.match((post.instruction as { body: string }).body, /VCHTYPE="Sales"/);
  await svc.reportSyncJob(device, post.id, { attempt: post.attempt, result: { ok: true, status: 200, body: "<RESPONSE><CREATED>0</CREATED><ERRORS>1</ERRORS><LINEERROR>Ledger 'Walk-in Customer' does not exist!</LINEERROR></RESPONSE>" } });
  const failed = (await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: job.id }))[0];
  assert.equal(failed.status, "failed");
  assert.equal(failed.error_code, "tally_missing_ledger");
  const view = (await svc.listJobs(ctxA, "erp")).find((j) => j.id === job.id)!;
  assert.equal(view.error?.title, "A ledger is missing in Tally.");
  assert.ok(view.technical?.includes("does not exist"), "technical detail is kept for diagnostics");
  row = (await store.select<ErpConnectionRow>("erp_connections", { business_id: "biz-a", id: conn.id }))[0];
  assert.equal(row.status, "needs_attention");

  // Retry succeeds and records the voucher id.
  await svc.syncJobAction(ctxA, job.id, "retry");
  work = await svc.poll(device, { waitSeconds: 0 });
  const retry = work.syncJobs.find((j) => j.id === job.id)!;
  await svc.reportSyncJob(device, retry.id, { attempt: retry.attempt, result: { ok: true, status: 200, body: "<RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS><LASTVCHID>23983</LASTVCHID></RESPONSE>" } });
  row = (await store.select<ErpConnectionRow>("erp_connections", { business_id: "biz-a", id: conn.id }))[0];
  assert.equal(row.status, "connected");
  assert.equal(row.config.lastVoucher, "23983");
  const list = await svc.listErpConnections(ctxA);
  assert.equal(list.connections[0].vouchersToday, 1);
});

test("ERP: unreachable Tally retries with backoff, then fails", async () => {
  fresh();
  const { device } = await pair(ctxA);
  await svc.saveSettings(ctxA, { retryFailedJobs: 1 });
  const conn = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "X" } });
  await svc.poll(device, { waitSeconds: 0 }).then((w) => Promise.all(w.syncJobs.map((j) => svc.reportSyncJob(device, j.id, { attempt: j.attempt, result: { ok: true, body: "<COMPANY NAME=\"X\"><NAME>X</NAME></COMPANY>" } }))));
  const job = await svc.postVoucher(ctxA, "purchase", { localId: "p-1", number: "PE/1", date: "2026-10-06", party: { name: "Jaipur Prints" }, lines: [{ itemName: "Fabric", quantity: 1, unit: "m", rate: 100, taxable: 100, gstPercent: 5 }], cgst: 2.5, sgst: 2.5, igst: 0, roundOff: 0, total: 105 });
  let w = await svc.poll(device, { waitSeconds: 0 });
  await svc.reportSyncJob(device, job.id, { attempt: w.syncJobs[0].attempt, result: { ok: false, code: "connect_refused", retryable: true, detail: "ECONNREFUSED" } });
  let row = (await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: job.id }))[0];
  assert.equal(row.status, "queued");
  assert.ok(new Date(row.next_attempt_at).getTime() > Date.now() + 20_000, "backoff applied");
  // Not claimable until the backoff passes.
  const duringBackoff = await svc.poll(device, { waitSeconds: 0 });
  assert.equal(duringBackoff.syncJobs.length, 0);
  assertRecovery("retryable_failure", row.status === "queued" ? "deferred" : null, duringBackoff.syncJobs.length);
  await store.update("sync_jobs", { business_id: "biz-a", id: job.id }, { next_attempt_at: new Date().toISOString() });
  w = await svc.poll(device, { waitSeconds: 0 });
  await svc.reportSyncJob(device, job.id, { attempt: w.syncJobs[0].attempt, result: { ok: false, code: "connect_refused", retryable: true } });
  row = (await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: job.id }))[0];
  assert.equal(row.status, "failed");
  assert.equal(row.error_code, "tally_not_running");
  const e = friendlyError(row.error_code, { device: "Billing Counter PC" });
  assert.equal(e.title, "Could not reach TallyPrime.");
  assert.ok(!/ECONNREFUSED/.test(e.body));
  assert.ok(conn);
});

test("Tally downtime pauses reads, keeps the printer queue, and does not revive a failed write", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const conn = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Shop", companyGuid: "guid", expectedCompanyGuid: "guid" } });
  const printer = await withPrinter(ctxA, device);
  const printed = (await svc.createPrintJob(ctxA, { labels: label(1), printerId: printer.id, idempotencyKey: "during-tally-down" })).job;
  const read = await svc.readTallyReceipts(ctxA, conn.id);
  assert.equal((await svc.readTallyReceipts(ctxA, conn.id)).id, read.id, "equivalent pending receipt reads collapse");
  await svc.heartbeat(device, {
    printers: [{ systemName: "ZDesigner ZD421-203dpi ZPL", driver: "ZDesigner", status: "online" }],
    printerStatuses: { "ZDesigner ZD421-203dpi ZPL": "online" },
    connections: { [conn.id]: { reachable: false, code: "connect_refused" } },
  }, null);
  const held = (await store.select<ErpConnectionRow>("erp_connections", { business_id: "biz-a", id: conn.id }))[0];
  assert.equal(held.status, "needs_attention");
  assert.equal(held.last_error_code, "tally_not_running");
  assert.equal(svc.tallyAutomaticHold(held), true);
  assert.equal((await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: read.id }))[0].status, "paused");
  const purchase = await svc.postVoucher(ctxA, "purchase", { localId: "p-down", number: "PE/9", date: "2026-10-06", party: { name: "Mill" }, lines: [{ itemName: "Fabric", quantity: 1, unit: "m", rate: 10, taxable: 10, gstPercent: 0 }], cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 10 });
  const polled = await svc.poll(device, { waitSeconds: 0 });
  assert.ok(polled.printJobs.some((job) => job.id === printed.id));
  assert.ok(polled.syncJobs.some((job) => job.id === purchase.id));
  assert.ok(!polled.syncJobs.some((job) => job.operation === "get_payments"));
  assertRecovery("provider_unavailable", held.last_error_code === "tally_not_running" ? "deferred" : null,
    polled.syncJobs.filter(job => job.operation === "get_payments").length);
  const claimed = polled.syncJobs.find((job) => job.id === purchase.id)!;
  await svc.reportSyncJob(device, purchase.id, { attempt: claimed.attempt, result: { ok: false, code: "timeout", retryable: true } });
  assert.equal((await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: purchase.id }))[0].status, "failed");
  await svc.heartbeat(device, {
    printers: [{ systemName: "ZDesigner ZD421-203dpi ZPL", status: "online" }],
    printerStatuses: { "ZDesigner ZD421-203dpi ZPL": "online" },
    connections: { [conn.id]: { reachable: true, code: null } },
  }, null);
  assert.equal((await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: read.id }))[0].status, "queued");
  assert.equal((await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: purchase.id }))[0].status, "failed");
  const [livePrinter] = await store.select<{ status: string }>("printers", { business_id: "biz-a", id: printer.id });
  assert.equal(livePrinter.status, "online");
  await svc.heartbeat(device, { connections: { [conn.id]: { reachable: true, code: "tally_company_mismatch" } } }, null);
  assert.equal((await store.select<ErpConnectionRow>("erp_connections", { business_id: "biz-a", id: conn.id }))[0].last_error_code, "tally_company_mismatch");
  assert.equal((await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: purchase.id }))[0].status, "failed");
});

test("ERP: a job held offline and never run is released, not marked interrupted", async () => {
  fresh();
  const { device } = await pair(ctxA);
  await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "X" } });
  await svc.poll(device, { waitSeconds: 0 }).then((w) => Promise.all(w.syncJobs.map((j) => svc.reportSyncJob(device, j.id, { attempt: j.attempt, result: { ok: true, body: "<COMPANY NAME=\"X\"><NAME>X</NAME></COMPANY>" } }))));
  const job = await svc.postVoucher(ctxA, "sale", { localId: "s-9", number: "SI/9", date: "2026-10-06", party: { name: "A" }, lines: [{ itemName: "K", quantity: 1, unit: "pcs", rate: 1, taxable: 1, gstPercent: 0 }], cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 1 });
  const w = await svc.poll(device, { waitSeconds: 0 });
  // Lease lapses while the agent is offline; the server marks the write interrupted…
  await store.update("sync_jobs", { business_id: "biz-a", id: job.id }, { lease_expires_at: new Date(Date.now() - 1000).toISOString() });
  await store.claimSyncJobs("biz-a", device.id, 0, 60);
  assert.equal((await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: job.id }))[0].error_code, "interrupted");
  // …then the agent reconnects and says it never started it.
  const res = await svc.reportSyncJob(device, job.id, { attempt: w.syncJobs[0].attempt, released: true });
  assert.equal(res.accepted, true);
  const row = (await store.select<SyncJobRow>("sync_jobs", { business_id: "biz-a", id: job.id }))[0];
  assert.equal(row.status, "queued");
  assert.equal(row.error_code, null);
  assert.equal(row.attempt_count, 0);
});

test("ERP: one primary; disconnect promotes the next; duplicates refused", async () => {
  fresh();
  const tally = await svc.createErpConnection(ctxA, { provider: "tally", config: {} });
  const success = await svc.createErpConnection(ctxA, { provider: "success", mode: "bridge_local_http", config: { server: "192.168.1.50", database: "SUCCESSDB" } });
  assert.equal(tally.is_primary, true);
  assert.equal(success.is_primary, false);
  assert.equal(success.status, "pending_setup");
  await assert.rejects(svc.createErpConnection(ctxA, { provider: "tally" }), /already connected/);
  await assert.rejects(svc.createErpConnection(ctxA, { provider: "success", mode: "bridge_local_http", config: { server: "evil.example.com" } }), /local network/);
  await svc.makePrimary(ctxA, success.id);
  await svc.disconnectErp(ctxA, success.id);
  const { connections } = await svc.listErpConnections(ctxA);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].isPrimary, true);
  await assert.rejects(svc.testErpConnection(ctxA, tally.id), /Choose which computer/);
});

test("Success connector is honest: only a reachability check", () => {
  const c = new SuccessConnector({ mode: "bridge_odbc", config: { dsn: "SUCCESSDB" }, mappings: {} });
  assert.equal(c.capabilities.supportsSales, false);
  assert.equal(c.healthCheck().instruction.transport, "odbc_query");
  assert.throws(() => c.createSale({} as never), ErpCapabilityError);
  assert.throws(() => c.getItems(), ErpCapabilityError);
  const vendor = new SuccessConnector({ mode: "vendor_api", config: {}, mappings: {} });
  assert.equal(vendor.healthCheck().instruction.transport, "unsupported");
});

test("Tally XML: balanced signs, escaping, and response parsing", () => {
  const xml = buildVoucherXml("Sales", {
    localId: "s1", number: "SI/1", date: "2026-10-06", party: { name: "A & B <Traders>" },
    lines: [{ itemName: "Kurta", quantity: 2, unit: "pcs", rate: 500, taxable: 1000, gstPercent: 5 }],
    cgst: 25, sgst: 25, igst: 0, roundOff: 0.4, total: 1050.4,
  }, { itemLedger: "Sales", partyLedger: "A & B <Traders>", taxLedgers: { cgst: "Output CGST", sgst: "Output SGST", igst: "Output IGST" } });
  assert.ok(xml.includes("A &amp; B &lt;Traders&gt;"));
  assert.ok(!xml.includes("Output IGST"), "zero tax ledgers are omitted");
  const amounts = Array.from(xml.matchAll(/<LEDGERENTRIES\.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)).map((m) => Number(m[1]));
  const inventory = Array.from(xml.matchAll(/<ACCOUNTINGALLOCATIONS\.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)).map((m) => Number(m[1]));
  const sum = [...amounts, ...inventory].reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum) < 0.001, `voucher must balance, got ${sum}`);
  assert.equal(amounts[0], -1050.4, "party is debited on a sale");
  const r = parseImportResponse("<RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS><LASTVCHID>42</LASTVCHID></RESPONSE>");
  assert.deepEqual([r.created, r.lastVoucherId], [1, "42"]);
  assert.equal(classifyTallyError("Stock Item 'X' does not exist"), "tally_missing_item");
  const t = new TallyConnector({ mode: "bridge_local_http", config: { company: "Palki" }, mappings: {} });
  const res = t.interpret("health_check", { ok: true, body: `<COMPANY NAME="Other Co"><NAME>Other Co</NAME></COMPANY>` });
  assert.equal(res.code, "tally_company_closed");
  assert.equal(t.interpret("health_check", { ok: false, code: "connect_refused", retryable: true }).code, "tally_not_running");
});

test("Tally read-back reconciles ambiguous writes without blind resend", async () => {
  const scenario = async (matches: 0 | 1 | 2, legacyLookup=false) => {
    fresh();
    const { device } = await pair(ctxA);
    const companyGuid = "company-guid-1234";
    const connection = await svc.createErpConnection(ctxA, {
      provider: "tally",
      deviceId: device.id,
      config: { company: "Fixture", companyGuid },
    });
    const health = (await svc.poll(device, { waitSeconds: 0 })).syncJobs[0];
    await svc.reportSyncJob(device, health.id, { attempt: health.attempt, result: { ok: true, body: `<ENVELOPE><COMPANY NAME="Fixture"><GUID>${companyGuid}</GUID></COMPANY></ENVELOPE>` } });
    const voucher = { localId: `sale-${matches}`, number: `SI/${matches}`, date: "2026-10-20", party: { name: "Customer" }, lines: [{ itemName: "Fabric", quantity: 1, unit: "m", rate: 100, taxable: 100, gstPercent: 0 }], cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 100 };
    const write = await svc.postVoucher(ctxA, "sale", voucher);
    const claimedWrite = (await svc.poll(device, { waitSeconds: 0 })).syncJobs.find((job) => job.id === write.id)!;
    await svc.reportSyncJob(device, write.id, { attempt: claimedWrite.attempt, result: { ok: false, code: "timeout", retryable: true, detail: "uncertain" } });
    let original = (await store.select<SyncJobRow>("sync_jobs", { business_id: ctxA.businessId, id: write.id }))[0];
    assert.equal(original.status, "failed", "ambiguous writes never auto-retry even if an agent requests it");
    await assert.rejects(svc.syncJobAction(ctxA, write.id, "retry"), /Reconcile/);

    const reconciliation = await svc.syncJobAction(ctxA, write.id, "reconcile");
    if(legacyLookup) {
      const request=reconciliation.request as {body:string};
      await store.update("sync_jobs",{business_id:ctxA.businessId,id:reconciliation.id},{request:{...request,body:request.body.replace(/RemoteGUID/g,"RemoteID")}});
    }
    const claimedRead = (await svc.poll(device, { waitSeconds: 0 })).syncJobs.find((job) => job.id === reconciliation.id)!;
    const instruction = claimedRead.instruction as { body: string; expectedCompanyGuid: string };
    assert.match(instruction.body, new RegExp(`threadflo-sale-${matches}`));
    if(!legacyLookup) {
      assert.match(instruction.body, /\$RemoteGUID = &quot;threadflo-sale-/);
      assert.doesNotMatch(instruction.body, /\$RemoteID\s*=/);
    }
    assert.equal(instruction.expectedCompanyGuid, companyGuid, "read-back keeps the original company GUID fence");
    const voucherXml = Array.from({ length: matches }, (_, index) => `<VOUCHER REMOTEID="voucher-${index}"><REMOTEGUID TYPE="String">threadflo-sale-${matches}</REMOTEGUID><GUID>voucher-${index}</GUID><MASTERID>${index + 1}</MASTERID><ALTERID>1</ALTERID><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>SI/${matches}</VOUCHERNUMBER></VOUCHER>`).join("");
    const response = `<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${voucherXml}</COLLECTION></DATA></BODY></ENVELOPE>`;
    await svc.reportSyncJob(device, reconciliation.id, { attempt: claimedRead.attempt, result: { ok: true, body: response } });
    original = (await store.select<SyncJobRow>("sync_jobs", { business_id: ctxA.businessId, id: write.id }))[0];
    return { original, write };
  };

  const linked = await scenario(1);
  assert.equal(linked.original.status, "completed");
  assert.equal(linked.original.result?.reconciliation, "linked");
  const linkedWrites = await store.count("sync_jobs", { business_id: ctxA.businessId, operation: "create_sale" });
  assertRecovery("reconciliation", linked.original.result?.reconciliation === "linked" ? "reconciled" : null, linkedWrites - 1);

  const missing = await scenario(0);
  assert.equal(missing.original.error_code, "reconciliation_not_found");
  const proof=missing.original.result;
  await store.update("sync_jobs",{business_id:ctxA.businessId,id:missing.write.id},{result:{reconciliation:"not_found",matchCount:0}});
  await assert.rejects(svc.syncJobAction(ctxA,missing.write.id,"retry"),/fresh reconciliation/);
  await store.update("sync_jobs",{business_id:ctxA.businessId,id:missing.write.id},{result:{...proof,checkedAt:"2020-01-01T00:00:00Z"}});
  await assert.rejects(svc.syncJobAction(ctxA,missing.write.id,"retry"),/fresh reconciliation/);
  await store.update("sync_jobs",{business_id:ctxA.businessId,id:missing.write.id},{result:proof});
  const retried = await svc.syncJobAction(ctxA, missing.write.id, "retry");
  assert.equal(retried.status, "queued", "a retry is possible only after an explicit zero-match read-back");

  const conflict = await scenario(2);
  assert.equal(conflict.original.error_code, "reconciliation_conflict");
  await assert.rejects(svc.syncJobAction(ctxA, conflict.write.id, "retry"), /reviewed/);
  const legacy=await scenario(0,true);
  assert.equal(legacy.original.error_code,"reconciliation_lookup_unverified");
  await assert.rejects(svc.syncJobAction(ctxA,legacy.write.id,"retry"),/fresh reconciliation/);
  const refreshed=await svc.syncJobAction(ctxA,legacy.write.id,"reconcile");
  assert.match((refreshed.request as {body:string}).body,/\$RemoteGUID =/);
});

test("posted purchase export uses canonical rows, fresh identity proof and one durable job", async () => {
  fresh();
  const {device}=await pair(ctxA);
  const c=await svc.createErpConnection(ctxA,{provider:"tally",deviceId:device.id,config:{company:"Fixture",companyGuid:"company-guid"}});
  const initial=(await svc.poll(device,{waitSeconds:0})).syncJobs[0];
  await svc.reportSyncJob(device,initial.id,{attempt:initial.attempt,result:{ok:true,body:'<ENVELOPE><COMPANY NAME="Fixture"><GUID>company-guid</GUID></COMPANY></ENVELOPE>'}});
  const scope=connectionScope(c),id="10000000-0000-4000-8000-000000000099";
  const doc={id:"draft",recordId:id,form:"pe",confirmed:true,h:{company_entity_id:ctxA.businessId,party:"supplier",date:"2026-10-01",bill_no:"TEST-P-1",godown:"location",purchase_stage:"posted"},lines:[{id:"line",pid:"product",name:"Item",code:"code",qty:2,unit:"pcs",rate:100,gst:5}],conf:{},history:[]} as VoucherDocument;
  const purchase={id,business_group_id:ctxA.businessId,company_entity_id:ctxA.businessId,supplier_id:"supplier",invoice_number:"TEST-P-1",invoice_date:"2026-10-01",subtotal:200,tax_total:10,total:210,status:"confirmed",raw_ocr_payload:{voucher_document:doc}};
  const lines=[{purchase_entry_id:id,product_id:"product",quantity:2,unit:"pcs",rate:100,gst_rate:5,line_total:210}];
  const approved=[{kind:"supplier",canonical_id:"supplier",decision:"linked",evidence:{name:"Tally Supplier"}},{kind:"product",canonical_id:"product",decision:"linked",evidence:{name:"Tally Item",unit:"pcs"}}];
  for(const identity of approved)await store.insert("bridge_current_source_records",{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,...identity});
  const binding={business_id:ctxA.businessId,connection_id:c.id,company_entity_id:ctxA.businessId,connection_scope:scope,enabled:true,approved_by:ctxA.userId};
  const tables:Record<string,Record<string,unknown>[]>={business_groups:[{id:ctxA.businessId,auth_business_id:ctxA.businessId}],purchase_entries:[purchase],purchase_line_items:lines,bridge_automation:[binding],bridge_reconciliation_baselines:[{id:"baseline",business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope}]};
  const reads:string[]=[];
  const db={from(table:string){reads.push(table);const filters:[string,unknown][]=[];const result=()=>({data:tables[table].filter(row=>filters.every(([k,v])=>row[k]===v)),error:null});const query={select(){return query;},eq(k:string,v:unknown){filters.push([k,v]);return query;},single:async()=>{const r=result();return {data:r.data.length===1?r.data[0]:null,error:r.data.length===1?null:{message:"not found"}};},maybeSingle:async()=>{const r=result();return {data:r.data[0]||null,error:r.data.length>1?{message:"ambiguous"}:null};},then(resolve:any,reject:any){return Promise.resolve(result()).then(resolve,reject);}};return query;}} as never;
  const input={purchaseId:id,connectionId:c.id};
  await assert.rejects(purchaseExport({...ctxA,canManage:false},input,db),/owner or admin/);
  await assert.rejects(purchaseExport(ctxB,input,db),/verify the purchase business/);
  binding.company_entity_id="foreign";await assert.rejects(purchaseExport(ctxA,input,db),/purchase's store/);binding.company_entity_id=ctxA.businessId;
  await assert.rejects(purchaseExport(ctxA,input,db),/input GST ledgers/);
  await svc.saveMappings(ctxA,c.id,[{kind:"purchase_ledger",localKey:"default",remoteValue:"Purchase"},{kind:"gst_ledger",localKey:"input_cgst",remoteValue:"Input CGST"},{kind:"gst_ledger",localKey:"input_sgst",remoteValue:"Input SGST"}]);
  const check=await purchaseExport(ctxA,input,db);assert.equal(check.state,"check");
  const checkId=(check as {checkJobId:string}).checkJobId;
  assert.equal((await purchaseExport(ctxA,{...input,checkJobId:checkId,confirm:true},db)).state,"check");
  const poll=await svc.poll(device,{waitSeconds:0});
  const read=poll.syncJobs.find(j=>j.id===checkId)!;
  await svc.reportSyncJob(device,read.id,{attempt:read.attempt,result:{ok:true,body:'<ENVELOPE><BODY><DATA><COLLECTION></COLLECTION></DATA></BODY></ENVELOPE>'}});
  const saved=(await store.select<SyncJobRow>("sync_jobs",{business_id:ctxA.businessId,id:checkId}))[0];
  const confirm={...input,checkJobId:checkId,confirm:true};
  purchase.total=209;await assert.rejects(purchaseExport(ctxA,confirm,db),/Purchase totals/);purchase.total=210;
  const original=saved.request as {body:string};
  await store.update("sync_jobs",{business_id:ctxA.businessId,id:checkId},{request:{...original,body:original.body.replace(/RemoteGUID/g,"RemoteID")}});
  await assert.rejects(purchaseExport(ctxA,confirm,db),/fresh purchase check/);
  await store.update("sync_jobs",{business_id:ctxA.businessId,id:checkId},{request:saved.request,completed_at:"2020-01-01T00:00:00Z"});
  await assert.rejects(purchaseExport(ctxA,confirm,db),/expired/);
  await store.update("sync_jobs",{business_id:ctxA.businessId,id:checkId},{completed_at:saved.completed_at,result:{data:{matchCount:1,matches:[{remoteId:`threadflo-${id}`}]}}});
  assert.equal((await purchaseExport(ctxA,confirm,db)).state,"already_present");
  await store.update("sync_jobs",{business_id:ctxA.businessId,id:checkId},{result:saved.result});
  assert.equal((await purchaseExport(ctxA,{...input,checkJobId:checkId},db)).state,"ready");
  const [first,replay]=await Promise.all([purchaseExport(ctxA,confirm,db),purchaseExport(ctxA,confirm,db)]);
  assert.equal(first.state,"export");assert.equal((first as {jobId:string}).jobId,(replay as {jobId:string}).jobId);
  const writes=await store.select<SyncJobRow>("sync_jobs",{business_id:ctxA.businessId,operation:"create_purchase"});assert.equal(writes.length,1);
  assert.match((writes[0].request as {body:string}).body,/<STOCKITEMNAME>Tally Item<\/STOCKITEMNAME>/);
  assert.match((writes[0].request as {body:string}).body,/<REFERENCE>TEST-P-1<\/REFERENCE>/);
  assert.match((writes[0].request as {body:string}).body,/<REFERENCEDATE>20261001<\/REFERENCEDATE>/);
  assert.equal(purchase.total,210);assert.equal(lines[0].quantity,2);assert.equal(doc.confirmed,true);
  assert.ok(reads.every(t=>Object.keys(tables).includes(t)),"export reads canonical data without invoking stock or payment writes");
  assert.throws(()=>postedPurchaseVoucher(purchase,lines,approved.filter(r=>r.kind!=="supplier")),/approved supplier/);
  assert.throws(()=>postedPurchaseVoucher(purchase,[{...lines[0],quantity:3}],approved),/lines changed/);
  // Automatic drain adopts an existing manual export rather than resending it.
  const oldRow=(await store.insert<{id:string}>("bridge_purchase_outbox",{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,purchase_id:id,snapshot:doc,status:"pending",check_job_id:null}))[0];
  await pumpPurchases(ctxA,c,db);
  assert.equal((await store.select<any>("bridge_purchase_outbox",{business_id:ctxA.businessId,id:oldRow.id}))[0].sync_job_id,writes[0].id);
  assert.equal(await store.count("sync_jobs",{business_id:ctxA.businessId,operation:"create_purchase"}),1);

  const nextId="10000000-0000-4000-8000-000000000100";
  const nextDoc=structuredClone(doc);nextDoc.recordId=nextId;nextDoc.h.bill_no="TEST-P-2";
  const next={...purchase,id:nextId,invoice_number:"TEST-P-2",raw_ocr_payload:{voucher_document:nextDoc}};
  tables.purchase_entries.push(next);tables.purchase_line_items.push({...lines[0],purchase_entry_id:nextId});
  await assert.rejects(purchaseExport(ctxA,{purchaseId:nextId,connectionId:c.id},db,{automatic:true,snapshot:{changed:true}}),/saved posted purchase/);
  const row=(await store.insert<{id:string}>("bridge_purchase_outbox",{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,purchase_id:nextId,snapshot:nextDoc,status:"pending",check_job_id:null}))[0];
  binding.enabled=false;await pumpPurchases(ctxA,c,db);
  assert.equal(await store.count("sync_jobs",{business_id:ctxA.businessId,entity_id:nextId}),0,"opt-out prevents automatic checks and writes");
  binding.enabled=true;
  (nextDoc.lines[0] as any).photo="/api/capture/assets/late-photo";
  await Promise.all([pumpPurchases(ctxA,c,db),pumpPurchases(ctxA,c,db)]);
  const pending=(await store.select<any>("bridge_purchase_outbox",{business_id:ctxA.businessId,id:row.id}))[0];
  assert.equal(pending.status,"checking");
  assert.equal(await store.count("sync_jobs",{business_id:ctxA.businessId,entity_id:nextId,operation:"get_purchase"}),1,"overlapping polls share a read key");
  const checkJob=(await svc.poll(device,{waitSeconds:0})).syncJobs.find(j=>j.id===pending.check_job_id)!;
  await svc.reportSyncJob(device,checkJob.id,{attempt:checkJob.attempt,result:{ok:true,body:'<ENVELOPE><BODY><DATA><COLLECTION></COLLECTION></DATA></BODY></ENVELOPE>'}});
  await Promise.all([pumpPurchases(ctxA,c,db),pumpPurchases(ctxA,c,db)]);
  const automatic=(await store.select<SyncJobRow>("sync_jobs",{business_id:ctxA.businessId,entity_id:nextId,operation:"create_purchase"}));
  assert.equal(automatic.length,1);assert.equal(automatic[0].entity_type,"automatic_purchase");assert.equal(automatic[0].max_attempts,1);
  await store.update("sync_jobs",{business_id:ctxA.businessId,id:automatic[0].id},{status:"failed",error_code:"write_uncertain",attempt_count:1});
  await store.update("bridge_purchase_outbox",{business_id:ctxA.businessId,id:row.id},{status:"pending"});
  await pumpPurchases(ctxA,c,db);
  assert.equal(await store.count("sync_jobs",{business_id:ctxA.businessId,entity_id:nextId,operation:"create_purchase"}),1,"a lost result/outbox update never resends an uncertain write");
  assert.equal((await store.select<SyncJobRow>("sync_jobs",{business_id:ctxA.businessId,id:automatic[0].id}))[0].attempt_count,1);
  await store.insert("bridge_automation",binding);
  const beforeStatus=await store.count("sync_jobs",{business_id:ctxA.businessId});
  assert.equal((await purchaseExportStatus(ctxA,id,db)).jobId,writes[0].id);
  assert.equal(await store.count("sync_jobs",{business_id:ctxA.businessId}),beforeStatus,"reading the posted status never starts jobs");
  await assert.rejects(purchaseExportStatus({...ctxA,canManage:false},id,db),/owner or admin/);
  await assert.rejects(purchaseExportStatus(ctxB,id,db),/verify the purchase business/);

  // Retained-unit corrections are an independent, stock-free financial event.
  // They wait for the original invoice and use the same read/uncertain-write
  // fencing as settlements, without re-exporting that invoice or its stock.
  const correction={id:"10000000-0000-4000-8000-000000000201",business_id:ctxA.businessId,purchase_id:id,target:'line:line',total_delta:-21,tax_snapshot:{base:-20,cgst:-.5,sgst:-.5,igst:0,other:0,total:-21},accounting_date:'2026-10-02',reason:'Only units kept',source_document:doc};
  tables.purchase_amount_adjustments=[correction];
  const amountOut=(await store.insert<any>('bridge_financial_outbox',{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,kind:'purchase_adjustment',record_id:correction.id,status:'pending',check_job_id:null,snapshot:{record:structuredClone(correction),date:correction.accounting_date}}))[0];
  await assert.rejects(financialPlan(ctxA,c,amountOut,db),/Waiting for the original/);
  await store.update('sync_jobs',{business_id:ctxA.businessId,id:writes[0].id},{status:'completed',completed_at:new Date().toISOString()});
  correction.total_delta=-22;await assert.rejects(financialPlan(ctxA,c,amountOut,db),/changed after capture/);correction.total_delta=-21;
  await Promise.all([pumpFinancial(ctxA,c,db),pumpFinancial(ctxA,c,db)]);
  const [amountCheck]=await store.select<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,entity_id:amountOut.id,operation:'get_voucher'});assert.ok(amountCheck);
  assert.equal(await store.count('sync_jobs',{business_id:ctxA.businessId,entity_id:amountOut.id}),1,'Concurrent drains share the financial identity check');
  await store.update('sync_jobs',{business_id:ctxA.businessId,id:amountCheck.id},{status:'completed',completed_at:new Date().toISOString(),result:{data:{matches:[],matchCount:0}}});
  await Promise.all([pumpFinancial(ctxA,c,db),pumpFinancial(ctxA,c,db)]);
  const amountWrites=await store.select<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,entity_id:amountOut.id,operation:'create_return'});assert.equal(amountWrites.length,1);assert.equal(amountWrites[0].max_attempts,1);
  const amountXml=(amountWrites[0].request as {body:string}).body;assert.match(amountXml,/Accounting Voucher View/);assert.match(amountXml,/<VOUCHERTYPENAME>Debit Note<\/VOUCHERTYPENAME>/);assert.doesNotMatch(amountXml,/ALLINVENTORYENTRIES|ACTUALQTY|BILLEDQTY/);
  await store.update('sync_jobs',{business_id:ctxA.businessId,id:amountWrites[0].id},{status:'failed',error_code:'write_uncertain',attempt_count:1});await store.update('bridge_financial_outbox',{business_id:ctxA.businessId,id:amountOut.id},{status:'pending'});await pumpFinancial(ctxA,c,db);
  assert.equal(await store.count('sync_jobs',{business_id:ctxA.businessId,entity_id:amountOut.id,operation:'create_return'}),1,'An uncertain amount write is never blindly re-sent');
  assert.equal(purchase.total,210);assert.equal(lines[0].quantity,2);
});

test("internal preview requires explicit enablement and a named internal user", () => {
  const oldEnabled = process.env.THREADFLO_BRIDGE_PREVIEW_ENABLED, oldUsers = process.env.THREADFLO_BRIDGE_PREVIEW_USER_IDS;
  try {
    delete process.env.THREADFLO_BRIDGE_PREVIEW_ENABLED;
    process.env.THREADFLO_BRIDGE_PREVIEW_USER_IDS = "internal-user";
    assert.equal(canUseBridgePreview("internal-user"), false);
    process.env.THREADFLO_BRIDGE_PREVIEW_ENABLED = "true";
    assert.equal(canUseBridgePreview("internal-user"), true);
    assert.equal(canUseBridgePreview("customer"), false);
    assert.equal(canUseBridgePreview(""), false);
  } finally {
    if (oldEnabled === undefined) delete process.env.THREADFLO_BRIDGE_PREVIEW_ENABLED; else process.env.THREADFLO_BRIDGE_PREVIEW_ENABLED = oldEnabled;
    if (oldUsers === undefined) delete process.env.THREADFLO_BRIDGE_PREVIEW_USER_IDS; else process.env.THREADFLO_BRIDGE_PREVIEW_USER_IDS = oldUsers;
  }
});

test("desktop-selected Tally GUID cannot silently change behind an identical company name", () => {
  const connector = new TallyConnector({ mode: "bridge_local_http", config: { company: "Fixture", expectedCompanyGuid: "original-guid" }, mappings: {} });
  const body = (guid: string) => `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Fixture"><NAME>Fixture</NAME><GUID>${guid}</GUID></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>`;
  assert.equal(connector.interpret("health_check", { ok:true, body:body("different-guid") }).code, "tally_company_mismatch");
  assert.equal(connector.interpret("health_check", { ok:true, body:body("original-guid") }).ok, true);
});

test("labels: sanitising clamps elements inside the label", () => {
  const layout = sanitizeLayout({ widthMm: 50, heightMm: 30, elements: [
    { id: "a", type: "barcode", x: 45, y: 25, w: 80, h: 30, field: "barcode" },
    { id: "a", type: "text", x: -5, y: 2, fontSize: 99, field: "nope", text: "hi\u0007" },
    { type: "script", x: 1 },
  ] });
  assert.equal(layout.elements.length, 2);
  const [bar, text] = layout.elements as unknown as [{ w: number; h: number; x: number }, { id: string; fontSize: number; field: string; text: string; x: number }];
  assert.ok(bar.x + bar.w <= 50 && bar.h <= 30);
  assert.notEqual(text.id, "a", "duplicate ids are replaced");
  assert.equal(text.fontSize, 20);
  assert.equal(text.field, "text");
  assert.equal(text.text, "hi");
  assert.equal(text.x, 0);
  for (const t of STARTER_TEMPLATES) assert.deepEqual(sanitizeLayout(t.layout), t.layout, `${t.name} survives sanitising unchanged`);
  assert.deepEqual(templateFields(STARTER_TEMPLATES[0].layout.elements).sort(), ["barcode", "item_name", "mrp", "size", "sku"]);
  assert.equal(ean13Modules("8901234567890")?.length, 95);
  assert.equal(ean13Modules("8901234567891"), null, "bad check digit");
});

test("security helpers", () => {
  assert.equal(normalizePairingCode("tf 829 4a1"), null, "contains a non-alphabet 1");
  assert.equal(normalizePairingCode("TF-829-4A2"), "TF-829-4A2");
  assert.equal(normalizePairingCode("8294A2"), "TF-829-4A2");
  for (const ok of ["127.0.0.1", "localhost", "192.168.1.50", "10.2.3.4", "172.20.1.1", "WAREHOUSE-PC"]) assert.ok(isPrivateHost(ok), ok);
  for (const bad of ["8.8.8.8", "evil.example.com", "172.32.0.1", "192.169.0.1", "999.1.1.1"]) assert.ok(!isPrivateHost(bad), bad);
});

test("settings: merge validates values and folders", () => {
  const s = mergeSettings({}, { syncIntervalMinutes: 0, retryFailedJobs: 99, folders: { erpImport: "..\\..\\Windows", erpExport: "D:\\Exports" }, launchOnStartup: "yes" });
  assert.equal(s.syncIntervalMinutes, 1);
  assert.equal(s.retryFailedJobs, 10);
  assert.equal(s.folders.erpImport, "C:\\Threadflo\\Import");
  assert.equal(s.folders.erpExport, "D:\\Exports");
  assert.equal(s.launchOnStartup, true);
});

test("overview headline reflects attention", async () => {
  fresh();
  await svc.ensureOrganisation(ctxA);
  assert.equal((await svc.getOverview(ctxA)).headline, "Pair a computer to get started.");
  const { device } = await pair(ctxA);
  await withPrinter(ctxA, device);
  assert.equal((await svc.getOverview(ctxA)).headline, "Your local connections are running.");
  await svc.saveSettings(ctxA, { holdLabelsAbove: 5 });
  await svc.createPrintJob(ctxA, { labels: label(10) });
  const o = await svc.getOverview(ctxA);
  assert.equal(o.incoming.length, 1);
  assert.equal(o.headline, "1 thing needs your attention.");
});

test("revoking a device archives its printers and stops its work", async () => {
  fresh();
  const { device } = await pair(ctxA);
  await withPrinter(ctxA, device);
  const conn = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: {} });
  await svc.revokeDevice(ctxA, device.id);
  assert.equal((await svc.listPrinters(ctxA)).printers.length, 0);
  const c = (await store.select<ErpConnectionRow>("erp_connections", { business_id: "biz-a", id: conn.id }))[0];
  assert.equal(c.device_id, null);
  const queued = await store.count("sync_jobs", { business_id: "biz-a", status: "queued" });
  assert.equal(queued, 0);
  const events = await store.select<{ kind: string; audit: boolean }>("bridge_events", { business_id: "biz-a", kind: "device_revoked" });
  assert.equal(events[0].audit, true);
});

test("source identity collections reject missing GUIDs and duplicate identities", () => {
  const record = { sourceId: "guid-a", sourceVersion: "12", name: "Supplier" };
  assert.deepEqual(validateSourceRecords([record]), [record]);
  assert.throws(() => validateSourceRecords([{ ...record, sourceId: "" }]), /stable/);
  assert.throws(() => validateSourceRecords([record, record]), /Duplicate/);
  assert.throws(() => validateSourceRecords([{ ...record, sourceVersion: "not-a-version" }]), /stable/);
});

test("Tally collection requires complete structural XML, never a status page", () => {
  const wrap = (body: string) => `<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${body}</COLLECTION></DATA></BODY></ENVELOPE>`;
  const records = tallyCollectionObjects(wrap("<LEDGER NAME='A &amp; B'><GUID>00123</GUID><ALTERID>001</ALTERID></LEDGER>"),"LEDGER");
  assert.equal(records[0].name,"A & B"); assert.equal(records[0].fields.GUID,"00123");
  assert.deepEqual(tallyCollectionObjects(wrap(""),"LEDGER"),[]);
  assert.throws(()=>tallyCollectionObjects(wrap("<LEDGER NAME='A'>"),"LEDGER"),/malformed/);
  assert.throws(()=>tallyCollectionObjects("<ENVELOPE><RESPONSE>Server is running</RESPONSE></ENVELOPE>","LEDGER"),/complete Tally collection/);
  assert.throws(()=>tallyCollectionObjects(wrap("<STOCKITEM NAME='A'/>"),"LEDGER"),/Unexpected objects/);
  assert.throws(()=>tallyCollectionObjects("<!DOCTYPE x>"+wrap(""),"LEDGER"),/Unsafe/);
});

test("Tally typed scalar fields retain master identities and voucher read-back values", () => {
  const wrap = (body: string) => `<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${body}</COLLECTION></DATA></BODY></ENVELOPE>`;
  const c = new TallyConnector({ mode: "bridge_local_http", config: { company: "Fixture", companyGuid: "fixture-guid" }, mappings: {} });
  for (const operation of ["get_customers", "get_suppliers"] as const) {
    const result = c.interpret(operation, { ok: true, body: wrap('<LEDGER NAME="A &amp; B" RESERVEDNAME=""><GUID TYPE="String">00123</GUID><ALTERID TYPE="Number"> 208</ALTERID><PARENT TYPE="String">Sundry Debtors</PARENT><LANGUAGENAME.LIST><NAME.LIST TYPE="String"><NAME>A &amp; B</NAME></NAME.LIST></LANGUAGENAME.LIST></LEDGER>') });
    assert.equal(result.ok, true);
    const records = validateSourceRecords(result.data?.identities);
    assert.equal(records[0].sourceId, "00123"); assert.equal(records[0].sourceVersion, "208");
    assert.equal(records[0].name, "A & B");
  }
  const item = c.interpret("get_items", { ok: true, body: wrap('<STOCKITEM NAME="TEST Linen Kurta"><GUID TYPE="String">item-guid</GUID><BASEUNITS TYPE="String">pcs</BASEUNITS><ALTERID TYPE="Number"> 211</ALTERID><CLOSINGBALANCE TYPE="Quantity"> 2 pcs</CLOSINGBALANCE></STOCKITEM>') });
  const items = validateSourceRecords(item.data?.items);
  assert.equal(items[0].unit, "pcs"); assert.equal(items[0].closing, "2 pcs");
  const voucher = tallyCollectionObjects(wrap('<VOUCHER REMOTEID="remote-001"><GUID TYPE="String">voucher-guid</GUID><MASTERID TYPE="Number"> 007</MASTERID><ALTERID TYPE="Number"> 212</ALTERID><VOUCHERNUMBER TYPE="String">TEST-1</VOUCHERNUMBER><AMOUNT TYPE="Amount">-1050.00</AMOUNT></VOUCHER>'), "VOUCHER")[0];
  assert.equal(voucher.name, "TEST-1"); assert.equal(voucher.fields.MASTERID, "007"); assert.equal(voucher.fields.AMOUNT, "-1050.00");
  const nested = tallyCollectionObjects(wrap('<LEDGER NAME="Invalid"><GUID TYPE="String"><VALUE>not-a-scalar</VALUE></GUID><ALTERID TYPE="Number">1</ALTERID></LEDGER>'), "LEDGER")[0];
  assert.equal(nested.fields.GUID, undefined);
  assert.throws(() => tallyCollectionObjects(wrap('').replace('<STATUS>1</STATUS>', '<STATUS TYPE="Number">0</STATUS>'), "LEDGER"), /complete Tally collection/);
});

test("company discovery never silently selects the first company", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const c = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: {} });
  const { syncJobs: [job] } = await svc.poll(device, { waitSeconds: 0 });
  await svc.reportSyncJob(device, job.id, { attempt: job.attempt, result: { ok: true, body: '<ENVELOPE><COMPANY NAME="First"><GUID>company-a</GUID></COMPANY><COMPANY NAME="Second"><GUID>company-b</GUID></COMPANY></ENVELOPE>' } });
  const [row] = await store.select<ErpConnectionRow>("erp_connections", { business_id: ctxA.businessId, id: c.id });
  assert.equal(row.status, "pending_setup");
  assert.ok(!row.config.company);
  await assert.rejects(svc.postVoucher(ctxA, "sale", {} as never), /Select a Tally company/);
  await assert.rejects(svc.readTallyMasterSnapshot(ctxA, c.id), /stable GUID/);
});

test("in-flight response cannot cross a changed company scope", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const c = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Original" } });
  const { syncJobs: [job] } = await svc.poll(device, { waitSeconds: 0 });
  await store.update("erp_connections", { business_id: ctxA.businessId, id: c.id }, { config: { ...c.config, company: "Other" } });
  const result = await svc.reportSyncJob(device, job.id, { attempt: job.attempt, result: { ok: true, body: '<ENVELOPE><COMPANY NAME="Other"><GUID>wrong-guid</GUID></COMPANY></ENVELOPE>' } });
  assert.equal(result.accepted, false);
  const [saved] = await store.select<ErpConnectionRow>("erp_connections", { business_id: ctxA.businessId, id: c.id });
  assert.ok(!saved.config.companyGuid);
  assert.notEqual(connectionScope(c), connectionScope(saved));
  assert.equal(await store.count("bridge_source_records", { business_id: ctxA.businessId }), 0);
});

test("saved ERP jobs are not dispatched after changing company", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const c = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Original" } });
  await store.update("erp_connections", { business_id: ctxA.businessId, id: c.id }, { config: { ...c.config, company: "Other" } });
  const work = await svc.poll(device, { waitSeconds: 0 });
  assert.equal(work.syncJobs.length, 0);
  const [job] = await store.select<SyncJobRow>("sync_jobs", { business_id: ctxA.businessId, connection_id: c.id });
  assert.equal(job.error_code, "connection_scope_changed");
});

test("voucher read-back uses validated nested XML with typed attributes and empty collections",()=>{
 const c=new TallyConnector({mode:"bridge_local_http",config:{company:"Fixture"},mappings:{}});
 const wrap=(xml:string)=>`<ENVELOPE><BODY><DATA><COLLECTION>${xml}</COLLECTION></DATA></BODY></ENVELOPE>`;
 const empty=c.interpret("get_voucher",{ok:true,body:wrap("")});assert.equal(empty.ok,true);assert.equal(empty.data?.matchCount,0);
 const body=wrap(`<VOUCHER REMOTEID="threadflo-fixture"><GUID TYPE="String">guid</GUID><VOUCHERNUMBER TYPE="String">RC-1</VOUCHERNUMBER><ALLINVENTORYENTRIES.LIST TYPE="Object"><STOCKITEMNAME TYPE="String">Item</STOCKITEMNAME><BILLEDQTY TYPE="Quantity">1 pcs</BILLEDQTY><RATE TYPE="Rate">100/pcs</RATE><AMOUNT TYPE="Amount">100.00</AMOUNT></ALLINVENTORYENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME TYPE="String">Customer</LEDGERNAME><AMOUNT TYPE="Amount">105.00</AMOUNT><BILLALLOCATIONS.LIST><NAME TYPE="String">SAL-1</NAME><BILLTYPE TYPE="String">Agst Ref</BILLTYPE><AMOUNT TYPE="Amount">105.00</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-105.00</AMOUNT><BILLALLOCATIONS.LIST/></ALLLEDGERENTRIES.LIST><LEDGERENTRIES.LIST><LEDGERNAME>Customer</LEDGERNAME><AMOUNT>105.00</AMOUNT></LEDGERENTRIES.LIST></VOUCHER>`);
 const result=c.interpret("get_voucher",{ok:true,body});assert.equal(result.ok,true);const match=(result.data?.matches as any[])[0];assert.equal(result.data?.matchCount,1);assert.equal(match.inventory[0].quantity,"1 pcs");assert.equal(match.ledgers.length,2);assert.deepEqual(match.ledgers[0].bills,[{name:"SAL-1",type:"Agst Ref",amount:"105.00"}]);assert.deepEqual(match.ledgers[1].bills,[]);
});

test("settlement XML balances receipts/payments and allocates the exact bill without stock",()=>{
 const base={localId:'finance-fixture',number:'RC-1',date:'2026-10-01',partyLedger:'Fixture & Customer',paymentLedger:'Cash',billReference:'SAL-1',amount:105.1};
 for(const kind of ['Receipt','Payment'] as const){const xml=buildSettlementXml({...base,kind},'Fixture');assert.match(xml,/<BILLTYPE>Agst Ref<\/BILLTYPE>/);assert.match(xml,/<NAME>SAL-1<\/NAME>/);assert.ok(!xml.includes('ALLINVENTORYENTRIES'));assert.ok(xml.includes('Fixture &amp; Customer'));const values=[...xml.matchAll(/<ALLLEDGERENTRIES.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map(m=>Number(m[1]));assert.equal(values.length,2);assert.equal(values[0]+values[1],0);assert.equal(values[0],kind==='Receipt'?105.1:-105.1);}
 assert.throws(()=>buildSettlementXml({...base,kind:'Receipt',amount:0},'Fixture'),/positive amount/);
 assert.throws(()=>buildSettlementXml({...base,kind:'Receipt',paymentLedger:base.partyLedger},'Fixture'),/exact party/);
});
test("return allocation preserves issued prices, GST and original bill identity",()=>{
 const original={localId:'sale',number:'SAL-1',date:'2026-10-01',party:{name:'Customer'},lines:[{itemName:'Item',quantity:2,unit:'pcs',rate:100,taxable:200,gstPercent:5}],cgst:5,sgst:5,igst:0,roundOff:0,total:210};
 const credit=returnVoucher(original,original.lines[0],1,105,'return-1','2026-10-01',true);assert.equal(credit.lines[0].taxable,100);assert.equal(credit.cgst,2.5);assert.equal(credit.sgst,2.5);assert.equal(credit.againstNumber,'SAL-1');assert.equal(credit.kind,'sales_return');
 const xml=new TallyConnector({mode:'bridge_local_http',config:{company:'Fixture',companyGuid:'guid'},mappings:{}}).createReturn(credit).instruction;
 assert.ok('body' in xml);assert.match(xml.body as string,/<BILLTYPE>Agst Ref<\/BILLTYPE>/);assert.match(xml.body as string,/<NAME>SAL-1<\/NAME>/);
 assert.throws(()=>returnVoucher(original,original.lines[0],3,315,'return-2','2026-10-01',true),/quantity/);assert.throws(()=>returnVoucher(original,original.lines[0],1,106,'return-2','2026-10-01',false),/credit/);
});
test('Purchase price adjustments use signed ledger-only notes, never a stock return',()=>{
 const original={localId:'purchase',number:'PUR-1',date:'2026-10-01',party:{name:'Supplier & Co'},lines:[],cgst:5,sgst:5,igst:0,roundOff:0,total:210};
 const options={company:'Fixture',partyLedger:'Supplier & Co',itemLedger:'Purchases',taxLedgers:{cgst:'Input CGST',sgst:'Input SGST',igst:'Input IGST'},roundOffLedger:'Round Off'};
 for(const sign of [-1,1]){
  const note=purchaseAmountVoucher(original,{id:'amount-fixture',accounting_date:'2026-10-01',reason:'Kept units only',total_delta:21*sign,tax_snapshot:{base:20*sign,cgst:0.5*sign,sgst:0.5*sign,igst:0,other:0,total:21*sign}}),xml=buildAdjustmentXml(note,options);
  assert.match(xml,/OBJVIEW="Accounting Voucher View"/);assert.match(xml,/<ISINVOICE>No<\/ISINVOICE>/);assert.doesNotMatch(xml,/ALLINVENTORYENTRIES|STOCKITEMNAME|ACTUALQTY|BILLEDQTY|<RATE>/);assert.match(xml,/<NAME>PUR-1<\/NAME>/);assert.match(xml,/Supplier &amp; Co/);assert.match(xml,sign<0?/<VOUCHERTYPENAME>Debit Note/:/<VOUCHERTYPENAME>Credit Note/);
  const values=[...xml.matchAll(/<ALLLEDGERENTRIES.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map(m=>Number(m[1]));assert.equal(values.reduce((a,b)=>a+b,0),0);assert.equal(values[0],21*sign);
  assert.throws(()=>buildAdjustmentXml({...note,base:19*sign},options),/Review/);assert.throws(()=>buildAdjustmentXml(note,{...options,itemLedger:options.partyLedger}),/Review/);
  assert.throws(()=>new SuccessConnector({mode:'bridge_local_http',config:{},mappings:{}}).createAdjustment(note),ErpCapabilityError);
 }
});
test("automatic customer receipt uses canonical data, one read and one write across overlapping polls",async()=>{
 fresh();const{device}=await pair(ctxA);const c=await svc.createErpConnection(ctxA,{provider:'tally',deviceId:device.id,config:{company:'Fixture',companyGuid:'finance-guid'}}),scope=connectionScope(c);
 const binding={business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,company_entity_id:'store',enabled:true,approved_by:ctxA.userId};await store.insert('bridge_automation',binding);
 for(const r of [{kind:'customer',canonical_id:'customer',evidence:{name:'Customer'}},{kind:'product',canonical_id:'product',evidence:{name:'Item',unit:'pcs'}}])await store.insert('bridge_current_source_records',{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,decision:'linked',...r});
 await svc.saveMappings(ctxA,c.id,[{kind:'payment_ledger',localKey:'Cash',remoteValue:'Cash'}]);
 const visit={id:'visit',business_id:ctxA.businessId,company_entity_id:'store',sale_id:'sale',customer_id:'customer',status:'confirmed',total:210,document:{document:{id:'visit',form:'si',h:{date:'2026-10-01',tax_inclusive:true},conf:{},lines:[{id:'line',pid:'product',name:'Item',qty:1,unit:'pcs',rate:210,gst:5}]}}};
 const receipt={id:'receipt-1',visit_id:'visit',event_id:'event',amount:50,mode:'Cash',status:'staff_recorded'};
 const tables:Record<string,Record<string,any>[]>={business_groups:[{id:'group',auth_business_id:ctxA.businessId}],sales_visits:[visit],sales_receipts:[receipt],sale_entries:[{id:'sale',business_group_id:'group',invoice_number:'SAL-1'}]};
 const db={from(table:string){const filters:[string,unknown][]=[];const result=()=>({data:(tables[table]||[]).filter(r=>filters.every(([k,v])=>r[k]===v)),error:null});const q={select(){return q},eq(k:string,v:unknown){filters.push([k,v]);return q},single:async()=>{const r=result();return{data:r.data.length===1?r.data[0]:null,error:r.data.length===1?null:{message:'not found'}}},then(a:any,b:any){return Promise.resolve(result()).then(a,b)}};return q;}} as never;
 const original=(await store.insert<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,connection_id:c.id,device_id:device.id,connection_scope:scope,idempotency_key:`auto-sale:${c.id}:visit`,operation:'create_sale',status:'completed'}))[0];
 const row=(await store.insert<any>('bridge_financial_outbox',{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,kind:'receipt',record_id:receipt.id,snapshot:{record:{...receipt},date:'2026-10-01'},status:'pending',check_job_id:null}))[0];
 await Promise.all([pumpFinancial(ctxA,c,db),pumpFinancial(ctxA,c,db)]);
 const checks=await store.select<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,operation:'get_voucher'});assert.equal(checks.length,1);
 await store.update('sync_jobs',{business_id:ctxA.businessId,id:checks[0].id},{status:'completed',completed_at:new Date().toISOString(),result:{data:{matchCount:0,matches:[]}}});
 await Promise.all([pumpFinancial(ctxA,c,db),pumpFinancial(ctxA,c,db)]);
 const writes=await store.select<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,operation:'create_settlement'});assert.equal(writes.length,1);assert.equal(writes[0].max_attempts,1);assert.equal(writes[0].entity_type,'automatic_financial');assert.match((writes[0].request as {body:string}).body,/<AMOUNT>50.00<\/AMOUNT>/);
 await store.update('sync_jobs',{business_id:ctxA.businessId,id:writes[0].id},{status:'failed',error_code:'timeout',attempt_count:1});await store.update('bridge_financial_outbox',{business_id:ctxA.businessId,id:row.id},{status:'pending'});await pumpFinancial(ctxA,c,db);assert.equal(await store.count('sync_jobs',{business_id:ctxA.businessId,operation:'create_settlement'}),1);
 assert.equal(receipt.amount,50);assert.equal(visit.total,210);assert.equal(original.status,'completed');
});
test("uncertain receipt write reconciles by its stable identity without another money write",async()=>{
 fresh();const{device}=await pair(ctxA);const c=await svc.createErpConnection(ctxA,{provider:'tally',deviceId:device.id,config:{company:'Fixture',companyGuid:'finance-guid'}});
 const connector=await svc.connectorFor(c);assert(connector);const payment={localId:'reconcile-money',number:'RC-1',date:'2026-10-01',kind:'Receipt' as const,partyLedger:'Customer',paymentLedger:'Cash',billReference:'SAL-1',amount:50};
 const j=await svc.enqueuePlan(ctxA.businessId,c,connector.createSettlement(payment),{idempotencyKey:'money-fixture'});const p=(await svc.poll(device,{waitSeconds:0})).syncJobs.find(x=>x.id===j.id)!;assert(p);await svc.reportSyncJob(device,j.id,{attempt:p.attempt,result:{ok:false,code:'timeout',retryable:true}});
 await assert.rejects(svc.syncJobAction(ctxA,j.id,'retry'),/blind resend/);
 const read=await svc.syncJobAction(ctxA,j.id,'reconcile');assert.equal(read.operation,'get_voucher');const rp=(await svc.poll(device,{waitSeconds:0})).syncJobs.find(x=>x.id===read.id)!;
 const body='<ENVELOPE><BODY><DATA><COLLECTION><VOUCHER><REMOTEGUID>threadflo-reconcile-money</REMOTEGUID><GUID>local-guid</GUID><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><MASTERID>10</MASTERID><DATE>20261001</DATE><AMOUNT>50.00</AMOUNT></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>';
 await svc.reportSyncJob(device,read.id,{attempt:rp.attempt,result:{ok:true,body}});assert.equal((await store.select<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,id:j.id}))[0].status,'completed');assert.equal(await store.count('sync_jobs',{business_id:ctxA.businessId,operation:'create_settlement'}),1);
});

test("deferred refund payouts follow refund_payment → payable → original return credit notes",async()=>{
 const {createHash}=await import("node:crypto");
 // Mirrors Postgres md5(text)::uuid used by sales_refund_payment_command.
 const sqlUuid=(t:string)=>createHash('md5').update(t).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
 fresh();const{device}=await pair(ctxA);const c=await svc.createErpConnection(ctxA,{provider:'tally',deviceId:device.id,config:{company:'Fixture',companyGuid:'refund-guid'}}),scope=connectionScope(c);
 await store.insert('bridge_automation',{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,company_entity_id:'store',enabled:true,approved_by:ctxA.userId});
 for(const r of [{kind:'customer',canonical_id:'customer',evidence:{name:'Customer'}},{kind:'product',canonical_id:'product',evidence:{name:'Item',unit:'pcs'}}])await store.insert('bridge_current_source_records',{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,decision:'linked',...r});
 await svc.saveMappings(ctxA,c.id,[{kind:'payment_ledger',localKey:'Cash',remoteValue:'Cash'},{kind:'payment_ledger',localKey:'UPI',remoteValue:'Bank UPI'}]);
 const visit={id:'visit',business_id:ctxA.businessId,company_entity_id:'store',sale_id:'sale',customer_id:'customer',status:'confirmed',total:420,document:{document:{id:'visit',form:'si',h:{date:'2026-10-01',tax_inclusive:true},conf:{},lines:[{id:'line',pid:'product',name:'Item',qty:2,unit:'pcs',rate:210,gst:5}]}}};
 const legacyEvent='legacy-return-event',returnEvent='deferred-return-event',op='refund-operation';
 const payoutEvent=(n:number,method:string)=>({id:sqlUuid(`${op}:refund:${n}`),visit_id:'visit',business_id:ctxA.businessId,kind:'refund_payment',payload:{parentOperation:op,refundPayable:returnEvent,refundMethod:method,refundReference:'',accountingDate:'2026-10-05'}});
 const events:Record<string,any>[]=[{id:legacyEvent,visit_id:'visit',business_id:ctxA.businessId,kind:'return',payload:{outcome:'Refund',refundMethod:'Cash'}},{id:returnEvent,visit_id:'visit',business_id:ctxA.businessId,kind:'return',payload:{outcome:'Refund',refundPayableVersion:'1',refundMethod:'Cash'}},payoutEvent(1,'Cash'),payoutEvent(2,'UPI')];
 const receipts=[{id:'legacy-refund',visit_id:'visit',event_id:legacyEvent,amount:210,mode:'Refund',status:'staff_recorded'},{id:'payout-cash',visit_id:'visit',event_id:events[2].id,amount:120,mode:'Refund',status:'staff_recorded'},{id:'payout-upi',visit_id:'visit',event_id:events[3].id,amount:90,mode:'Refund',status:'staff_recorded'}];
 const payable={id:returnEvent,business_id:ctxA.businessId,business_group_id:'group',company_entity_id:'store',visit_id:'visit',amount:210,paid:210,planned_method:'Cash'};
 const tables:Record<string,Record<string,any>[]>={business_groups:[{id:'group',auth_business_id:ctxA.businessId}],sales_visits:[visit],sales_receipts:receipts,sale_entries:[{id:'sale',business_group_id:'group',invoice_number:'SAL-1'}],sales_visit_events:events,sales_refund_payables:[payable],
  sales_return_resolutions:[{return_id:'legacy-return',visit_id:'visit',event_id:legacyEvent,line_id:'line',quantity:1,amount:210,outcome:'Refund'},{return_id:'deferred-return',visit_id:'visit',event_id:returnEvent,line_id:'line',quantity:1,amount:210,outcome:'Refund'}]};
 const db={from(table:string){const filters:[string,unknown][]=[];const result=()=>({data:(tables[table]||[]).filter(r=>filters.every(([k,v])=>r[k]===v)),error:null});const q={select(){return q},eq(k:string,v:unknown){filters.push([k,v]);return q},single:async()=>{const r=result();return{data:r.data.length===1?r.data[0]:null,error:r.data.length===1?null:{message:'not found'}}},then(a:any,b:any){return Promise.resolve(result()).then(a,b)}};return q;}} as never;
 await store.insert('sync_jobs',{business_id:ctxA.businessId,connection_id:c.id,device_id:device.id,connection_scope:scope,idempotency_key:`auto-sale:${c.id}:visit`,operation:'create_sale',status:'completed'});
 // Credit-note export state for each original return, as pumpFinancial records it.
 const creditNote=async(returnId:string,status:string)=>{const [job]=await store.insert<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,connection_id:c.id,device_id:device.id,connection_scope:scope,idempotency_key:`sales_return:${returnId}:${c.id}`,operation:'create_return',status});const [out]=await store.insert<any>('bridge_financial_outbox',{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,kind:'sales_return',record_id:returnId,status:'queued',sync_job_id:job.id,snapshot:{date:'2026-10-02'}});return {job,out};};
 const legacyNote=await creditNote('legacy-return','completed');
 // Outbox rows exactly as bridge_capture_financial (074) captures each Refund receipt.
 const outbox=async(r:typeof receipts[number],ev:Record<string,any>)=>(await store.insert<any>('bridge_financial_outbox',{business_id:ctxA.businessId,connection_id:c.id,connection_scope:scope,kind:'refund',record_id:r.id,snapshot:{record:{...r},mode:ev.payload.refundMethod,date:ev.payload.accountingDate||'2026-10-02'},status:'pending',check_job_id:null}))[0];
 const legacyRow=await outbox(receipts[0],events[0]),cashRow=await outbox(receipts[1],events[2]),upiRow=await outbox(receipts[2],events[3]);

 // 1. Legacy same-event refund keeps resolving via its own return event.
 const legacy=await financialPlan(ctxA,c,legacyRow,db);assert.equal(legacy.type,'Payment');assert.equal((legacy.voucher as any).amount,210);
 // 4. Missing/pending/failed/blocked credit-note evidence keeps the payout waiting or in review.
 await assert.rejects(financialPlan(ctxA,c,cashRow,db),/credit note needs review/,'credit note never captured');
 const deferredNote=await creditNote('deferred-return','queued');
 await assert.rejects(financialPlan(ctxA,c,cashRow,db),/Waiting for the original/,'pending credit note waits');
 await store.update('sync_jobs',{business_id:ctxA.businessId,id:deferredNote.job.id},{status:'failed'});
 await assert.rejects(financialPlan(ctxA,c,cashRow,db),/Reconcile the refund’s credit note/);
 await store.update('sync_jobs',{business_id:ctxA.businessId,id:deferredNote.job.id},{status:'completed'});
 await store.update('bridge_financial_outbox',{business_id:ctxA.businessId,id:deferredNote.out.id},{status:'blocked'});
 await assert.rejects(financialPlan(ctxA,c,cashRow,db),/credit note needs review/);
 await store.update('bridge_financial_outbox',{business_id:ctxA.businessId,id:deferredNote.out.id},{status:'queued'});
 const saved=tables.sales_return_resolutions.splice(1,1);
 await assert.rejects(financialPlan(ctxA,c,cashRow,db),/Verify the refund’s posted credit notes first/,'no original return resolution');
 tables.sales_return_resolutions.push(...saved);
 // 2/3. Verified original credit note: each split payout is its own Payment with the correct ledger.
 const cash=await financialPlan(ctxA,c,cashRow,db),upi=await financialPlan(ctxA,c,upiRow,db);
 assert.equal(cash.type,'Payment');assert.equal((cash.voucher as any).amount,120);assert.equal((cash.voucher as any).paymentLedger,'Cash');assert.equal((cash.voucher as any).billReference,'SAL-1');
 assert.equal((upi.voucher as any).amount,90);assert.equal((upi.voucher as any).paymentLedger,'Bank UPI');assert.notEqual((cash.voucher as any).localId,(upi.voucher as any).localId);
 // Ambiguous: the payable's source is not a return (amount correction) or the payout lost its payable.
 events[1].kind='amount_correction';await assert.rejects(financialPlan(ctxA,c,cashRow,db),/source needs review/);events[1].kind='return';
 events[2].payload.refundPayable=null;await assert.rejects(financialPlan(ctxA,c,cashRow,db),/payout needs review/);events[2].payload.refundPayable=returnEvent;
 events[2].payload.refundMethod='UPI';await assert.rejects(financialPlan(ctxA,c,cashRow,db),/payout needs review/,'snapshot method must match payout');events[2].payload.refundMethod='Cash';
 // 5. Mismatched business, visit or company relationships are rejected rather than borrowed.
 for(const [k,v] of [['company_entity_id','other-store'],['visit_id','other-visit'],['business_id',ctxB.businessId],['business_group_id','other-group']] as const){const was=(payable as any)[k];(payable as any)[k]=v;await assert.rejects(financialPlan(ctxA,c,cashRow,db),/could not be verified/,k);(payable as any)[k]=was;}
 events[2].business_id=ctxB.businessId;await assert.rejects(financialPlan(ctxA,c,cashRow,db),/could not be verified/);events[2].business_id=ctxA.businessId;
 events[1].visit_id='other-visit';await assert.rejects(financialPlan(ctxA,c,cashRow,db),/could not be verified/);events[1].visit_id='visit';
 // 6. Overlapping/repeated pumps: one read and one write per actual payout, no resend after an uncertain write.
 await store.update('bridge_financial_outbox',{business_id:ctxA.businessId,id:legacyRow.id},{status:'queued'});
 await Promise.all([pumpFinancial(ctxA,c,db),pumpFinancial(ctxA,c,db)]);
 const checks=await store.select<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,operation:'get_voucher'});assert.equal(checks.length,2);assert.deepEqual(new Set(checks.map(j=>j.entity_id)),new Set([cashRow.id,upiRow.id]));
 for(const j of checks)await store.update('sync_jobs',{business_id:ctxA.businessId,id:j.id},{status:'completed',completed_at:new Date().toISOString(),result:{data:{matchCount:0,matches:[]}}});
 await Promise.all([pumpFinancial(ctxA,c,db),pumpFinancial(ctxA,c,db)]);await pumpFinancial(ctxA,c,db);
 const writes=await store.select<SyncJobRow>('sync_jobs',{business_id:ctxA.businessId,operation:'create_settlement'});assert.equal(writes.length,2);
 assert.deepEqual(new Set(writes.map(w=>w.idempotency_key)),new Set([`financial:refund:payout-cash:${c.id}`,`financial:refund:payout-upi:${c.id}`]));
 for(const w of writes){assert.equal(w.max_attempts,1);await store.update('sync_jobs',{business_id:ctxA.businessId,id:w.id},{status:'failed',error_code:'write_uncertain',attempt_count:1});}
 await store.update('bridge_financial_outbox',{business_id:ctxA.businessId,id:cashRow.id},{status:'pending'});await pumpFinancial(ctxA,c,db);
 assert.equal(await store.count('sync_jobs',{business_id:ctxA.businessId,operation:'create_settlement'}),2,'uncertain payout is never re-sent');
 assert.equal(receipts[1].amount,120);assert.equal(payable.paid,210);assert.equal(legacyNote.job.status,'completed');
});

test("Bridge status tells an owner what is wrong and what to do, in plain words", () => {
  const now = Date.parse("2026-12-24T10:00:00Z");
  const quiet = { jobs: { pending: 0, running: 0, failed: 0 }, failures: [], incoming: [], erpConnections: [] };
  const pc = { id: "d1", name: "Billing PC", online: true, lastSeenAt: "2026-12-24T09:59:50Z" };
  const printer = { id: "p1", name: "Label printer", deviceId: "d1", online: true, statusDetail: null };
  // Nothing paired: the empty state speaks, not the status.
  assert.deepEqual(bridgeAttention({ overview: quiet, devices: [], printers: [] }, now), []);
  // Healthy.
  const healthy = bridgeAttention({ overview: quiet, devices: [pc], printers: [printer] }, now);
  assert.equal(healthy.length, 1); assert.equal(healthy[0].tone, "healthy"); assert.equal(healthy[0].title, "Everything is running");
  // Only computer offline, with work waiting: one notice, and its printer is not blamed separately.
  const off = bridgeAttention({ overview: { ...quiet, jobs: { pending: 3, running: 0, failed: 0 } }, devices: [{ ...pc, online: false, lastSeenAt: "2026-12-24T08:00:00Z" }], printers: [{ ...printer, online: false, statusDetail: "Billing PC is offline" }] }, now);
  assert.equal(off.length, 1); assert.equal(off[0].tone, "error"); assert.equal(off[0].title, "Billing PC is offline");
  assert.match(off[0].body, /^3 jobs are waiting\. It was last online 2 hr ago\. Turn the computer on/);
  assert.match(bridgeAttention({ overview: { ...quiet, jobs: { pending: 1, running: 0, failed: 0 } }, devices: [{ ...pc, online: false, lastSeenAt: null }], printers: [] }, now)[0].body, /^1 job is waiting\. It has not come online yet\./);
  // One of two computers offline is a warning, not an outage.
  const partial = bridgeAttention({ overview: quiet, devices: [pc, { id: "d2", name: "Godown PC", online: false, lastSeenAt: "2026-12-23T10:00:00Z" }], printers: [] }, now);
  assert.equal(partial.length, 1); assert.equal(partial[0].tone, "attention"); assert.equal(partial[0].title, "Godown PC is offline");
  // Printer trouble on an online computer.
  const jam = bridgeAttention({ overview: quiet, devices: [pc], printers: [{ ...printer, online: false, statusDetail: "Out of paper." }] }, now);
  assert.equal(jam[0].title, "Label printer is not printing"); assert.match(jam[0].body, /^Out of paper\. Check that it is switched on/);
  // Tally closed, a held request and a failed job reuse the existing friendly wording.
  const tally = friendlyError("tally_not_running", { device: "Billing PC" });
  const busy = bridgeAttention({ overview: { ...quiet,
    erpConnections: [{ id: "e1", status: "needs_attention", error: tally } as never, { id: "e2", status: "connected", error: null } as never],
    failures: [{ id: "j1", source: "print", title: "40 labels", subtitle: "PO-1032", error: friendlyError("submission_uncertain") } as never, { id: "j2", source: "sync", title: "Sale", subtitle: null, error: null } as never] },
    devices: [pc], printers: [printer], heldRequests: 2 }, now);
  assert.deepEqual(busy.map((n) => n.id), ["erp:e1", "held", "job:print:j1"]);
  assert.equal(busy[0].title, "Could not reach TallyPrime."); assert.match(busy[0].body, /open on the Billing PC/);
  assert.equal(busy[1].title, "2 large label requests are waiting for a check");
  assert.match(busy[2].body, /^40 labels · PO-1032\. /);
  assert.ok(busy.every((n) => n.tone !== "healthy"));
  // Never a wall of alerts.
  const many = bridgeAttention({ overview: quiet, devices: [pc], printers: Array.from({ length: 9 }, (_, i) => ({ ...printer, id: `p${i}`, online: false })) }, now);
  assert.equal(many.length, 6);
});

test("setup check: one bordered label, read back by its code, proves the loop", async () => {
  fresh();
  // Nothing paired, then a computer without a printer.
  assert.deepEqual(await getSetupCheck(ctxA), { computer: null, printer: null, otherPrinters: [], label: null, done: false });
  const { device } = await pair(ctxA);
  await svc.heartbeat(device, {}, null);
  const bare = await getSetupCheck(ctxA);
  assert.equal(bare.computer?.online, true); assert.equal(bare.printer, null);
  await assert.rejects(printSetupCheck(ctxA), /Add your label printer/);
  const printer = await withPrinter(ctxA, device);
  await assert.rejects(printSetupCheck(viewer), /permission/);
  const { jobId } = await printSetupCheck(staff);
  const [job] = await store.select<PrintJobRow>("print_jobs", { business_id: ctxA.businessId, id: jobId });
  assert.equal(job.kind, "test"); assert.equal(job.quantity, 1); assert.equal(job.printer_id, printer.id); assert.equal(job.entity_type, "bridge_setup_check");
  assert.match(job.entity_id!, /^[2-9A-HJKMNP-Z]{6}$/); assert.equal(job.payload[0].fields.barcode, `TFCHECK-${job.entity_id}`);
  // The border sits 1 mm inside every edge of the configured paper.
  const lines = job.template_snapshot!.elements.filter((e) => e.type === "line");
  assert.equal(lines.length, 4); assert.equal(job.template_snapshot!.width_mm, 50); assert.equal(job.template_snapshot!.height_mm, 30);
  assert.ok(lines.every((l) => l.x >= 1 && l.y >= 1 && l.x + l.w <= 49 && l.y + l.h <= 29));
  // A second tap while the first is on its way does not print twice.
  await assert.rejects(printSetupCheck(staff), /already on its way/);
  assert.equal((await getSetupCheck(ctxA)).label?.state, "waiting");
  await store.update("print_jobs", { business_id: ctxA.businessId, id: jobId }, { status: "completed", labels_printed: 1 });
  const printed = await getSetupCheck(ctxA);
  assert.equal(printed.label?.state, "printed"); assert.equal(printed.done, false);
  // Wrong code, another business and a stranger's job are all refused.
  await assert.rejects(confirmSetupCheck(staff, { jobId, code: "AAAAAA" }), /isn't the code/);
  await assert.rejects(confirmSetupCheck(ctxB, { jobId, code: job.entity_id }), /wasn't found/);
  const other = await svc.createPrintJob(ctxA, { labels: label(1) });
  await assert.rejects(confirmSetupCheck(staff, { jobId: other.job.id, code: "8901234567890" }), /wasn't found/);
  // Typed in lower case, or scanned with its prefix, both pass.
  await confirmSetupCheck(staff, { jobId, code: `tfcheck-${job.entity_id!.toLowerCase()}` });
  await confirmSetupCheck(staff, { jobId, code: ` ${job.entity_id} ` });
  const done = await getSetupCheck(ctxA);
  assert.equal(done.done, true); assert.equal(done.label?.confirmed, true);
  assert.equal((await store.select("bridge_events", { business_id: ctxA.businessId, kind: "setup_check_passed" })).length, 1);
  // A failed label says why in plain words.
  await store.update("print_jobs", { business_id: ctxA.businessId, id: jobId }, { status: "failed", error_code: "printer_offline" });
  const failed = await getSetupCheck(ctxA);
  assert.equal(failed.label?.state, "failed"); assert.ok(failed.label?.problem);
});

test("label nudge: a cut-off border moves that printer's labels, within limits, without touching the design", async () => {
  assert.deepEqual(nudgeAwayFrom({ x: 0, y: 0 }, "left"), { x: 1, y: 0 }); assert.deepEqual(nudgeAwayFrom({ x: 0, y: 0 }, "bottom"), { x: 0, y: -1 });
  assert.deepEqual(nudgeAwayFrom({ x: 5, y: 0 }, "left"), { x: 5, y: 0 }); assert.deepEqual(cleanNudge({ x: "9", y: -40 }), { x: 5, y: -5 }); assert.deepEqual(cleanNudge(null), { x: 0, y: 0 });
  const base = setupCheckLayout(50, 30);
  assert.equal(nudgeLayout(base, { x: 0, y: 0 }), base); assert.equal(nudgeLayout(base, null), base);
  const right = nudgeLayout(base, { x: 2, y: -1 });
  for (const [i, el] of right.elements.entries()) {
    const was = base.elements[i];
    assert.ok(el.x >= 0 && el.y >= 0);
    if (el.type !== "text" && was.type === el.type && el.type !== "qr" && was.type !== "qr") { assert.equal(el.w, was.w); assert.equal(el.h, was.h); assert.ok(el.x + el.w <= 50.05 && el.y + el.h <= 30.05); }
  }
  assert.equal(right.elements.find((e) => e.id === "code")!.x, 5);
  assert.equal(sameCheckCode("k7m2qx", "K7M2QX"), true); assert.equal(sameCheckCode("TFCHECK-K7M2QX", "K7M2QX"), true); assert.equal(sameCheckCode("K7M2Q", "K7M2QX"), false); assert.equal(sameCheckCode(123456, "123456"), false);
  assert.match(newCheckCode(() => 0), /^2{6}$/);
  fresh();
  const { device } = await pair(ctxA);
  const printer = await withPrinter(ctxA, device);
  const before = await svc.createPrintJob(ctxA, { labels: label(1) });
  await assert.rejects(nudgeSetupCheck(staff, { printerId: printer.id, side: "left" }), /owners and admins/);
  await assert.rejects(nudgeSetupCheck(ctxA, { printerId: printer.id, side: "sideways" }), /Choose which side/);
  await assert.rejects(nudgeSetupCheck(ctxA, { printerId: "nope", side: "left" }), /wasn't found/);
  assert.deepEqual((await nudgeSetupCheck(ctxA, { printerId: printer.id, side: "left" })).nudge, { x: 1, y: 0 });
  assert.deepEqual((await nudgeSetupCheck(ctxA, { printerId: printer.id, side: "top" })).nudge, { x: 1, y: 1 });
  assert.deepEqual((await svc.getSettings(ctxA.businessId)).labelNudge, { [printer.id]: { x: 1, y: 1 } });
  // Other settings survive a calibration, and a calibration survives other settings.
  await svc.saveSettings(ctxA, { holdLabelsAbove: 500 });
  assert.deepEqual((await svc.getSettings(ctxA.businessId)).labelNudge, { [printer.id]: { x: 1, y: 1 } });
  // New product labels and the next test label are moved; the earlier job and the standard design are not.
  const after = await svc.createPrintJob(ctxA, { labels: label(1) });
  const standard = productLabelV1("50x30");
  assert.deepEqual(before.job.template_snapshot!.elements, standard.elements);
  assert.deepEqual(after.job.template_snapshot!.elements, nudgeLayout(standard, { x: 1, y: 1 }).elements);
  assert.notDeepEqual(after.job.template_snapshot!.elements, standard.elements);
  const { jobId } = await printSetupCheck(ctxA);
  const [check] = await store.select<PrintJobRow>("print_jobs", { business_id: ctxA.businessId, id: jobId });
  assert.equal(check.template_snapshot!.elements.find((e) => e.id === "top")!.x, 2);
  // A reviewed purchase preview still matches: the nudge moves the print, not the design it was approved against.
  await svc.createPrintJob(ctxA, { labels: label(1), expectedLayout: standard });
  for (let i = 0; i < 4; i++) await nudgeSetupCheck(ctxA, { printerId: printer.id, side: "left" });
  await assert.rejects(nudgeSetupCheck(ctxA, { printerId: printer.id, side: "left" }), /as far as Threadflo can move it/);
  assert.deepEqual((await nudgeSetupCheck(ctxA, { printerId: printer.id, reset: true })).nudge, { x: 0, y: 0 });
  assert.deepEqual((await svc.getSettings(ctxA.businessId)).labelNudge, {});
});

test("review first: held Tally entries are never prepared or sent until an owner releases them", async () => {
  fresh();
  const { device } = await pair(ctxA);
  const c = await svc.createErpConnection(ctxA, { provider: "tally", deviceId: device.id, config: { company: "Fixture", companyGuid: "selected-guid" } });
  const [row] = await store.select<ErpConnectionRow>("erp_connections", { business_id: ctxA.businessId, id: c.id });
  const scope = connectionScope(row), base = { business_id: ctxA.businessId, connection_id: c.id, connection_scope: scope };
  const t = (minute: number) => new Date(Date.parse("2026-12-24T06:00:00Z") + minute * 60_000).toISOString();
  const now = Date.parse(t(60));
  // Gate rules. Existing connections have no mode and stay live.
  assert.equal(automationGate(null), OPEN_GATE); assert.equal(automationGate({ mode: null }), OPEN_GATE); assert.equal(automationGate({ mode: "live", released_through: t(1) }), OPEN_GATE);
  assert.deepEqual(automationGate({ mode: "review" }), { hold: true, before: null });
  assert.equal(released(OPEN_GATE, t(5)), true); assert.equal(released({ hold: true, before: null }, t(5)), false);
  assert.equal(released({ hold: true, before: t(10) }, t(5)), true); assert.equal(released({ hold: true, before: t(10) }, t(10)), false);
  assert.equal(released({ hold: true, before: "2026-12-24T06:10:00.000Z" }, "2026-12-24T06:05:00.123456+00:00"), true, "Postgres timestamps compare by time, not by text");
  // Nothing is offered until automation is on.
  assert.deepEqual((await getTallyReview(ctxA, now)).connections, []);
  await assert.rejects(setTallyReviewMode(ctxA, c.id, "review"), /not switched on/);
  await store.insert("bridge_automation", { ...base, company_entity_id: "store", enabled: true, approved_by: ctxA.userId });
  const fin = async (kind: string, minute: number, status = "pending", extra: Record<string, unknown> = {}) => (await store.insert<any>("bridge_financial_outbox", { ...base, kind, record_id: `r-${kind}-${minute}`, status, check_job_id: null, sync_job_id: null, error: null, snapshot: { record: { amount: 500 + minute }, date: "2026-12-24" }, created_at: t(minute), ...extra }))[0];
  await store.insert("bridge_sale_outbox", { ...base, visit_id: "visit-1", status: "pending", sync_job_id: null, error: null, snapshot: { id: "visit-1", customer_id: "cu", total: 1180, document: { document: { h: { date: "2026-12-24" } } } }, created_at: t(1) });
  await store.insert("bridge_purchase_outbox", { ...base, purchase_id: "pur-1", status: "pending", check_job_id: null, sync_job_id: null, error: null, snapshot: { h: { vchr: "PE-0042", bill_no: "INV/77", date: "2026-12-23" }, sourceTotal: 25000 }, created_at: t(2) });
  const receipt = await fin("receipt", 3), refund = await fin("refund", 20), checking = await fin("sales_return", 30, "checking");
  await fin("supplier_payment", 4, "blocked", { error: "Map the bank ledger first." });
  const invoices = async (ids: string[]) => new Map(ids.map((id) => [id, "SI-0101"]));
  const select = (gate: Parameters<typeof gatedOutbox>[3]) => gatedOutbox<{ id: string }>(store, "bridge_financial_outbox", base, gate, { limit: 5, pending: ["pending"], inFlight: ["checking"] });
  // Live: exactly what the pump read before, pending and in-flight, oldest first.
  const live = await getTallyReview(ctxA, now, invoices);
  assert.equal(live.connections[0].mode, "live"); assert.equal(live.connections[0].waiting.count, 0); assert.equal(live.connections[0].needsReview.count, 1);
  assert.deepEqual((await select(OPEN_GATE)).map((r) => r.id), [receipt.id, refund.id, checking.id]);
  await assert.rejects(releaseTallyReview(ctxA, c.id, t(5), now), /already send automatically/);
  // Only an owner or admin sees amounts, changes the mode or releases.
  await assert.rejects(getTallyReview(viewer, now, invoices), /owner or admin/); await assert.rejects(getTallyReview(staff, now, invoices), /owner or admin/);
  await assert.rejects(setTallyReviewMode(staff, c.id, "review"), /owner or admin/); await assert.rejects(setTallyReviewMode(ctxA, c.id, "sometimes"), /supported option/);
  await setTallyReviewMode(ctxA, c.id, "review");
  const held = await getTallyReview(ctxA, now, invoices);
  assert.equal(Date.parse(held.connections[0].waiting.through!), Date.parse(t(20)) + 1); assert.equal(held.connections[0].mode, "review"); assert.equal(held.connections[0].company, "Fixture");
  assert.deepEqual(held.connections[0].waiting.entries.map((e) => [e.kindLabel, e.reference, e.amount, e.date]), [["Sale", "SI-0101", 1180, "2026-12-24"], ["Purchase", "PE-0042", 25000, "2026-12-23"], ["Customer payment", null, 503, "2026-12-24"], ["Refund", null, 520, "2026-12-24"]]);
  assert.equal(held.connections[0].needsReview.entries[0].problem, "Map the bank ledger first.");
  // Held: the pumps see nothing pending. An entry already being checked carries on.
  assert.deepEqual((await select({ hold: true, before: null })).map((r) => r.id), [checking.id]);
  const untouchable = new Proxy({}, { get() { throw new Error("a held entry reached the database"); } }) as never;
  await store.update("bridge_financial_outbox", { business_id: ctxA.businessId, id: checking.id }, { status: "blocked" });
  const jobsBefore = await store.count("sync_jobs", { business_id: ctxA.businessId, connection_id: c.id });
  await pumpFinancial(ctxA, row, untouchable, { hold: true, before: null });
  await pumpPurchases(ctxA, row, untouchable, { hold: true, before: null });
  assert.equal(await store.count("sync_jobs", { business_id: ctxA.businessId, connection_id: c.id }), jobsBefore, "nothing was read from or written to Tally");
  assert.equal((await store.select<any>("bridge_financial_outbox", { business_id: ctxA.businessId, id: receipt.id }))[0].status, "pending");
  // Release what the owner saw at minute 10: the refund recorded at minute 20 keeps waiting.
  await assert.rejects(releaseTallyReview(viewer, c.id, t(10), now), /owner or admin/);
  await assert.rejects(releaseTallyReview(ctxA, c.id, t(600), now), /Open the list again/); await assert.rejects(releaseTallyReview(ctxA, c.id, "soon", now), /Open the list again/);
  assert.equal((await releaseTallyReview(ctxA, c.id, t(10), now)).through, t(10));
  const [automation] = await store.select<any>("bridge_automation", { business_id: ctxA.businessId, connection_id: c.id });
  assert.deepEqual((await select(automationGate(automation))).map((r) => r.id), [receipt.id]);
  const after = await getTallyReview(ctxA, now, invoices);
  assert.deepEqual(after.connections[0].waiting.entries.map((e) => e.kindLabel), ["Refund"]);
  // An older view can't pull the release point backwards.
  assert.equal((await releaseTallyReview(ctxA, c.id, t(5), now)).through, t(10));
  // Today's delivery, India day: what Tally accepted, refused, and what needs a look.
  const job = (operation: string, status: string, error_code: string | null, minute: number) => store.insert("sync_jobs", { business_id: ctxA.businessId, connection_id: c.id, device_id: device.id, category: "export", operation, direction: "push", title: operation, status, error_code, connection_scope: scope, created_at: t(minute) });
  await job("create_sale", "completed", null, 5); await job("create_sale", "completed", null, 6); await job("create_purchase", "failed", "tally_missing_ledger", 7);
  await job("create_settlement", "failed", "write_uncertain", 8); await job("create_return", "queued", null, 9); await job("get_payments", "completed", null, 9); await job("create_sale", "completed", null, -60 * 24);
  const today = (await getTallyReview(ctxA, now, invoices)).connections[0].today;
  assert.deepEqual(today, { accepted: 2, failed: 1, uncertain: 1, onTheWay: 1, problems: [{ title: "A ledger is missing in Tally.", count: 1 }] });
  // A full page never releases rows it could not load.
  await store.insert("bridge_sale_outbox", Array.from({ length: 501 }, (_, i) => ({ ...base, visit_id: `bulk-${i}`, status: "pending", sync_job_id: null, error: null, snapshot: { total: 1 }, created_at: new Date(Date.parse(t(21)) + i * 1000).toISOString() })));
  const big = (await getTallyReview(ctxA, now, invoices)).connections[0].waiting;
  const releasable = await gatedOutbox<any>(store, "bridge_sale_outbox", base, { hold: true, before: big.through }, { limit: 1000, pending: ["pending"], inFlight: [] });
  assert.ok(!releasable.some((r) => r.visit_id === "bulk-500")); assert.ok(releasable.some((r) => r.visit_id === "bulk-400"));
  // Back to live clears the release point, and everything flows as before.
  await setTallyReviewMode(ctxA, c.id, "live");
  const [again] = await store.select<any>("bridge_automation", { business_id: ctxA.businessId, connection_id: c.id });
  assert.equal(again.mode, "live"); assert.equal(again.released_through, null); assert.equal(automationGate(again), OPEN_GATE);
  assert.equal((await store.select("bridge_events", { business_id: ctxA.businessId, audit: true, kind: ["tally_review_mode", "tally_review_released"] })).length, 4);
  // Another business sees none of it.
  assert.deepEqual((await getTallyReview(ctxB, now)).connections, []); await assert.rejects(setTallyReviewMode(ctxB, c.id, "review"), /wasn't found/);
});

test("week summary counts only finished work, never tests, reads or other businesses", async () => {
  fresh();
  const now = Date.parse("2026-12-24T10:00:00Z"), day = (n: number) => new Date(now - n * 86400_000).toISOString();
  assert.equal(weekSentence(await getWeekSummary(ctxA, now)), null);
  const print = (over: Record<string, unknown>) => store.insert("print_jobs", { business_id: ctxA.businessId, kind: "labels", title: "x", quantity: 50, labels_printed: 50, status: "completed", completed_at: day(1), ...over });
  await print({}); await print({ labels_printed: 1200, completed_at: day(6) }); await print({ kind: "document", labels_printed: 1 });
  await print({ completed_at: day(8) }); await print({ status: "failed" }); await print({ kind: "test" }); await print({ business_id: ctxB.businessId });
  const sync = (operation: string, status = "completed") => store.insert("sync_jobs", { business_id: ctxA.businessId, operation, status, category: "export", direction: "push", title: "x", completed_at: day(2) });
  await sync("create_sale"); await sync("create_settlement"); await sync("get_payments"); await sync("create_purchase", "failed");
  const week = await getWeekSummary(ctxA, now);
  assert.deepEqual(week, { labels: 1250, labelsAtLeast: false, documents: 1, entries: 2 });
  assert.equal(weekSentence(week), "Printed 1,250 labels and 1 document, and posted 2 accounting entries.");
  assert.equal(weekSentence({ labels: 0, labelsAtLeast: false, documents: 0, entries: 1 }), "Posted 1 accounting entry.");
});

test("pilot health ranks businesses worst first from counts and statuses only", () => {
  const now = Date.parse("2026-12-24T10:00:00Z"); // 15:30 IST
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const device = (business_id: string, minutesAgo: number | null) => ({ id: `d-${business_id}`, business_id, name: "Billing PC", os: "windows", bridge_version: "0.5.1", last_seen_at: minutesAgo === null ? null : at(minutesAgo), revoked_at: null });
  const print = (business_id: string, status: string, minutesAgo: number, extra: Record<string, unknown> = {}) => ({ business_id, status, error_code: null, quantity: 10, labels_printed: status === "completed" ? 10 : 0, created_at: at(minutesAgo), completed_at: status === "completed" || status === "failed" ? at(minutesAgo) : null, ...extra });
  const sync = (business_id: string, status: string, minutesAgo: number, error_code: string | null = null) => ({ business_id, status, error_code, direction: "push", created_at: at(minutesAgo), completed_at: status === "queued" ? null : at(minutesAgo) });
  const pilots = summarisePilots({
    businesses: [
      { id: "ok", name: "Healthy shop", isDemo: false }, { id: "off", name: "Offline shop", isDemo: false },
      { id: "tally", name: "Tally shop", isDemo: false }, { id: "new", name: "New shop", isDemo: false },
      { id: "stuck", name: "Stuck shop", isDemo: true }, { id: "quiet", name: "Quiet shop", isDemo: false },
    ],
    devices: [device("ok", 0.5), device("off", 180), device("tally", 0.2), device("stuck", 0.2), device("quiet", 600), { ...device("ok", 0.1), id: "revoked", revoked_at: at(5) }],
    connections: [
      { id: "c1", business_id: "tally", provider: "tally", display_name: "TallyPrime", status: "needs_attention", last_error_code: "tally_not_running", last_sync_at: at(300) },
      { id: "c2", business_id: "ok", provider: "tally", display_name: "TallyPrime", status: "connected", last_error_code: null, last_sync_at: at(3) },
    ],
    printJobs: [print("ok", "completed", 30), print("ok", "completed", 60 * 20), print("off", "queued", 100), print("off", "queued", 90), print("stuck", "queued", 12), print("ok", "failed", 60 * 30, { error_code: "printer_offline" })],
    syncJobs: [sync("ok", "completed", 10), sync("tally", "failed", 60 * 26, "tally_not_running"), sync("tally", "failed", 60 * 27, "tally_not_running"), sync("tally", "failed", 60 * 28, "timeout")],
  }, now, (code) => friendlyError(code).title);
  assert.deepEqual(pilots.map((p) => [p.name, p.state]), [["Offline shop", "down"], ["Stuck shop", "down"], ["Tally shop", "attention"], ["Healthy shop", "healthy"], ["New shop", "idle"], ["Quiet shop", "idle"]]);
  const by = Object.fromEntries(pilots.map((p) => [p.businessId, p]));
  assert.equal(by.off.headline, "Computer offline with 2 jobs waiting."); assert.equal(by.off.oldestWaitingAt, at(100));
  assert.equal(by.stuck.headline, "1 job has been waiting more than 5 minutes."); assert.equal(by.stuck.isDemo, true);
  assert.equal(by.tally.headline, "Could not reach TallyPrime.");
  assert.deepEqual(by.tally.topProblems[0], { title: "Could not reach TallyPrime.", count: 2 }); assert.equal(by.tally.topProblems.length, 2);
  // Today is the India day: 20 hours ago was yesterday there, so only one print job and 10 labels count.
  assert.deepEqual(by.ok.today, { labelsPrinted: 10, printDone: 1, printFailed: 0, entriesDone: 1, entriesFailed: 0 });
  assert.deepEqual(by.ok.week, { printDone: 2, printFailed: 1, entriesDone: 1, entriesFailed: 0 });
  assert.equal(by.ok.computers.length, 1, "revoked computers are not shown"); assert.equal(by.ok.computers[0].version, "0.5.1");
  assert.equal(by.new.headline, "No computer paired yet."); assert.equal(by.quiet.headline, "Computer is offline. Nothing is waiting.");
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed++;
      console.error(`  ✗ ${name}\n    ${(error as Error).stack?.split("\n").slice(0, 4).join("\n    ")}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} bridge tests passed`);
  if (failed) process.exit(1);
})();

