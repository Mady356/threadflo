import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { productionLocalDB, closeProductionDB, productionAccess, productionWorkerPage, productionHomePage, productionCommand, productionJobDetail } from '../lib/server/production-workspace';
import { blankJob, charges, payable } from '../lib/production/workspace';
import { workerWorkTypes, workerProcess } from '../lib/production/workers';
import type { OperationalActor } from '../lib/server/operational/authz';
const actor: OperationalActor={userId:'00000000-0000-4000-8000-000000000001',businessId:'00000000-0000-4000-8000-000000000002',businessGroupId:'00000000-0000-4000-8000-000000000003',role:'owner',isDemo:true};
const entity='00000000-0000-4000-8000-000000000004';
async function main(){
 const db=productionLocalDB();assert(db,'Explicit isolated database required');
 assert.match((await db.query('select current_database() name')).rows[0].name,/^threadflo_production_isolated_/);
 await db.query(await readFile('supabase/migrations/080_production_worker_directory.sql','utf8'));
 const worker=randomUUID(), idle=randomUUID();
 await db.query("insert into external_parties(id,name,party_type,business_group_id,metadata) values($1,'Fixture multi-skilled workshop','karigar',$3,$4),($2,'Fixture idle workshop','jobber',$3,'{}')",[worker,idle,actor.businessGroupId,{workTypes:['Embroidery','Stitching'],defaultWorkType:'Embroidery'}]);
 assert.deepEqual(workerWorkTypes({id:worker,name:'x',party_type:'karigar',metadata:{workTypes:['Embroidery','Stitching'],defaultWorkType:'Embroidery'}}),['Embroidery','Stitching']);
 assert.equal(workerProcess({id:worker,name:'x',party_type:'karigar',metadata:{workTypes:['Embroidery','Stitching']}},'Stitching'),'Stitching');
 const access=await productionAccess(actor,entity);
 const input={worker:'',workType:'All',filter:'Active',query:'',offset:0,limit:20};
 const first=await productionWorkerPage(actor,entity,input,access);assert(first.directoryAvailable);assert(first.directoryWorkers.some((w:any)=>w.id===idle),'Idle workers remain visible');
 // Migration 088 gives the actor-scoped RPC its own body. Remove the actual
 // service entry point to test rolling-deployment fallback; renaming its older
 // predecessor leaves the actor RPC callable and does not simulate an outage.
 await db.query('alter function production_worker_page_for_actor(uuid,uuid,uuid,uuid,uuid,text,text,text,integer,integer,date) rename to production_worker_page_for_actor_pending_fixture');
 try { const fallback=await productionWorkerPage(actor,entity,{...input,filter:'Completed'},access);assert.equal(fallback.directoryAvailable,false);assert(fallback.jobs.some((j:any)=>j.status==='completed')); }
 finally { await db.query('alter function production_worker_page_for_actor_pending_fixture(uuid,uuid,uuid,uuid,uuid,text,text,text,integer,integer,date) rename to production_worker_page_for_actor'); }
 const inventoryUser=randomUUID();await db.query("insert into users(id,name,role) values($1,'Inventory fixture operator','owner')",[inventoryUser]);await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)",[inventoryUser,entity,{view:true,godown_transfer:true}]);
 const inventory=await productionHomePage({...actor,userId:inventoryUser,role:'inventory'},entity,{filter:'Active',query:'',offset:0,limit:20});assert.equal(inventory.jobs.length,0);assert(inventory.locations.length>0);assert.equal(inventory.permissions.issue,false);
 const draftIds:string[]=[];
 for(let i=0;i<23;i++){const job=blankJob(randomUUID(),entity,new Date().toISOString());job.worker=worker;job.process='Stitching';const saved=await productionCommand(actor,entity,{id:job.id,operationId:randomUUID(),revision:0,action:'save',document:job,payload:{}});draftIds.push(saved.job.id);}
 const draftPage=await productionWorkerPage(actor,entity,{...input,worker,filter:'Drafts'},access);assert.equal(draftPage.jobs.length,20);assert.equal(draftPage.nextCursor,'20');
 const draftNext=await productionWorkerPage(actor,entity,{...input,worker,filter:'Drafts',offset:20},access);assert.equal(draftNext.jobs.length,3);assert.equal(draftNext.nextCursor,null);assert.equal(new Set([...draftPage.jobs,...draftNext.jobs].map((j:any)=>j.id)).size,23);
 const before=JSON.stringify((await db.query('select id,quantity,status,metadata,barcode,sku from inventory_units order by id')).rows);
 const types=await productionWorkerPage(actor,entity,{...input,workType:'Stitching'},access);assert.equal(types.directoryWorkers.filter((w:any)=>w.id===worker).length,1);assert(!types.directoryWorkers.some((w:any)=>w.id===idle));
 const name=await productionWorkerPage(actor,entity,{...input,query:'multi-skilled',workType:'Embroidery'},access);assert(name.directoryWorkers.some((w:any)=>w.id===worker));
 const current=(await db.query("select workspace from production_jobs where workspace is not null and status='active' limit 1")).rows[0].workspace;
 const exact=await productionWorkerPage(actor,entity,{...input,query:current.reference,workType:'nonmatching type'},access);assert(exact.jobs.some((j:any)=>j.id===current.id),'Exact reference crosses type filters');
 const profile=await productionWorkerPage(actor,entity,{...input,worker:current.worker},access);
 const count=(await db.query("select count(*) from production_jobs where business_group_id=$1 and company_entity_id=$2 and assigned_party_id=$3 and (status='active' or (status='completed' and workspace->>'receiptMode'='single' and coalesce(workspace->>'finalizedAt','')=''))",[actor.businessGroupId,entity,current.worker])).rows[0].count;
 assert.equal(Number(profile.directoryWorkers[0].activeCount),Number(count));
 const accountJobs=(await db.query("select workspace from production_jobs where business_group_id=$1 and company_entity_id=$2 and assigned_party_id=$3 and status not in('draft','discarded')",[actor.businessGroupId,entity,current.worker])).rows.map(r=>r.workspace);
 assert.equal(Number(profile.account.recognised),accountJobs.reduce((sum,j)=>sum+(charges(j)||0),0));
 assert.equal(Number(profile.account.due),accountJobs.reduce((sum,j)=>sum+(payable(j)||0),0));
 const readonlyUser=randomUUID();await db.query("insert into users(id,name,role) values($1,'Read-only fixture operator','owner')",[readonlyUser]);
 await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)",[readonlyUser,entity,{view:true,job_issue:false,job_receive:true,view_external_worker_ledger:true}]);
 const readonlyActor={...actor,userId:readonlyUser,role:'production' as const};const readonlyAccess=await productionAccess(readonlyActor,entity);
 assert.equal((await productionWorkerPage(readonlyActor,entity,input,readonlyAccess)).permissions.issue,false);
 await assert.rejects(()=>productionCommand(readonlyActor,entity,{id:randomUUID(),operationId:randomUUID(),revision:0,action:'issue',payload:{}}),/permission denied/);
 await db.query("update entity_access set permissions=permissions||$2::jsonb where user_id=$1",[readonlyUser,{view_external_worker_ledger:false}]);
 const denied=await productionAccess(readonlyActor,entity);await assert.rejects(()=>productionWorkerPage(readonlyActor,entity,input,denied),/not permitted/);await assert.rejects(()=>productionJobDetail(readonlyActor,entity,current.id,denied),/not permitted/);
 assert.equal((await db.query("select has_function_privilege('authenticated','production_worker_page(uuid,uuid,uuid,uuid,text,text,text,integer,integer,date)','execute') allowed")).rows[0].allowed,false);
 const second=await productionWorkerPage(actor,entity,{...input,limit:1,offset:1},access);const one=await productionWorkerPage(actor,entity,{...input,limit:1},access);assert.notEqual(second.directoryWorkers[0].id,one.directoryWorkers[0].id);assert(one.nextCursor);
 assert.equal(JSON.stringify((await db.query('select id,quantity,status,metadata,barcode,sku from inventory_units order by id')).rows),before,'Directory reads never mutate stock');
 await assert.rejects(()=>productionWorkerPage({...actor,role:'sales'},entity,input,access),/not permitted/);
 // A confirmed sale has already allocated its exact customer-owned piece.
 const visit=randomUUID(),line=randomUUID(),task=randomUUID(),stock=randomUUID(),product=randomUUID();
 const location=(await db.query('select id from inventory_locations where company_entity_id=$1 limit 1',[entity])).rows[0].id;
 await db.query("insert into products(id,sku,title,status,business_group_id) values($1,$2,'Fixture customer garment','active',$3)",[product,product,actor.businessGroupId]);
 await db.query("insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status) values($1,$2,$3,$4,$5,$6,'{}','confirmed')",[visit,actor.businessId,actor.businessGroupId,entity,location,actor.userId]);
 await db.query("insert into alteration_requests(id,product_id,request_type,instructions,charging_decision,status,sale_line_id,ready_by) values($1,$2,'Alteration','Keep customer reservation','store_absorbs','not_started',$3,'2000-01-01')",[task,product,line]);
 await db.query("insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total,task_id) values($1,$2,$3,$4,1,100,$5)",[line,visit,product,{name:'Fixture customer garment',service:'Alteration',unit:'pcs',rate:100},task]);
 const barcode=`UNCHANGED-BARCODE-${stock}`;
 const metadata={unit:'pcs',salesLine:line,salesVisit:visit,reservation:visit,physicalIdentityVersion:1,originStockId:stock};
 await db.query("insert into inventory_units(id,product_id,sku,barcode,status,quantity,location_id,company_entity_id,metadata) values($1,$2,'UNCHANGED-CODE',$6,'reserved',1,$3,$4,$5)",[stock,product,location,entity,metadata,barcode]);
 const request=await productionWorkerPage(actor,entity,input,access);assert(request.requests.some((r:any)=>r.id===line));assert.equal(request.requests.find((r:any)=>r.id===line).snapshot.rate,undefined,'No customer pricing in Production request projection');
 const command={id:randomUUID(),operationId:randomUUID(),revision:0,action:'assign' as const,payload:{line,worker}};
 const assigned=await productionCommand(actor,entity,command);assert.equal(assigned.job.status,'draft');assert.equal(assigned.job.salesLineId,line);assert.equal(assigned.job.process,'Alteration');assert.equal(assigned.job.rate.rate,null);
 const retained=(await db.query('select * from inventory_units where id=$1',[stock])).rows[0];assert.equal(retained.status,'reserved');assert.equal(Number(retained.quantity),1);assert.deepEqual(retained.metadata,metadata);assert.equal(retained.barcode,barcode);
 const [replay,concurrent]=await Promise.all([productionCommand(actor,entity,command),productionCommand(actor,entity,{...command,id:randomUUID(),operationId:randomUUID()})]);assert.equal(replay.job.id,assigned.job.id);assert.equal(concurrent.job.id,assigned.job.id);
 assert.equal(Number((await db.query("select count(*) from production_jobs where workspace->>'salesLineId'=$1",[line])).rows[0].count),1);
 await assert.rejects(()=>productionCommand(actor,entity,{...command,payload:{line,worker:idle}}),/reused/);
 const detail=await productionJobDetail(actor,entity,assigned.job.id);assert.equal(detail.job.salesVisitId,visit);
 const after=(await productionWorkerPage(actor,entity,input,access));assert(!after.requests.some((r:any)=>r.id===line));
 const issued=await productionCommand(actor,entity,{id:assigned.job.id,operationId:randomUUID(),revision:assigned.job.revision,action:'issue',payload:{}});assert.equal(issued.job.status,'active');
 assert(Number((await productionWorkerPage(actor,entity,{...input,worker},access)).directoryWorkers[0].overdueCount)>=1);
 const output=issued.job.outputs[0];
 const receipt=await productionCommand(actor,entity,{id:assigned.job.id,operationId:randomUUID(),revision:issued.job.revision,action:'receive',payload:{location,lines:[{outputId:output.id,quantity:1,held:0}],date:'2026-10-25'}});
 assert.equal(receipt.job.status,'completed');
 const returned=(await db.query("select * from inventory_units where metadata->>'salesLine'=$1 and quantity>0",[line])).rows;
 assert(returned.every((s:any)=>s.metadata.reservation===visit && s.status==='reserved' && s.barcode===barcode && s.sku==='UNCHANGED-CODE'),'Customer goods retain barcode and reservation; never become free stock');
 const savedWorker=(await db.query('select to_jsonb(e) value from external_parties e where id=$1',[worker])).rows[0].value;
 const edit={id:worker,operationId:randomUUID(),revision:0,action:'update_worker' as const,payload:{name:savedWorker.name,phone:'9000000123',workTypes:['Stitching','Finishing'],expectedUpdatedAt:savedWorker.updated_at}};
 const updated=await productionCommand(actor,entity,edit);assert.equal(updated.worker.id,worker);assert.deepEqual(updated.worker.metadata.workTypes,['Stitching','Finishing']);
 const editReplay=await productionCommand(actor,entity,edit);assert.deepEqual(editReplay.worker,updated.worker);
 await assert.rejects(()=>productionCommand(actor,entity,{...edit,operationId:randomUUID()}),/Worker changed/);
 const jobBefore=JSON.stringify((await db.query("select id,workspace from production_jobs where assigned_party_id=$1 order by id",[worker])).rows);
 await productionCommand(actor,entity,{...edit,operationId:randomUUID(),payload:{...edit.payload,expectedUpdatedAt:updated.worker.updated_at,archived:true}});
 const hidden=await productionWorkerPage(actor,entity,input,access);assert(!hidden.directoryWorkers.some((w:any)=>w.id===worker));
 const historical=await productionWorkerPage(actor,entity,{...input,worker},access);assert.equal(historical.directoryWorkers[0].id,worker);assert.equal(historical.account.unknown,1);
 assert.equal(JSON.stringify((await db.query("select id,workspace from production_jobs where assigned_party_id=$1 order by id",[worker])).rows),jobBefore,'Master edits and archiving never rewrite job history');
 // Restore the worker so browser checks can exercise its configured capabilities.
 const archived=(await db.query('select to_jsonb(e) value from external_parties e where id=$1',[worker])).rows[0].value;
 await productionCommand(actor,entity,{...edit,operationId:randomUUID(),payload:{...edit.payload,workTypes:['Embroidery','Stitching'],expectedUpdatedAt:archived.updated_at,archived:false}});
 console.log('PASS: worker types, idle visibility, authoritative counts, search, pagination, exact-job override, access denial, immutable identities, Sales assignment concurrent replay, issue and accepted customer reservation');
 console.log(JSON.stringify({worker,visit,line,job:assigned.job.id}));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(closeProductionDB);
