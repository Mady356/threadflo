import assert from "node:assert/strict";
import { createHash,randomUUID } from "node:crypto";
import { readFile,writeFile } from "node:fs/promises";
import { PLATFORM,migrationFiles,migrationText,startCluster } from "./security-pg17-harness";

// No hosted connection is accepted. Every write runs against a self-created loopback PostgreSQL 17 cluster.
// Exact production catalog definitions are public code/metadata, not merchant rows or a production data restore.
const MIGRATION="20261124064921_production_stock_security_remediation.sql";
const STOCK="public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)";
const VIEWS=["stock_by_location_view","product_current_status_view"];
const id=(n:number)=>`90000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const B=id(1),B2=id(2),G=id(3),G2=id(4),E=id(5),E_DENIED=id(6),E_OTHER=id(7),LOC=id(8),LOC_DENIED=id(9),LOC_OTHER=id(10),OWNER=id(11),EMPLOYEE=id(12),FOREIGN=id(13),P=id(20),P_DENIED=id(21),P_OTHER=id(22),SUPPLIER=id(23),WORKER=id(24);

type Catalog={source:string;projectRef:string;functions:{name:string;signature:string;definition:string;bodyMd5:string;anonExecute:boolean;authenticatedExecute:boolean}[];views:{name:string;definition:string}[];inventory:{remoteFilenamesChecked:number;targetVersionsChecked:number;versionCollision:boolean}};
async function main(){
 const cluster=await startCluster("threadflo_security_remediation_test");
 if(typeof cluster==="string"){console.log(`BLOCKED native PostgreSQL17 security: ${cluster}`);process.exitCode=2;return;}
 const c=cluster.client;
 const query=async(sql:string,values:unknown[]=[]) => (await c.query(sql,values)).rows;
 const one=async(sql:string,values:unknown[]=[]) => (await query(sql,values))[0];
 const rpc=async(name:string,values:unknown[]) => (await one(`select public.${name}(${values.map((_,index)=>`$${index+1}`).join(",")}) result`,values)).result;
 async function role<T>(name:string,actor:string|null,work:()=>Promise<T>){
  assert(["anon","authenticated","service_role"].includes(name));
  await c.query(`set role ${name}`);await c.query("select set_config('request.jwt.claim.sub',$1,false)",[actor||""]);
  try{return await work();}finally{await c.query("reset role");await c.query("select set_config('request.jwt.claim.sub','',false)");}
 }
 async function rowsSnapshot(){
  const names=(await query("select tablename from pg_tables where schemaname='public' order by tablename")) as {tablename:string}[];
  const out:Record<string,{count:string;sha256:string}>={};
  for(const {tablename} of names){const quoted='"'+tablename.replaceAll('"','""')+'"';const rows=await query(`select to_jsonb(t)::text body from public.${quoted} t order by to_jsonb(t)::text`);out[tablename]={count:String(rows.length),sha256:createHash("sha256").update(rows.map(row=>row.body).join("\n")).digest("hex")};}
  return out;
 }
 async function policies(){return query("select schemaname,tablename,policyname,roles,cmd,qual,with_check,permissive from pg_policies where schemaname='public' order by tablename,policyname");}
 async function functions(){return query("select p.oid::regprocedure::text signature,md5(p.prosrc) body,p.prosecdef,p.proconfig,p.provolatile from pg_proc p where p.pronamespace='public'::regnamespace order by signature");}
 async function access(){return one("select has_function_privilege('anon',$1,'EXECUTE') anon,has_function_privilege('authenticated',$1,'EXECUTE') authenticated,has_function_privilege('service_role',$1,'EXECUTE') service",[STOCK]);}
 async function delta(product=P,location=LOC,entity=E,amount=-1){return rpc("apply_stock_delta",[product,location,entity,amount,["in_stock"],"sold",null,null,null,null]);}
 async function expectClientRefused(){
  for(const name of ["anon","authenticated"]){
   const actor=name==="anon"?null:EMPLOYEE;
   const before=await rowsSnapshot();
   for(const [product,location,entity] of [[P,LOC,E],[P_DENIED,LOC_DENIED,E_DENIED],[P_OTHER,LOC_OTHER,E_OTHER]])
    await role(name,actor,()=>assert.rejects(delta(product,location,entity),error=>(error as {code:string}).code==="42501"));
   for(const view of VIEWS)await role(name,actor,()=>assert.rejects(c.query(`select * from public.${view}`),error=>(error as {code:string}).code==="42501"));
   assert.deepEqual(await rowsSnapshot(),before,`${name} refused calls never change quantity, documents, audit or idempotency rows`);
  }
 }
 const evidence:{[key:string]:unknown}={testedAt:new Date().toISOString(),baseCommit:"8a84da0cf467e9940937805f78420a1aab0f3da0",command:"PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH npm run test:security:stock-db",environment:"Self-created disposable local PostgreSQL17; synthetic tenants and records; no Supabase JWT/HTTP claim",hostedMutation:false,merchantRowsRead:false};
 try{
  await c.query(PLATFORM);
  assert.match((await one("show server_version")).server_version,/^17\./);
  const files=await migrationFiles();for(const file of files)await c.query(await migrationText(file));
  const catalog=JSON.parse(await readFile("docs/security/evidence/production-stock-catalog.json","utf8")) as Catalog;
  assert.equal(catalog.projectRef,"hedaspnaeqwekzdeuukd");assert.equal(catalog.inventory.versionCollision,false);
  const stock=catalog.functions.find(fn=>fn.name==="apply_stock_delta")!;
  await c.query(stock.definition);
  assert.equal((await one("select md5(prosrc) hash from pg_proc where oid=$1::regprocedure",[STOCK])).hash,stock.bodyMd5);
  // Reconstruct only observed target ACL exposure; stock business logic and view definitions are exact catalog copies.
  await c.query(`grant execute on function ${STOCK} to anon,authenticated;`);
  for(const view of catalog.views){assert(VIEWS.includes(view.name));await c.query(`create or replace view public.${view.name} as ${view.definition}`);await c.query(`alter view public.${view.name} reset(security_invoker); grant all on public.${view.name} to anon,authenticated,service_role;`);}
  // Synthetic businesses, three branches (one explicitly denied), aggregate stock and a nonretail production path.
  await c.query("insert into auth.users(id,email) select v,v::text||'@security-fixture.invalid' from unnest($1::uuid[]) v",[[OWNER,EMPLOYEE,FOREIGN]]);
  await c.query("insert into businesses(id,name) values($1,'Security fixture A'),($2,'Security fixture B')",[B,B2]);
  await c.query("insert into business_groups(id,name,auth_business_id) values($1,'Fixture group A',$3),($2,'Fixture group B',$4)",[G,G2,B,B2]);
  await c.query("insert into user_profiles(user_id,business_id,full_name,role) values($1,$4,'Fixture owner','owner'),($2,$4,'Fixture employee','production'),($3,$5,'Foreign fixture owner','owner')",[OWNER,EMPLOYEE,FOREIGN,B,B2]);
  await c.query("insert into users(id,name,role) values($1,'Fixture owner','owner'),($2,'Fixture employee','production_manager'),($3,'Foreign owner','owner')",[OWNER,EMPLOYEE,FOREIGN]);
  await c.query("insert into company_entities(id,name,business_group_id) values($1,'Allowed branch',$4),($2,'Denied branch',$4),($3,'Other business branch',$5)",[E,E_DENIED,E_OTHER,G,G2]);
  await c.query("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Allowed stock',$4,$7),($2,'Denied stock',$5,$7),($3,'Foreign stock',$6,$8)",[LOC,LOC_DENIED,LOC_OTHER,E,E_DENIED,E_OTHER,G,G2]);
  await c.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,'{\"view\":true}'),($1,$3,'{\"view\":false}')",[EMPLOYEE,E,E_DENIED]);
  await c.query("insert into products(id,sku,title,status,business_group_id,current_entity_id,current_location_id,category) values($1,'SEC-A','Allowed fixture product','active',$4,$6,$9,'fabric'),($2,'SEC-D','Denied branch product','active',$4,$7,$10,'fabric'),($3,'SEC-B','Foreign fixture product','active',$5,$8,$11,'fabric')",[P,P_DENIED,P_OTHER,G,G2,E,E_DENIED,E_OTHER,LOC,LOC_DENIED,LOC_OTHER]);
  await c.query("insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,metadata) values($1,$2,$3,$4,20,'in_stock','{\"unit\":\"mtr\"}'),($5,$6,$7,$8,20,'in_stock','{\"unit\":\"mtr\"}'),($9,$10,$11,$12,20,'in_stock','{\"unit\":\"mtr\"}')",[id(30),P,E,LOC,id(31),P_DENIED,E_DENIED,LOC_DENIED,id(32),P_OTHER,E_OTHER,LOC_OTHER]);
  await c.query("insert into external_parties(id,name,party_type,business_group_id) values($1,'Fixture supplier','supplier',$3),($2,'Fixture worker','karigar',$3)",[SUPPLIER,WORKER,G]);
  const rowProofBefore=await rowsSnapshot();
  const observed=await access();assert.deepEqual(observed,{anon:true,authenticated:true,service:true});
  for(const view of VIEWS){
   const anonView=await role("anon",null,()=>query(`select ${view==="stock_by_location_view"?"company_entity_id":"current_entity_id"} as company_entity_id from ${view}`));
   assert(anonView.some(row=>row.company_entity_id===E_OTHER));assert(anonView.some(row=>row.company_entity_id===E_DENIED));
  }
  const underlying=await role("authenticated",EMPLOYEE,()=>query("select id from products"));assert(!underlying.some(row=>row.id===P_OTHER),"Underlying business RLS already excludes other tenant");
  // Before proof runs only on fixtures and rolls back. It establishes successful unauthorized mutation, not just an ACL advisory.
  for(const name of ["anon","authenticated"]){
   await c.query("begin");
   const beforeQuantity=Number((await one("select quantity from inventory_units where id=$1",[id(32)])).quantity);
   await role(name,name==="anon"?null:EMPLOYEE,()=>delta(P_OTHER,LOC_OTHER,E_OTHER,-1));
   assert.equal(Number((await one("select quantity from inventory_units where id=$1",[id(32)])).quantity),beforeQuantity-1);
   await c.query("rollback");assert.deepEqual(await rowsSnapshot(),rowProofBefore);
  }
  evidence.before={clientExecute:observed,anonymousViewsExposeForeignBusinessAndDeniedBranch:true,successfulFixtureOnlyCrossTenantDebit:true,rollbackPreservesAllRows:true,stockBodyMd5:stock.bodyMd5};
  console.log("PASS BEFORE: exact captured production function permits fixture-only anonymous/authenticated cross-business debit; owner-rights views reveal foreign/denied branches; every proof rolled back");

  const beforeFunctions=await functions(),beforePolicies=await policies();
  const beforeTables=await query("select relname,relrowsecurity,relforcerowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r' order by relname");
  const beforeAcls=await query("select oid::regclass::text name,relacl::text acl from pg_class where relnamespace='public'::regnamespace and relkind in ('r','v','S') order by name");
  const migration=await readFile(`supabase/migrations/${MIGRATION}`,"utf8");await c.query(migration);
  assert.deepEqual(await functions(),beforeFunctions,"All function bodies/security modes/search paths remain byte-identical");
  assert.deepEqual(await policies(),beforePolicies,"No policy is weakened, replaced or removed");
  assert.deepEqual(await query("select relname,relrowsecurity,relforcerowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r' order by relname"),beforeTables);
  assert.deepEqual(await rowsSnapshot(),rowProofBefore,"Security DDL never rewrites existing business rows");
  const afterAcls=await query("select oid::regclass::text name,relacl::text acl from pg_class where relnamespace='public'::regnamespace and relkind in ('r','v','S') order by name");
  assert.deepEqual(afterAcls.filter(row=>!VIEWS.includes(row.name)),beforeAcls.filter(row=>!VIEWS.includes(row.name)),"No unrelated table/view/sequence ACL changes");
  assert.deepEqual(await access(),{anon:false,authenticated:false,service:true});
  for(const view of VIEWS){const result=await one("select reloptions from pg_class where oid=$1::regclass",[`public.${view}`]);assert(result.reloptions.includes("security_invoker=true"));}
  await expectClientRefused();
  // Service reads still succeed, while existing RLS helper grants are retained.
  for(const view of VIEWS)assert((await role("service_role",null,()=>query(`select * from public.${view}`))).length>0);
  assert.equal((await one("select has_function_privilege('authenticated','public.current_business_group_ids()','EXECUTE') ok")).ok,true);
  const afterUnderlying=await role("authenticated",EMPLOYEE,()=>query("select id from products"));assert.deepEqual(afterUnderlying,underlying);
  // Existing server branch authorization is a separate layer from group-level table RLS. Exercise its actual source on this disposable database.
  process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL=`postgres://postgres@127.0.0.1:${cluster.port}/threadflo_security_remediation_test`;
  const {productionAccess,closeProductionDB}=await import("../lib/server/production-workspace");
  try{
   const employee={userId:EMPLOYEE,businessId:B,businessGroupId:G,role:"production" as const,isDemo:true};
   await productionAccess(employee,E);
   await assert.rejects(productionAccess(employee,E_DENIED),error=>(error as {status:number}).status===403);
   await assert.rejects(productionAccess(employee,E_OTHER),error=>(error as {status:number}).status===403);
   await assert.rejects(productionAccess({...employee,userId:FOREIGN,businessId:B2,businessGroupId:G2,role:"owner"},E),error=>(error as {status:number}).status===403);
  }finally{await closeProductionDB();delete process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL;}
  console.log("PASS AFTER: anonymous/authenticated direct stock/view access denied; scoped service reads and actual server branch authorization preserved; all existing rows, function bodies, RLS policies and unrelated ACLs unchanged");

  // Required legitimate calls retain the original SECURITY DEFINER -> stock owner execution path.
  await role("service_role",null,()=>delta(P,LOC,E,2));
  const purchase=await role("service_role",null,()=>rpc("commit_purchase_inward",[G,OWNER,E,SUPPLIER,"SECURITY-FIXTURE-PURCHASE","2026-11-24",30,0,30,true,JSON.stringify([{product_id:P,location_id:LOC,quantity:3,rate:10,unit:"mtr",line_total:30}])]));assert(purchase.purchaseId);
  const job=await role("service_role",null,()=>rpc("commit_job_issue",[G,OWNER,P,LOC,LOC,E,1,"embroidery",WORKER,"SECURITY-FIXTURE-JOB","Synthetic security compatibility test","2026-11-25","Fixture only",null,null,10]));assert(job.jobId);
  const sale=await role("service_role",null,()=>rpc("commit_sale",[G,OWNER,E,"Fixture customer","SECURITY-FIXTURE-SALE","2026-11-24",10,true,JSON.stringify([{product_id:P,location_id:LOC,quantity:1,rate:10,line_total:10}])]));assert(sale.saleId);
  const invalidBefore=await rowsSnapshot();
  await role("service_role",null,()=>assert.rejects(delta(P,LOC,E,-9999),/insufficient_stock/));
  await role("service_role",null,()=>assert.rejects(rpc("commit_sale",[G,OWNER,E,"Fixture customer","SECURITY-INVALID","2026-11-24",9999,true,JSON.stringify([{product_id:P,location_id:LOC,quantity:1,rate:10,line_total:10},{product_id:P,location_id:LOC,quantity:9999,rate:10,line_total:99990}])]),/insufficient_stock/));
  await role("service_role",null,()=>assert.rejects(rpc("commit_purchase_inward",[G,OWNER,E,SUPPLIER,"SECURITY-INVALID-PURCHASE","2026-11-24",10,0,10,true,JSON.stringify([{product_id:P_OTHER,location_id:LOC_OTHER,quantity:1,rate:10,unit:"mtr",line_total:10}])]),/product_outside_business/));
  assert.deepEqual(await rowsSnapshot(),invalidBefore,"Partial stock debits and documents/audit roll back on invalid commands");
  // Existing transactional Production idempotency: once, exact replay, changed body refused with every row unchanged.
  const stockRow=await one("select * from inventory_units where id=$1",[id(30)]),op=randomUUID();
  const effect={event:{action:"security_fixture_adjustment"},job:null,stocks:[{before:stockRow,after:{...stockRow,quantity:Number(stockRow.quantity)-1}}],movements:[]};
  const commitArgs=[B,G,OWNER,E,randomUUID(),0,op,"security-fixture-hash",JSON.stringify(effect)];
  const committed=await role("service_role",null,()=>rpc("commit_production_workspace",commitArgs));
  const committedRows=await rowsSnapshot();assert.deepEqual(await role("service_role",null,()=>rpc("commit_production_workspace",commitArgs)),committed);assert.deepEqual(await rowsSnapshot(),committedRows);
  const changed=[...commitArgs];changed[7]="changed-fixture-hash";await role("service_role",null,()=>assert.rejects(rpc("commit_production_workspace",changed),/operation_payload_changed/));assert.deepEqual(await rowsSnapshot(),committedRows);
  console.log("PASS legitimate service stock, real Purchase/Production/Sales SQL, atomic invalid multi-line rollback, exact Production idempotency replay and changed-payload refusal");

  // New object defaults no longer recreate the exposure. Explicit existing RLS helper access remains intact.
  await c.query("create table public.security_future_table(id integer);create sequence public.security_future_sequence;create function public.security_future_function() returns integer language sql security definer as $$select 1$$;create view public.security_future_view as select * from public.security_future_table;");
  for(const name of ["anon","authenticated"]){
   assert.equal((await one("select has_function_privilege($1,'public.security_future_function()','EXECUTE') ok",[name])).ok,false);
   for(const target of ["security_future_table","security_future_view"])assert.equal((await one("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') ok",[name,`public.${target}`])).ok,false);
   assert.equal((await one("select has_sequence_privilege($1,'public.security_future_sequence','USAGE,SELECT,UPDATE') ok",[name])).ok,false);
  }
  assert.equal((await one("select has_function_privilege('service_role','public.security_future_function()','EXECUTE') ok")).ok,true);
  assert.equal((await one("select has_table_privilege('service_role','public.security_future_table','SELECT,INSERT,UPDATE,DELETE') ok")).ok,true);
  const probesBefore=await rowsSnapshot();await c.query(migration);assert.deepEqual(await rowsSnapshot(),probesBefore,"Security DDL is safely replayable and does not rewrite rows");

  // Mutation tests prove that the negative security checks detect removal of each guard.
  const beforeMutations=await rowsSnapshot();
  await c.query("begin");
  await c.query(`grant execute on function ${STOCK} to anon`);
  await assert.rejects(expectClientRefused(),/Missing expected rejection|permission|deep-equal|AssertionError/);
  await c.query("rollback");assert.deepEqual(await rowsSnapshot(),beforeMutations,"Stock guard-removal proof rolls back its deliberate fixture mutation");
  await c.query("begin");
  await c.query("grant select on stock_by_location_view to authenticated");
  await assert.rejects(role("authenticated",EMPLOYEE,()=>assert.rejects(c.query("select * from stock_by_location_view"))),/Missing expected rejection/);
  // With an accidental SELECT grant, invoker mode independently enforces existing tenant RLS.
  const invokerRows=await role("authenticated",EMPLOYEE,()=>query("select company_entity_id from stock_by_location_view"));assert(!invokerRows.some(row=>row.company_entity_id===E_OTHER));
  await c.query("alter view stock_by_location_view reset(security_invoker)");
  const ownerRows=await role("authenticated",EMPLOYEE,()=>query("select company_entity_id from stock_by_location_view"));assert(ownerRows.some(row=>row.company_entity_id===E_OTHER));
  await assert.rejects(async()=>assert(!ownerRows.some(row=>row.company_entity_id===E_OTHER)),/AssertionError/);
  await c.query("rollback");await expectClientRefused();assert.deepEqual(await rowsSnapshot(),beforeMutations,"View guard-removal proofs leave all business and audit rows untouched");
  evidence.after={nativePostgresql:(await one("show server_version")).server_version,numberedBaseMigrations:files.length,targetStockBodyMd5Preserved:stock.bodyMd5,allPublicTablesRowHashed:Object.keys(rowProofBefore).length,policiesPreserved:beforePolicies.length,functionsPreserved:beforeFunctions.length,clientExecute:await access(),viewsInvoker:true,viewClientSelect:false,purchaseProductionSalesSql:"PASS",productionIdempotency:"PASS",invalidOperationsAtomic:"PASS",actualServerBranchScope:"PASS",futurePostgresObjectDefaults:"PASS",supabaseAdminDefaults:"UNMODIFIED; separate platform-owner review required",negativeMutationChecks:["stock EXECUTE restored -> denial test fails","view SELECT restored -> direct-access refusal fails","invoker removed with accidental SELECT -> cross-tenant assertion fails"],isolatedPostgREST:"BLOCKED: no authorized isolated Supabase endpoint supplied; native role checks are not hosted JWT acceptance",hostedApplied:false};
  await writeFile("docs/security/evidence/native-stock-security-results.json",JSON.stringify(evidence,null,2)+"\n");
  console.log(`PASS native PostgreSQL17 security remediation: ${files.length} main migrations, ${Object.keys(rowProofBefore).length} complete public-table row hashes, ${beforePolicies.length} unchanged policies, ${beforeFunctions.length} unchanged function definitions; three guard-removal checks detect regressions. Hosted remediation NOT RUN.`);
 }finally{await cluster.stop();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
