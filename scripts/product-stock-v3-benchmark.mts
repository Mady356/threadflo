/** Local PostgreSQL comparison of unchanged V2 versus V3, using existing database posting functions. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { Client } from "pg";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const lanes = 6;
const loops = 15;
const id = (n: number) => `50000005-0000-4000-8000-${String(n).padStart(12, "0")}`;
const who = id(1), business = id(2), group = id(3), entity = id(4), floor = id(5), other = id(6), party = id(7), customer = id(8);
const target = id(20);
const quantile = (input: number[], p: number) => {
  const sorted = [...input].sort((a,b)=>a-b);
  return sorted.length ? Number(sorted[Math.ceil(sorted.length*p)-1].toFixed(2)) : null;
};
const measure = (values: number[]) => ({ count:values.length,p50Ms:quantile(values,.5),p95Ms:quantile(values,.95),p99Ms:quantile(values,.99) });
const sale = (db: Client, product: string, quantity: number, label: string) => db.query(
  "select commit_sale($1,$2,$3,'Synthetic walk-in',$4,current_date,$5,true,$6) payload",
  [group,who,entity,label,quantity*100,JSON.stringify([{product_id:product,location_id:floor,quantity,rate:100,line_total:quantity*100}])]);
const stock = async (db: Client, product: string) => Number((await db.query(
  "select coalesce(sum(quantity),0) n from inventory_units where product_id=$1 and company_entity_id=$2 and location_id=$3 and status='in_stock'",
  [product,entity,floor])).rows[0].n);

async function execute(phase: "reviewed_v2" | "v3") {
  const cluster = await startCluster("threadflo_intelligence_redesign_test");
  if (typeof cluster === "string") throw Error(cluster);
  const { client } = cluster;
  try {
    await client.query(PLATFORM);
    for (const migration of await migrationFiles(true)) {
      if (phase === "reviewed_v2" && migration.name.includes("product_stock_hardening")) continue;
      await client.query(await migrationText(migration));
    }
    await client.query("insert into auth.users(id,email) values($1,'fixture@example.invalid')", [who]);
    await client.query("insert into businesses(id,name) values($1,'Fixture benchmark')", [business]);
    await client.query("insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Fixture owner')", [who,business]);
    await client.query("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Fixture',$2,true)", [group,business]);
    await client.query("insert into company_entities(id,business_group_id,name) values($1,$2,'Fixture branch')", [entity,group]);
    await client.query("insert into inventory_locations(id,company_entity_id,business_group_id,name) values($1,$3,$4,'Stock floor'),($2,$3,$4,'Stock annex')", [floor,other,entity,group]);
    await client.query("insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Fixture workshop','karigar')", [party,group]);
    await client.query("insert into customers(id,business_group_id,name) values($1,$2,'Fixture customer')", [customer,group]);
    for (let i=0;i<lanes;i++) {
      const product=id(20+i);
      await client.query("insert into products(id,title,status,business_group_id,current_entity_id) values($1,'Benchmark fabric','active',$2,$3)", [product,group,entity]);
      await client.query(`insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,metadata)
        values($1,$2,$3,$4,'in_stock',1000,'{"unit":"metre"}'),($5,$2,$3,$6,'in_stock',1000,'{"unit":"metre"}')`,
        [id(100+i),product,entity,floor,id(200+i),other]);
    }
    const heldOrders: { order:string; line:string; piece:string }[][] = [];
    for (let lane=0;lane<lanes;lane++) {
      const product=id(20+lane);
      const bookings = [];
      for (let i=0;i<loops;i++) {
        const order=randomUUID(),line=randomUUID(),piece=randomUUID();
        await client.query(`insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,metadata)
          values($1,$2,$3,$4,'in_stock',1,'{"unit":"pcs"}')`,[piece,product,entity,floor]);
        await client.query(`insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by)
          values($1,$2,$3,$4,$5,$6,1,'open',$7,$8)`,
          [order,business,group,entity,customer,order,{lines:[{id:line,kind:"ready",productId:product,quantity:1,invoiced:0,cancelled:0,unit:"pcs"}]},who]);
        bookings.push({order,line,piece});
      }
      heldOrders.push(bookings);
    }

    // Deliberately hold only Intelligence tables. Certified operational tables are not locked.
    const blocker = await cluster.connect();
    await blocker.query("begin");
    await blocker.query("lock table product_stock_transitions,product_stock_dirty,product_stock_samples in access exclusive mode");
    const writer = await cluster.connect();
    await writer.query("set lock_timeout='120ms'");
    const before = await stock(client,target);
    let isolated = true;
    try { await sale(writer,target,1,"lock-isolation-" + phase); }
    catch (error) { isolated=false; assert.equal((error as {code?:string}).code,"55P03"); }
    assert.equal(await stock(client,target), before-(isolated?1:0));
    await blocker.query("rollback");
    assert.equal(isolated,phase==="v3");
    if (phase==="reviewed_v2") await sale(writer,target,1,"unblocked-recovery");

    await client.query("alter table product_stock_transitions add constraint deliberate_fixture_failure check(delta<>-1) not valid");
    const deniedBefore=await stock(client,target);
    let survivesFault=true;
    try { await sale(writer,target,1,"invalid-intelligence-delta-"+phase); }
    catch (error) { survivesFault=false; assert.equal((error as {code?:string}).code,"23514"); }
    assert.equal(await stock(client,target),deniedBefore-(survivesFault?1:0));
    assert.equal(survivesFault,phase==="v3");
    await client.query("alter table product_stock_transitions drop constraint deliberate_fixture_failure");

    const sessions = await Promise.all(Array.from({length:lanes}, ()=>cluster.connect()));
    for (const session of sessions) await session.query("set application_name='product-stock-posting-fixture'");
    const observer = await cluster.connect();
    const initialDeadlocks = Number((await observer.query("select deadlocks from pg_stat_database where datname=current_database()")).rows[0].deadlocks);
    let lockSamples=0,lockPolls=0,peakBlocked=0,sampling=false;
    const timer=setInterval(async ()=>{
      if(sampling) return;
      sampling=true;
      try {
        const observed=Number((await observer.query("select count(*) n from pg_stat_activity where application_name='product-stock-posting-fixture' and wait_event_type='Lock'")).rows[0].n);
        lockPolls++; lockSamples+=observed; peakBlocked=Math.max(peakBlocked,observed);
      } finally { sampling=false; }
    },5);
    const elapsed = new Map<string,number[]>();
    const errors: Record<string,number> = {};
    async function record<T>(name:string,call:()=>Promise<T>) {
      const start=performance.now();
      try {
        const result=await call();
        const list=elapsed.get(name)??[]; list.push(performance.now()-start); elapsed.set(name,list);
        return result;
      } catch (error) {
        const code=(error as {code?:string}).code??"unknown";
        const key=name+":"+code;
        errors[key]=(errors[key]??0)+1;
        if (errors[key]===1) console.error(JSON.stringify({phase,name,code,error:(error as Error).message}));
        return null;
      }
    }
    const started=performance.now();
    try {
      await Promise.all(sessions.map(async (db,lane)=>{
        // Several lanes share core stock and SKU contention. Reservation pieces stay exact per order.
        const product=id(20+lane%3);
        for(let i=0;i<loops;i++) {
          const label=`fixture-${lane}-${i}`;
          const sold=await record("sale",()=>sale(db,product,2,label));
          await record("purchase_receipt",()=>db.query("select commit_purchase_inward($1,$2,$3,null,$4,current_date,100,0,100,true,$5)",
            [group,who,entity,label,JSON.stringify([{product_id:product,location_id:floor,quantity:1,rate:100,unit:"metre"}])]));
          await record("transfer",()=>db.query("select commit_godown_transfer($1,$2,$3,$4,$5,$6,1,'Fixture transfer')",
            [group,who,product,floor,other,entity]));
          const booking=heldOrders[lane][i];
          await record("reservation",()=>db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)",
            [business,group,entity,who,booking.order,randomUUID(),{action:"reserve",revision:0,orderRevision:1,
              pieces:[{stockId:booking.piece,lineId:booking.line,quantity:1,revision:0,barcode:""}]}]));
          if(sold) await record("return",()=>db.query("select commit_sales_return($1,$2,$3,$4,$5,1,$6,'wrong size','resellable',100,true)",
            [group,who,product,floor,entity,sold.rows[0].payload.saleId]));
          const job=await record("production_issue",()=>db.query("select commit_job_issue($1,$2,$3,$4,$5,$6,1,'embroidery',$7,$8,'Fixture job',current_date,'Fixture',null,null,0) body",
            [group,who,product,floor,other,entity,party,label]));
          if(job) await record("production_receipt",()=>db.query("select commit_job_receive($1,$2,$3,$4,$5,$6,1,$7,current_date,0,'needs_review',0,0,'Fixture')",
            [group,who,product,floor,other,entity,job.rows[0].body.jobId]));
        }
      }));
    } finally { clearInterval(timer); }
    const wall=performance.now()-started;
    const done=[...elapsed.values()].flat();
    const finalDeadlocks=Number((await client.query("select deadlocks from pg_stat_database where datname=current_database()")).rows[0].deadlocks);
    const metrics={ phase, lanes, loops, ...measure(done), failures:errors, transactionsPerSecond:Number((done.length/wall*1000).toFixed(1)),
      lockPolls, lockSamples, peakBlocked, deadlocks:finalDeadlocks-initialDeadlocks,
      faultInjection:{postingSucceededWhileIntelligenceLocked:isolated,postingSucceededWithIntelligenceWriteFault:survivesFault},
      perOperation:Object.fromEntries([...elapsed].map(([name,list])=>[name,measure(list)])) };
    console.log(JSON.stringify(metrics));
    assert.equal(done.length,lanes*loops*7);
    assert.deepEqual(errors,{});
    if(phase==="v3") {
      const catalog=5000;
      await client.query(`insert into products(id,title,status,business_group_id,current_entity_id)
        select md5('catalogue:'||i)::uuid,'Fixture catalogue row','active',$1,$2 from generate_series(1,$3::int) i`,[group,entity,catalog]);
      await client.query(`insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,metadata)
        select md5('stock:'||i)::uuid,md5('catalogue:'||i)::uuid,$1,$2,'in_stock',5,'{"unit":"pcs"}' from generate_series(1,$3::int) i`,
        [entity,floor,catalog]);
      const entryStart=performance.now();
      const pageTimes:number[]=[];
      let after=["",""], count=0;
      for(;;) {
        const start=performance.now();
        const page=(await client.query("select product_stock_catalogue($1,$2,$3,$4,$5,$6,100,true) result",[business,group,entity,floor,...after])).rows[0].result;
        pageTimes.push(performance.now()-start);
        count+=page.length;
        if(page.length<100)break;
        after=[page.at(-1).subject,page.at(-1).unit];
      }
      assert.ok(count>=catalog);
      const emptySamples = Number((await client.query("select pg_total_relation_size('product_stock_samples') bytes")).rows[0].bytes);
      await client.query(`insert into product_stock_samples(business_id,entity_id,location_id,subject,unit,authority,available,observed_at,known_at,coverage,source_ids,read_snapshot)
        select $1,$2,$3,product_id::text,'pcs','threadflo:fixture',5,clock_timestamp(),clock_timestamp(),'point',jsonb_build_array(id::text),pg_current_snapshot()::text
        from inventory_units where company_entity_id=$2 and product_id in (select md5('catalogue:'||i)::uuid from generate_series(1,$4::int) i)`,
        [business,entity,floor,catalog]);
      const sampleFootprint = Number((await client.query("select pg_total_relation_size('product_stock_samples') bytes")).rows[0].bytes);
      await client.query("select product_stock_policy_review($1,$2,$3,'branch','*',0,$4)", [business,entity,who,{monitoring:true}]);
      const runStarted=performance.now();
      const worker=spawn(process.execPath,["--import","tsx","scripts/product-stock-worker.ts","--schedule","--batches=1"],{
        stdio:["ignore","pipe","inherit"],env:{...process.env,THREADFLO_AGENT_PILOT_BUSINESS_ID:business,THREADFLO_PRODUCT_STOCK_PILOT:"1",THREADFLO_INTELLIGENCE_TEST_DATABASE_URL:`postgresql://postgres@127.0.0.1:${cluster.port}/threadflo_intelligence_redesign_test`,
          PRODUCT_STOCK_CANONICAL_DATABASE_URL:"",PRODUCT_STOCK_MONITOR_PAUSED:"0"},
      });
      let output="";
      worker.stdout.setEncoding("utf8").on("data",chunk=>{output+=chunk;});
      assert.equal((await once(worker,"close"))[0],0);
      const workerBatch=output.trim().split("\n").map(line=>JSON.parse(line)).at(-1);
      assert.ok(workerBatch.checked>0 && ["yield","complete"].includes(workerBatch.disposition),output);
      console.log(JSON.stringify({workerBatchScopes:workerBatch.checked,batchIncludingProcessStartupMs:Number((performance.now()-runStarted).toFixed(1)),
        recordedFixturePoints:catalog,sampleBytesIncludingIndexes:sampleFootprint,emptySampleTableBytes:emptySamples,
        incrementalBytesPerSyntheticPoint:Number(((sampleFootprint-emptySamples)/catalog).toFixed(1))}));
      console.log(JSON.stringify({scannedScopes:count,pageSize:100,wallMs:Number((performance.now()-entryStart).toFixed(1)),
        pageLatency:measure(pageTimes),runnerRssMiB:Math.round(process.memoryUsage().rss/1048576),
        scope:"catalogue discovery only, SQL plus loopback client"}));
    }
  } finally { await cluster.stop(); }
}
await execute("reviewed_v2");
await execute("v3");
