/** Actual worker-backed Tally adapter consistency checks, using structured synthetic local responses only. */
import assert from "node:assert/strict";
import { startCluster } from "../security-pg17-harness";
import type { LocalConnectorClient } from "../../lib/research/contract";
const { generateSealingKeyPair, open, connectionBinding } = await import("../../lib/research/sealing");
const keys=generateSealingKeyPair();process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY=keys.publicKey;process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS=keys.privateKey;process.env.RESEARCH_FIXTURE_TESTING="1";
for(const key of ["NEXT_PUBLIC_SUPABASE_URL","SUPABASE_DB_URL","DATABASE_URL"])delete process.env[key];
const {createResearchPool,migrate,assertLoginRole}=await import("../../lib/research/db");
const {registerAdapter}=await import("../../lib/research/registry");
const {tallyResearch}=await import("../../lib/research/adapters/tally");registerAdapter(tallyResearch);
const {requestConnect,operationStatus}=await import("../../lib/research/connections");
const {drainOps}=await import("../../lib/research/operations");
const {enqueueRun,workOnce}=await import("../../lib/research/engine");
const tasks=new Map<string,{kind:string;payload:any;key:string}>(),byKey=new Map<string,string>();
const parents=[{id:"syn-item-a",name:"SYNTHETIC Item A",masterId:1},{id:"syn-item-b",name:"SYNTHETIC Item B",masterId:2}];
let changed=false,revision=1;const reads:Array<{kind:string;payload:any;key:string}>=[];
const local:LocalConnectorClient={
  submit:async task=>{let id=byKey.get(task.idempotencyKey);if(!id){id=`synthetic-task-${tasks.size}`;byKey.set(task.idempotencyKey,id);tasks.set(id,{kind:task.kind,payload:task.payload,key:task.idempotencyKey});}return {taskId:id};},
  status:async id=>{
    const task=tasks.get(id)!;reads.push(task);
    if(task.kind==="tally.company_info")return {state:"done",result:{guid:"syn-tally-co-0001",name:"SYNTHETIC company",data:{BOOKSFROM:"20250101"}}};
    if(task.kind==="tally.read_summary")return {state:"done",result:{count:2,maxId:2,versionTotal:"2"}};
    if(task.payload.dataset==="items")return {state:"done",result:{objects:parents.filter(parent=>parent.masterId>task.payload.from&&parent.masterId<=task.payload.to).map(parent=>({...parent,alterId:"1",data:{GUID:parent.id,NAME:parent.name}}))}};
    if(changed&&task.key.includes(":verify:"))revision=2;
    const parent=parents.find(parent=>parent.id===task.payload.parentId)!;
    return {state:"done",result:{objects:[{id:`batch-${parent.id}`,name:"SYNTHETIC Batch",data:{STOCKITEMNAME:parent.name,BATCHNAME:"SYNTHETIC Batch",GODOWNNAME:"SYNTHETIC Godown",CLOSINGBALANCE:`${parent.id==="syn-item-b"?revision:1} pcs`}}]}};
  },
};
const cluster=await startCluster("research_tally_consistency");if(typeof cluster==="string")throw new Error(`BLOCKED: ${cluster}`);
const url=(role:string)=>`postgresql://${role}@127.0.0.1:${cluster.port}/research_tally_consistency`;
const owner=createResearchPool(url("postgres")),web=createResearchPool(url("research_web")),worker=createResearchPool(url("research_collector"));
const one=async(sql:string,params:unknown[]=[])=> (await owner.query(sql,params)).rows[0];
let checks=0;const check=async(name:string,fn:()=>Promise<void>)=>{await fn();console.log(`PASS TC${String(++checks).padStart(2,"0")} ${name}`);};
try{
  await migrate(owner, { fixtureOnly: true });await assertLoginRole(web,"web");await assertLoginRole(worker,"worker");
  const actor=(await one("insert into research.researchers(external_user_id,display_name) values ('synthetic-tally-consistency','SYNTHETIC researcher') returning id")).id;
  const tenant=(await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC Tally consistency','SYNTHETIC-TEST-ONLY',now()) returning id")).id;
  await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'test','Synthetic Tally consistency')",[actor,tenant,["read","import","manage"]]);
  const submitted=await requestConnect(web,actor,{tenantId:tenant,provider:"tally.bridge",credentials:{erp_connection_id:"syn-erp",device_id:"syn-device",company_guid:"syn-tally-co-0001",as_of:""}});
  await drainOps({db:worker,workerId:"tally-consistency-ops",localConnector:()=>local});
  const connected=await operationStatus(web,actor,submitted.operation);assert.equal(connected.status,"succeeded");
  const connectionId=(connected.result as any).connection.id;
  const collect=async()=>{
    const {run}=await enqueueRun(web,actor,{connectionId,dataset:"batches",mode:"full"});
    for(let i=0;i<100;i++){
      const current=await one("select * from research.import_runs where id=$1",[run.id]);
      if(!["queued","running"].includes(current.status))return current;
      await owner.query("update research.import_runs set next_attempt_at=now() where id=$1 and status='queued'",[run.id]);
      await workOnce({db:worker,workerId:"tally-consistency-worker",localConnector:()=>local});
    }
    throw new Error("Synthetic Tally collection did not settle");
  };
  let baseline:any;
  await check("Validation freezes a blank as-of date in worker-sealed credentials across a date rollover",async()=>{
    const connection=await one("select * from research.connections where id=$1",[connectionId]);const credentials=open(connection.credential_ciphertext,connectionBinding(connection));
    assert.match(credentials.as_of,/^\d{4}-\d{2}-\d{2}$/);
    const expected=credentials.as_of,NativeDate=Date;
    const submittedTasks=tasks.size;
    await assert.rejects(()=>enqueueRun(web,actor,{connectionId,dataset:"batches",mode:"range",since:"2025-01-01"}),(error:any)=>error.code==="unsupported"&&error.status===422);
    assert.equal(tasks.size,submittedTasks,"unsupported ranges are refused before provider I/O");
    globalThis.Date=new Proxy(NativeDate,{construct(target,args){return args.length?Reflect.construct(target,args):new target("2099-01-01T00:00:00Z");}}) as DateConstructor;
    try{baseline=await collect();assert.equal(baseline.status,"completed");}finally{globalThis.Date=NativeDate;}
    assert.ok(reads.length>0&&reads.every(task=>task.payload.asOf===expected),"every structured task retains the connection's exact as-of date");
  });
  await check("Stable child scans complete only after bounded collection and verification passes without duplicate versions",async()=>{
    assert.equal(baseline.distinct_count,2);
    const firstReads=reads.filter(task=>task.kind==="tally.read_collection"&&task.payload.dataset==="batches");assert.equal(firstReads.length,4);
    assert.equal(firstReads.filter(task=>task.key.includes(":verify:")).length,2);
    assert.ok(reads.filter(task=>task.payload.dataset==="items"&&task.kind==="tally.read_collection").every(task=>task.payload.to-task.payload.from<=100));
    const repeat=await collect();assert.equal(repeat.status,"completed");assert.equal(repeat.versions_created,0);assert.equal(repeat.distinct_count,2);
    baseline=repeat;
  });
  await check("A changed child with unchanged parent fingerprints marks the scan incomplete and preserves complete evidence",async()=>{
    const before=reads.length;
    changed=true;revision=1;const affected=await collect();assert.equal(affected.status,"partially_completed");
    assert.ok(affected.issues.some((issue:any)=>issue.code==="source_changed_during_scan"&&issue.gap));
    const held=await one("select last_complete_run_id from research.datasets where id=$1",[affected.dataset_id]);assert.equal(held.last_complete_run_id,baseline.id);
    assert.equal(affected.distinct_count,2);assert.equal(affected.versions_created,0,"verification does not duplicate or replace collected native records");
    assert.equal(reads.slice(before).filter(task=>task.kind==="tally.read_summary").length,3,"initial, post-collection and post-verification summaries are checked");
    assert.equal(reads.slice(before).filter(task=>task.kind==="tally.read_collection"&&task.payload.dataset==="batches").length,4,"both child reads are repeated despite unchanged parent summaries");
  });
  await check("An old parent cursor without a consistency baseline cannot silently complete",async()=>{
    const {run}=await enqueueRun(web,actor,{connectionId,dataset:"batches",mode:"full"});
    await owner.query("update research.import_runs set pending_cursor=$2 where id=$1",[run.id,JSON.stringify({p:"parents",pFrom:2,pMax:2,queue:[]})]);
    await workOnce({db:worker,workerId:"legacy-cursor-worker",localConnector:()=>local});
    const result=await one("select * from research.import_runs where id=$1",[run.id]);assert.equal(result.status,"failed");assert.match(result.error,/predates consistency verification/);
  });
  console.log(`${checks}/${checks} Tally consistency checks PASS`);
}finally{await Promise.all([owner.end(),web.end(),worker.end()]);await cluster.stop();}
