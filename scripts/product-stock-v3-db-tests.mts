import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Pool } from "pg";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";
import { seedV4 } from "./intelligence-v4-fixtures";
import type { OperationalActor } from "../lib/server/operational/authz";
import { dateAdd } from "../lib/intelligence/reports";

const require = createRequire(import.meta.url);
const { intelligenceLocalDB, closeIntelligenceDB } = require("../lib/server/intelligence-database") as typeof import("../lib/server/intelligence-database");
const { observeStockScope, readStockProfile, stockCases, reviewStockCase, stockCaseHistory } =
  require("../lib/server/product-stock") as typeof import("../lib/server/product-stock");
const { enqueueStockRun, runStockBatch } = require("../lib/server/product-stock-worker") as typeof import("../lib/server/product-stock-worker");
const id = (n: number) => `50000003-0000-4000-8000-${String(n).padStart(12, "0")}`;
const owner: OperationalActor = { userId: id(1), businessId: id(2), businessGroupId: id(3), role: "owner", isDemo: true };
const manager = { ...owner, userId: id(6), role: "manager" as const };
const clerk = { ...owner, userId: id(7), role: "production" as const };
const foreign = { ...owner, userId: id(91), businessId: id(92), businessGroupId: id(93) };
const entity = id(4), location = id(5), unit = "pcs";
const clock = (n = 0) => new Date(Date.now() + n);
const today = clock().toISOString().slice(0, 10);
const yesterday = dateAdd(today, -1);
const cluster = await startCluster("threadflo_intelligence_redesign_test");
process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID = owner.businessId;
process.env.THREADFLO_PRODUCT_STOCK_PILOT = "1";
if (typeof cluster === "string") throw new Error(cluster);
const { client } = cluster;
process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL = `postgresql://postgres@127.0.0.1:${cluster.port}/threadflo_intelligence_redesign_test`;
process.env.INTELLIGENCE_PRODUCT_STOCK_MODEL_ENABLED = "0";
let seedPool: Pool | undefined;
const authStatus = (status: number) => (e: unknown) => (e as { status?: number }).status === status;
try {
  await client.query(PLATFORM);
  for (const file of await migrationFiles(true)) await client.query(await migrationText(file));
  seedPool = new Pool({ connectionString: process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL });
  await seedV4(seedPool, { owner, manager, productionClerk: clerk, foreign, entity, location, karigar: id(30), id, today });
  await seedPool.end();
  seedPool = undefined;
  const native = async (connection = client, product = id(104), sku: string | null = null) => (await connection.query(
    "select product_stock_native_read($1,$2,$3,$4,$5,$6,$7,$8,$9,true) payload",
    [owner.businessId, owner.businessGroupId, entity, location, product, sku, unit, dateAdd(today,-56), today])).rows[0].payload;
  assert.equal((await client.query("select count(*) n from pg_trigger where tgname in ('product_stock_track_unit','product_stock_track_sale_line')")).rows[0].n, "0");
  const writer = await cluster.connect();
  const other = await cluster.connect();
  await writer.query("begin");
  await writer.query("update inventory_units set quantity=0 where id=$1", [id(304)]);
  const during = await native();
  assert.equal(Number(during.operational.stock.find((item: { id: string }) => item.id === id(304)).quantity), 15);
  await other.query("begin isolation level repeatable read");
  assert.equal((await native(other)).snapshot, during.snapshot);
  // Emulate writes that happened before a point but committed after it, with an old write timestamp.
  await writer.query("update inventory_units set quantity=6,updated_at=now()-interval '2 days' where id=$1", [id(304)]);
  await writer.query("commit");
  assert.equal(Number((await native(other)).operational.stock.find((item: { id: string }) => item.id === id(304)).quantity), 15);
  await other.query("commit");
  assert.equal(Number((await native()).operational.stock.find((item: { id: string }) => item.id === id(304)).quantity), 6);
  await writer.query("begin");
  await writer.query("update inventory_units set quantity=1 where id=$1", [id(304)]);
  await writer.query("rollback");
  assert.equal(Number((await native()).operational.stock.find((item: { id: string }) => item.id === id(304)).quantity), 6);
  const selectAged = { entity, location, subject: id(104), unit };
  await observeStockScope(owner, selectAged, clock());
  const persisted = (await client.query("select coverage,read_snapshot,available from product_stock_samples where subject=$1", [id(104)])).rows[0];
  assert.equal(persisted.coverage,"point");
  assert.ok(persisted.read_snapshot);
  const authority = (await client.query("select authority from product_stock_samples where subject=$1", [id(104)])).rows[0].authority;
  await client.query(`insert into product_stock_days(business_id,entity_id,location_id,subject,unit,authority,day,evidence)
    values($1,$2,$3,$4,'pcs',$5,$6,'{"availability":"available","sold":99,"version":"stock-observation-v2"}')`,
    [owner.businessId, entity, location, id(104), authority, yesterday]);
  assert.ok((await readStockProfile(owner, selectAged, clock(1000))).gaps.some(gap => gap.includes("write-time")));
  assert.equal((await readStockProfile(owner, selectAged, clock(1000))).forecast.expected, null);
  console.log("PASS one committed statement snapshot, delayed commit, multi-write transaction, rollback, backdated write and preserved V2 audit record");

  // A single-location native ready order has an unheld residual of 3. Reserved quantity is already excluded.
  const customer = id(710), order = id(711), line = id(712);
  const orderDocument = (neededBy: string, quantity: number) =>
    ({ neededBy, lines: [{ id: line, productId: id(104), kind: "ready", unit, quantity, invoiced: 1, cancelled: 1 }] });
  await client.query("insert into customers(id,business_group_id,name) values($1,$2,'Private fixture customer')", [customer,owner.businessGroupId]);
  await client.query("insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by) values($1,$2,$3,$4,$5,'V3-READY',1,'open',$6,$7)",
    [order,owner.businessId,owner.businessGroupId,entity,customer,orderDocument(dateAdd(today, 1), 8),owner.userId]);
  await client.query("insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,metadata) values($1,$2,$3,$4,'reserved',3,$5)",
    [id(713),id(104),entity,location,{unit,reservation:"SO:"+order,salesOrder:order,salesOrderLine:line}]);
  await client.query("insert into sales_order_reservations(id,business_id,company_entity_id,order_id,line_id,stock_id,quantity,source_snapshot,created_by) values($1,$2,$3,$4,$5,$6,3,'{}',$7)",
    [id(714),owner.businessId,entity,order,line,id(713),owner.userId]);
  const pending = (await native()).commitments;
  assert.equal(pending.complete,true);
  assert.equal(Number(pending.entries[0].quantity),3);
  assert.equal(pending.entries[0].alreadyReserved,false);
  assert.equal((await native(client,id(104),"different-sku")).commitments.complete,false);
  await client.query("update sales_orders set document=document||'{\"neededBy\":\"\"}' where id=$1", [order]);
  assert.equal((await native()).commitments.complete,false);

  const overdueReason = /overdue.*unreserved/i;
  await client.query("update sales_orders set document=$2 where id=$1", [order, orderDocument(yesterday, 11)]);
  assert.deepEqual((await native()).commitments, { complete: true, unallocated: 0,
    entries: [{ id: order + ":" + line, quantity: 6, on: yesterday, alreadyReserved: false }] });
  const overdueProfile = await readStockProfile(owner, selectAged, clock());
  assert.equal(overdueProfile.projection?.complete, false);
  assert.ok(overdueProfile.gaps.some(gap => overdueReason.test(gap)));

  await client.query("update sales_orders set document=$2 where id=$1", [order, orderDocument(yesterday, 5)]);
  assert.deepEqual((await native()).commitments,{complete:true,entries:[],unallocated:0});
  assert.ok(!(await readStockProfile(owner, selectAged, clock())).gaps.some(gap => overdueReason.test(gap)));

  await client.query("update sales_orders set document=$2 where id=$1", [order, orderDocument(yesterday, 11)]);
  await client.query("update sales_orders set status='cancelled' where id=$1", [order]);
  assert.deepEqual((await native()).commitments,{complete:true,entries:[],unallocated:0});
  assert.ok(!(await readStockProfile(owner, selectAged, clock())).gaps.some(gap => overdueReason.test(gap)));

  await client.query("insert into sales_returns(id,business_group_id,sale_id,product_id,quantity,reason,condition,status,created_at) values($1,$2,$3,$4,1,'wrong size','resellable','posted',$5)",
    [id(715),owner.businessGroupId,id(402),id(104),yesterday+"T10:00:00Z"]);
  await client.query("insert into sales_visit_events(id,visit_id,business_id,kind,actor_id) values($1,$2,$3,'return',$4)",
    [id(716),id(302),owner.businessId,owner.userId]);
  await client.query("insert into sales_return_resolutions(id,visit_id,line_id,event_id,return_id,quantity,amount,outcome) values($1,$2,$3,$4,$5,1,100,'Refund')",
    [id(717),id(302),id(8020),id(716),id(715)]);
  assert.equal((await readStockProfile(owner,selectAged,clock())).returnEvidence[0].reason,"wrong size");
  await client.query("update sales_returns set reason='Fictional private customer text' where id=$1", [id(715)]);
  const returnRows = (await readStockProfile(owner,selectAged,clock())).returnEvidence;
  assert.equal(returnRows[0].reason,null);
  assert.ok(!JSON.stringify(returnRows).includes("private customer"));
  console.log("PASS scoped native order residual, overdue staff reason, reconciled and held orders, ambiguous demand and structured return evidence");

  const product = id(270), variantA = { entity,location,subject:product+"|A",unit };
  await client.query("insert into products(id,title,status,business_group_id,current_entity_id) values($1,'Exact variant fixture','active',$2,$3)", [product,owner.businessGroupId,entity]);
  for (const [stock, sku, qty] of [[id(720),"A",1],[id(721),"B",8]] as const) {
    await client.query("insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,sku,metadata) values($1,$2,$3,$4,'in_stock',$5,$6,'{\"unit\":\"pcs\"}')",
      [stock,product,entity,location,qty,sku]);
  }
  await client.query("insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total) values($1,$2,$3,$4,$5,$6,'{}','confirmed',500)",
    [id(730),owner.businessId,owner.businessGroupId,entity,location,owner.userId]);
  await client.query("insert into sale_entries(id,business_group_id,company_entity_id,sales_visit_id,invoice_number,sale_date,total,status) values($1,$2,$3,$4,'V3-A', $5,500,'confirmed')",
    [id(731),owner.businessGroupId,entity,id(730),yesterday]);
  await client.query("insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total) values($1,$2,$3,'{\"unit\":\"pcs\",\"sku\":\"A\"}',10,500)",
    [id(732),id(730),product]);
  const executeCatalogue = async () => {
    const run = await enqueueStockRun(owner,entity,location);
    for (let page=0;page<5;page++) {
      const result = await runStockBatch({ only:run.id as string,size:6 });
      assert.ok(result, "queued page must be claimable");
      assert.ok(["yield","complete"].includes(result.disposition),JSON.stringify(result));
      if (result.disposition==="complete") return;
    }
    assert.fail("catalogue did not finish");
  };
  await executeCatalogue();
  const latest = async () => (await stockCases(owner,entity,location)).find(row=>row.subject===variantA.subject && row.kind==="variant_imbalance")!;
  const first = await latest();
  assert.equal(first.recommendation.peer?.subject,product+"|B");
  assert.equal(first.condition_state,"present");
  await observeStockScope(owner,variantA,clock());
  assert.equal((await latest()).revision,first.revision);
  await reviewStockCase(owner,{entity,location,id:first.id,command:"approve",revision:first.revision});
  await client.query("update inventory_units set quantity=4 where id=$1", [id(721)]);
  await executeCatalogue();
  assert.equal((await latest()).id,first.id);
  assert.equal((await latest()).condition_state,"clear");
  await assert.rejects(() => reviewStockCase(owner,{entity,location,id:first.id,command:"approve",revision:first.revision}),authStatus(409));
  await client.query("delete from inventory_units where id=$1", [id(721)]);
  await observeStockScope(owner,variantA,clock());
  assert.equal((await latest()).condition_state,"unavailable");
  await observeStockScope(owner,variantA,clock(-60_000));
  assert.equal((await latest()).condition_state,"unavailable");
  const events = await stockCaseHistory(owner,entity,location,first.id);
  assert.ok(events.some(e=>e.kind==="condition"));
  assert.ok(!(await stockCases(owner,entity,location)).some(row=>row.subject===product && row.kind==="variant_imbalance"));
  await assert.rejects(() => readStockProfile(foreign,variantA),authStatus(403));
  await assert.rejects(() => observeStockScope(clerk,variantA,clock()),authStatus(403));
  for (const role of ["anon","authenticated"]) {
    const privileges = await client.query("select has_function_privilege($1,'product_stock_native_read(uuid,uuid,uuid,uuid,uuid,text,text,date,date,boolean)','EXECUTE') allow", [role]);
    assert.equal(privileges.rows[0].allow,false);
  }
  const pendingExcess = await readStockProfile(owner,selectAged,clock(1000));
  const previous = await client.query(`select product_stock_detect($1,$2,$3,$4,$5,'excess_stock',$6,'old-verified-forecast',$7,
    '{"kind":"excess_stock","title":"Fixture excess risk","action":"review_mix","severity":"review"}',$8) id`,
    [owner.businessId,entity,location,selectAged.subject,unit,owner.userId,pendingExcess,clock(-60_000)]);
  await observeStockScope(owner,selectAged,clock(2000));
  assert.equal((await client.query("select condition_state from product_stock_cases where id=$1",[previous.rows[0].id])).rows[0].condition_state,"unavailable");
  await client.query(`insert into sale_entries(id,business_group_id,company_entity_id,invoice_number,sale_date,total,status)
    select md5('product-stock-truncation:'||i)::uuid,$1,$2,'BOUND-'||i,$3,1,'confirmed' from generate_series(1,2001) i`,
    [owner.businessGroupId,entity,yesterday]);
  await client.query(`insert into product_stock_samples(business_id,entity_id,location_id,subject,unit,authority,available,observed_at,known_at,coverage)
    values($1,$2,$3,$4,$5,$6,2,$7,$7,'point') on conflict do nothing`,[owner.businessId,entity,location,selectAged.subject,unit,authority,yesterday+"T12:00:00Z"]);
  type Capture = { days: { date:string;sold:number|null }[] };
  let capture: Capture | undefined;
  const incomplete = await readStockProfile(owner,selectAged,clock(3000),undefined,{capture:value=>{capture=value;}});
  assert.notEqual(incomplete.salesCoverage,"complete_recorded_window");
  assert.equal((capture as Capture | undefined)?.days.find(row=>row.date===yesterday)?.sold,null);
  assert.equal(incomplete.forecast.expected,null);
  console.log("PASS excess case is held when forecast disappears and a truncated invoice window cannot produce zero daily sales");
  console.log("PASS actual catalogue worker detects exact variant peers, idempotent reread, peer improvement, missing evidence and stale decision fencing");
} finally {
  await seedPool?.end();
  if (intelligenceLocalDB()) await closeIntelligenceDB();
  await cluster.stop();
}
