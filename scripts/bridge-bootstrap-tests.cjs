// Real service bootstrap/report lifecycle with the actual snapshot SQL in
// disposable PostgreSQL. No credentials, network calls, or accounting writes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { PGlite } = require("@electric-sql/pglite");
const root = path.join(__dirname, ".bridge-test-build");
const resolve = Module._resolveFilename, load = Module._load;
let rpc;
Module._resolveFilename = function(request, parent, ...rest) {
  return resolve.call(this, request.startsWith("@/") ? path.join(root, request.slice(2)) : request, parent, ...rest);
};
Module._load = function(request, parent, ...rest) {
  if (request === "@/lib/supabase/admin") return {
    hasSupabaseAdminClient: () => false,
    createSupabaseAdminClient: () => ({ rpc: (...args) => rpc(...args) }),
  };
  return load.call(this, request, parent, ...rest);
};
const svc = require(path.join(root, "lib/bridge/service.js"));
const { MemoryBridgeStore, setBridgeStore } = require(path.join(root, "lib/bridge/store.js"));
const db = new PGlite();
const store = new MemoryBridgeStore();
setBridgeStore(store);
const business = "10000000-0000-4000-8000-000000000001";
const user = "10000000-0000-4000-8000-000000000002";
const ctx = { businessId: business, userId: user, userName: "Fixture", businessName: "Fixture", role: "owner", canManage: true, canOperate: true };
const empty = '<ENVELOPE><BODY><DATA><COLLECTION></COLLECTION></DATA></BODY></ENVELOPE>';
(async () => {
  try {
    await db.exec(`create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
      create role authenticated; create role anon; create role service_role;
      create table businesses(id uuid primary key, name text);
      create table user_profiles(id uuid primary key, user_id uuid, business_id uuid, role text);
      create table inventory_locations(id uuid primary key, name text);
      insert into businesses values('${business}','Fixture'); insert into auth.users values('${user}');`);
    for (const name of ["053_threadflo_bridge.sql", "058_bridge_identity_baseline.sql"]) {
      await db.exec(fs.readFileSync(path.join(__dirname, "../supabase/migrations", name), "utf8"));
    }
    const {code} = await svc.createPairingCode(ctx, {});
    const paired = await svc.pairDevice({code, name:"Fixture", os:"windows", capabilities:["erp_local_http"]}, null);
    const device = await svc.authenticateDevice(`Bearer ${paired.accessToken}`);
    await db.query("insert into bridge_devices(id,business_id,name,secret_hash) values($1,$2,'Fixture','unused')", [device.id,business]);
    const c = await svc.createErpConnection(ctx, {provider:"tally",deviceId:device.id,config:{company:"Fixture",companyGuid:"fixture-guid"}});
    // Reproduce the first-connect allowlist race, without changing the selected GUID.
    const initial = (await svc.poll(device,{waitSeconds:0})).syncJobs[0];
    await svc.reportSyncJob(device,initial.id,{attempt:initial.attempt,result:{ok:false,code:"not_permitted"}});
    let failStorage = false, stored = 0;
    rpc = async (name, args) => {
      assert.equal(name,"bridge_stage_source_records");
      const [connection] = await store.select("erp_connections",{business_id:business,id:c.id});
      const [job] = await store.select("sync_jobs",{business_id:business,id:args.p_job});
      // Persist the service's current rows at the RPC boundary. This deliberately
      // uses the learned config, never a hand-written verified fixture.
      await db.query(`insert into erp_connections(id,business_id,provider,display_name,device_id,connection_mode,config)
        values($1,$2,'tally','Fixture',$3,'bridge_local_http',$4)
        on conflict(id) do update set config=excluded.config`,[c.id,business,device.id,connection.config]);
      await db.query(`insert into sync_jobs(id,business_id,connection_id,device_id,category,operation,direction,title,status,connection_scope)
        values($1,$2,$3,$4,'erp',$5,'pull','Fixture','running',$6) on conflict(id) do nothing`,
        [job.id,business,c.id,device.id,job.operation,job.connection_scope]);
      if(failStorage) return {error:{message:"fixture storage unavailable"}};
      try {
        const result=await db.query("select bridge_stage_source_records($1,$2,$3,$4,$5)",[args.p_business,args.p_job,args.p_scope,args.p_kind,JSON.stringify(args.p_records)]);
        stored++;
        return {data:result.rows[0],error:null};
      } catch(error) { return {error}; }
    };
    Object.defineProperty(store,"kind",{value:"supabase"});
    const {jobIds} = await svc.readTallyMasterSnapshot(ctx,c.id);
    assert.equal(jobIds.length,1);
    const health=(await svc.poll(device,{waitSeconds:0})).syncJobs[0];
    const healthResult={ok:true,body:'<ENVELOPE><COMPANY NAME="Fixture"><GUID>fixture-guid</GUID></COMPANY></ENVELOPE>'};
    await svc.reportSyncJob(device,health.id,{attempt:health.attempt,result:healthResult});
    const reads=(await svc.poll(device,{waitSeconds:0})).syncJobs;
    assert.equal(reads.length,4);
    for(const job of reads) {
      const body = job.operation === "get_ledgers" ? empty : job.operation === "get_customers"
        ? '<ENVELOPE><BODY><DATA><COLLECTION ISMSTDEPTYPE="Yes"><LEDGER NAME="Fixture Customer" RESERVEDNAME=""><GUID TYPE="String">customer-guid</GUID><ALTERID TYPE="Number"> 1</ALTERID><LANGUAGENAME.LIST><NAME.LIST TYPE="String"><NAME>Fixture Customer</NAME></NAME.LIST></LANGUAGENAME.LIST></LEDGER></COLLECTION></DATA></BODY></ENVELOPE>'
        : job.operation === "get_suppliers"
          ? '<ENVELOPE><BODY><DATA><COLLECTION><LEDGER NAME="Fixture Supplier"><GUID TYPE="String">supplier-guid</GUID><ALTERID TYPE="Number"> 2</ALTERID></LEDGER></COLLECTION></DATA></BODY></ENVELOPE>'
          : '<ENVELOPE><BODY><DATA><COLLECTION><STOCKITEM NAME="Fixture Item"><GUID TYPE="String">item-guid</GUID><ALTERID TYPE="Number"> 3</ALTERID><BASEUNITS TYPE="String">pcs</BASEUNITS></STOCKITEM></COLLECTION></DATA></BODY></ENVELOPE>';
      await svc.reportSyncJob(device,job.id,{attempt:job.attempt,result:{ok:true,body}});
      assert.equal((await store.select("sync_jobs",{business_id:business,id:job.id}))[0].status,"completed");
    }
    assert.equal(stored,3);
    const snapshots=(await db.query("select kind,record_ids from bridge_source_snapshots order by kind")).rows;
    assert.deepEqual(snapshots.map(r=>r.kind),["customer","product","supplier"]);
    assert.deepEqual(snapshots.map(r=>r.record_ids.length),[1,1,1]);
    assert.deepEqual((await db.query("select source_id from bridge_source_records order by source_id")).rows.map(r=>r.source_id),["customer-guid","item-guid","supplier-guid"]);
    assert.equal((await svc.reportSyncJob(device,health.id,{attempt:health.attempt,result:healthResult})).accepted,false);
    assert.equal((await svc.poll(device,{waitSeconds:0})).syncJobs.length,0);
    // Exercise desktop review payloads through the service and the real SQL
    // guard. Keep the database's reason, tenant and immutability checks intact.
    const {reviewIdentity}=require(path.join(root,"lib/bridge/identity-review.js"));
    const stageRpc=rpc;
    const canonical="20000000-0000-4000-8000-000000000001";
    const other="20000000-0000-4000-8000-000000000002";
    await db.exec(`create table business_groups(id uuid primary key,auth_business_id uuid);
      create table external_parties(id uuid primary key,business_group_id uuid,party_type text);
      create table products(id uuid primary key,business_group_id uuid);
      create table customers(id uuid primary key,business_group_id uuid);
      insert into user_profiles values('${user}','${user}','${business}','owner');
      insert into business_groups values('${business}','${business}');
      insert into external_parties values('${canonical}','${business}','supplier');`);
    const sources=(await db.query("select * from bridge_source_records")).rows;
    for(const row of sources) await store.insert("bridge_source_records",row);
    const supplier=sources.find(r=>r.kind==="supplier");
    const product=sources.find(r=>r.kind==="product");
    const customer=sources.find(r=>r.kind==="customer");
    let reviewCalls=0;
    rpc=async(name,args)=>{
      reviewCalls++;
      try {
        const result=name==="bridge_review_source_record"
          ? await db.query("select bridge_review_source_record($1,$2,$3,$4,$5,$6,$7) as result",[args.p_business,args.p_record,args.p_actor,args.p_decision,args.p_canonical,args.p_note,args.p_scope])
          : await db.query("select bridge_approve_identity_baseline($1,$2,$3,$4) as result",[args.p_business,args.p_connection,args.p_actor,args.p_scope]);
        return {data:result.rows[0].result,error:null};
      } catch(error) {return {error};}
    };
    const linked={action:"review",confirm:true,recordId:supplier.id,decision:"linked",canonicalId:canonical};
    for(const note of [undefined,"", "  "," x ","x".repeat(1001),{reason:"not a string"}]) {
      await assert.rejects(reviewIdentity(ctx,c.id,{...linked,note}),/reason between 3 and 1000 characters/);
    }
    assert.equal(reviewCalls,0,"invalid reasons must fail before the RPC");
    await assert.rejects(reviewIdentity(ctx,c.id,{...linked,note:"Verified fixture",canonicalId:""}),/Choose the verified existing/);
    await assert.rejects(reviewIdentity(ctx,c.id,{...linked,note:"Verified fixture",canonicalId:other}),/unavailable in this business/);
    assert.deepEqual(await reviewIdentity(ctx,c.id,{...linked,note:"  Verified controlled supplier  "}),{status:"linked"});
    assert.deepEqual(await reviewIdentity(ctx,c.id,{...linked,note:"Verified controlled supplier"}),{status:"already_reviewed"});
    await assert.rejects(reviewIdentity(ctx,c.id,{...linked,note:"Different supplier",canonicalId:other}),/already has an approved decision/);
    assert.deepEqual(await reviewIdentity(ctx,c.id,{action:"review",confirm:true,recordId:product.id,decision:"excluded",note:"Not in the reviewed test scope"}),{status:"excluded"});
    await assert.rejects(reviewIdentity(ctx,c.id,{action:"approve_baseline",confirm:true}),/Review all pending/);
    await db.query("update bridge_source_snapshots set record_ids='{}' where kind='customer'");
    await assert.rejects(reviewIdentity(ctx,c.id,{action:"review",confirm:true,recordId:customer.id,decision:"excluded",note:"Superseded fixture"}),/newer Tally master snapshot/);
    const savedReview=(await db.query("select decision,canonical_id,review_note from bridge_source_records where id=$1",[supplier.id])).rows[0];
    assert.deepEqual(savedReview,{decision:"linked",canonical_id:canonical,review_note:"Verified controlled supplier"});
    assert.equal((await db.query("select count(*)::int as count from bridge_events where kind='source_identity_reviewed'")).rows[0].count,2);
    rpc=async()=>({error:{message:"private database detail"}});
    await assert.rejects(reviewIdentity(ctx,c.id,{...linked,note:"Verified fixture"}),error=>/Identity review could not be confirmed/.test(error.message)&&!error.message.includes("private database detail"));
    // New guided setup RPCs run against PostgreSQL with the same tenant guards.
    await db.exec(`create table company_entities(id uuid primary key,business_group_id uuid);
      alter table customers add column name text,add column notes text,add column metadata jsonb;
      alter table external_parties add column name text,add column gstin text,add column notes text,add column metadata jsonb;
      alter table products add column title text,add column product_type text,add column status text,add column origin_entity_id uuid,add column current_entity_id uuid,add column source_type text,add column created_by uuid,add column metadata jsonb;
      insert into company_entities values('${business}','${business}');`);
    await db.exec(fs.readFileSync(path.join(__dirname,"../supabase/migrations/070_bridge_guided_setup.sql"),"utf8"));
    const scope=customer.connection_scope;
    await db.query("update bridge_source_snapshots set record_ids=array[$1::uuid] where kind='customer'",[customer.id]);
    const create=async(actor=user,entity=business)=>db.query("select bridge_create_reviewed_identity($1,$2,$3,$4,$5,$6,$7) as result",[business,c.id,actor,scope,customer.id,"Verified new customer",entity]);
    await assert.rejects(create(other),/identity_review_not_authorised/);
    await assert.rejects(create(user,other),/store_outside_business/);
    const created=(await create()).rows[0].result;
    assert.deepEqual((await create()).rows[0].result,created,"replayed creation returns the same identity");
    // Accept deployments where these helpers were provisioned before the
    // migration was recorded, without replacing masters or review decisions.
    await db.exec(fs.readFileSync(path.join(__dirname,"../supabase/migrations/070_bridge_guided_setup.sql"),"utf8"));
    assert.deepEqual((await create()).rows[0].result,created,"migration reapplication preserves the reviewed identity");
    assert.equal((await db.query("select count(*)::int n from customers")).rows[0].n,1);
    assert.equal((await db.query("select canonical_id from bridge_source_records where id=$1",[customer.id])).rows[0].canonical_id,created.id);
    const newVersion=(await db.query(`insert into bridge_source_records(business_id,connection_id,connection_scope,kind,source_id,source_version,evidence,job_id)
      select business_id,connection_id,connection_scope,kind,source_id,'999',evidence,job_id from bridge_source_records where id=$1 returning id`,[supplier.id])).rows[0].id;
    await db.query("update bridge_source_snapshots set record_ids=array[$1::uuid] where kind='supplier'",[newVersion]);
    await db.query("select bridge_reuse_identity_links($1,$2,$3,$4)",[business,c.id,user,scope]);
    assert.equal((await db.query("select canonical_id from bridge_source_records where id=$1",[newVersion])).rows[0].canonical_id,canonical);
    await assert.rejects(db.query("select bridge_reuse_identity_links($1,$2,$3,$4)",[business,c.id,other,scope]),/identity_review_not_authorised/);
    console.log("Guided setup SQL passed: atomic creation, replay safety, tenant/store rejection and unchanged approved identity reuse");
    rpc=stageRpc;
    console.log("Identity review service-to-SQL reason, link, exclusion, replay and rejection tests passed");
    // A real RPC rejection must end the job and expose a diagnostic, not leave
    // a successful-looking Running job eligible for lease-expiry rereads.
    failStorage=true;
    await svc.readTallyMasterSnapshot(ctx,c.id);
    for(const job of (await svc.poll(device,{waitSeconds:0})).syncJobs) {
      if(job.operation==="get_ledgers") {await svc.reportSyncJob(device,job.id,{attempt:job.attempt,result:{ok:true,body:empty}});continue;}
      assert.deepEqual(await svc.reportSyncJob(device,job.id,{attempt:job.attempt,result:{ok:true,body:empty}}),{accepted:true,status:"failed"});
      const [saved]=await store.select("sync_jobs",{business_id:business,id:job.id});
      assert.equal(saved.error_code,"source_snapshot_failed");
      assert.equal(saved.lease_expires_at,null);
    }
    console.log("Bridge bootstrap service-to-SQL tests passed");
  } finally { await db.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
