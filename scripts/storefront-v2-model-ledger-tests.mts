import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
import { startCluster, PLATFORM } from "./security-pg17-harness";
import { createAuthorizedResponsesReasoner, type StorefrontModelGrant } from "../lib/server/storefront-model-provider";
import { postgresStorefrontModelLedger, registerApprovedStorefrontModelGrant, revokeStorefrontModelGrant } from "../lib/server/storefront-model-ledger";
const cluster=await startCluster("threadflo_storefront_model_budget_test");if(typeof cluster==="string")throw new Error(cluster);
const db=new Pool({connectionString:`postgresql://postgres@127.0.0.1:${cluster.port}/threadflo_storefront_model_budget_test`});
const scope={businessId:"synthetic-business",entityId:"synthetic-store"},results:Array<{name:string;passed:boolean}>=[];
const grant=(id:string,extra:Partial<StorefrontModelGrant>={}):StorefrontModelGrant=>({id,purpose:"storefront",...scope,expiresAt:new Date(Date.now()+3600000).toISOString(),model:"synthetic-budget-model",maxCalls:1,maxInputTokens:32000,maxOutputTokens:1000,maxCost:1,currency:"USD",pricing:{inputPerMillion:1,outputPerMillion:1,validUntil:new Date(Date.now()+3600000).toISOString(),reference:"synthetic-approved-pricing"},...extra});
const request={phase:"action" as const,instruction:"Select one safe candidate.",untrustedInput:{candidates:["safe"]},maxOutputTokens:100};
const response=()=>new Response(JSON.stringify({status:"completed",output:[{content:[{type:"output_text",text:'{"candidateId":"safe","reason":"bounded"}'}]}],usage:{input_tokens:10,output_tokens:5}}),{status:200});
const test=async(name:string,run:()=>Promise<void>)=>{await run();results.push({name,passed:true});console.log(`PASS ${name}`);};
try{
 await cluster.client.query(PLATFORM);await db.query(await readFile(new URL("./storefront-v2-model-ledger.sql",import.meta.url),"utf8"));
 await test("Concurrent provider factories share one durable grant call ceiling",async()=>{
  const approved=grant("shared-factories");await registerApprovedStorefrontModelGrant(db,scope,approved,"synthetic-owner");let calls=0;
  const transport=(async()=>{calls++;return response();}) as typeof fetch;
  const make=()=>createAuthorizedResponsesReasoner({grant:approved,apiKey:"synthetic-not-a-key",execution:"synthetic",ledger:postgresStorefrontModelLedger(db,scope),transport});
  const attempts=await Promise.allSettled([make().reason(request),make().reason(request)]);assert.equal(attempts.filter(value=>value.status==="fulfilled").length,1);assert.equal(calls,1);
  await assert.rejects(make().reason(request),/exhausted/);assert.equal(calls,1);
 });
 await test("Unregistered, expanded and cross-scope grants cannot reach the transport",async()=>{
  let calls=0;const approved=grant("exact-approval");const ledger=postgresStorefrontModelLedger(db,scope);const make=(g:StorefrontModelGrant,l=ledger)=>createAuthorizedResponsesReasoner({grant:g,apiKey:"synthetic",execution:"synthetic",ledger:l,transport:(async()=>{calls++;return response();}) as typeof fetch});
  await assert.rejects(make(approved).reason(request),/persisted/);await registerApprovedStorefrontModelGrant(db,scope,approved,"owner");
  await assert.rejects(registerApprovedStorefrontModelGrant(db,scope,{...approved,maxCalls:4},"owner"),/expanded/);
  await assert.rejects(make({...approved,maxCalls:4}).reason(request),/persisted/);
  await assert.rejects(make(approved,postgresStorefrontModelLedger(db,{...scope,entityId:"another-store"})).reason(request),/scope/);assert.equal(calls,0);
 });
 await test("Atomic monetary reservations remain held after completion and across fresh ledger instances",async()=>{
  const approved=grant("shared-money",{maxCalls:5,maxCost:0.0008});await registerApprovedStorefrontModelGrant(db,scope,approved,"owner");
  const a=postgresStorefrontModelLedger(db,scope),b=postgresStorefrontModelLedger(db,scope);
  const reserve=()=>({grant:approved,operationId:randomUUID(),inputCeiling:300,outputCeiling:200,costCeilingMicros:500});
  const attempts=await Promise.allSettled([a.reserve(reserve()),b.reserve(reserve())]);assert.equal(attempts.filter(value=>value.status==="fulfilled").length,1);
  const winner=attempts.find(value=>value.status==="fulfilled") as PromiseFulfilledResult<{id:string;canExecute:boolean}>;await a.settle(winner.value.id,{status:"completed",inputTokens:1,outputTokens:1});
  await assert.rejects(postgresStorefrontModelLedger(db,scope).reserve(reserve()),/exhausted/);
 });
 await test("Uncertain network outcomes retain budget with no automatic retry or refund",async()=>{
  const approved=grant("uncertain-network");await registerApprovedStorefrontModelGrant(db,scope,approved,"owner");let calls=0;
  const make=()=>createAuthorizedResponsesReasoner({grant:approved,apiKey:"synthetic",execution:"synthetic",ledger:postgresStorefrontModelLedger(db,scope),transport:(async()=>{calls++;throw new Error("synthetic interrupted transport");}) as typeof fetch});
  await assert.rejects(make().reason(request),/remains held/);await assert.rejects(make().reason(request),/exhausted/);assert.equal(calls,1);
  const{rows:[saved]}=await db.query("select status,cost_ceiling_micros from storefront_model_fixture.reservations where grant_id=$1",[approved.id]);assert.equal(saved.status,"uncertain");assert.ok(BigInt(saved.cost_ceiling_micros)>0n);
 });
 await test("Reservation identity replay cannot dispatch again or be rebound",async()=>{
  const approved=grant("replay");await registerApprovedStorefrontModelGrant(db,scope,approved,"owner");const ledger=postgresStorefrontModelLedger(db,scope),input={grant:approved,operationId:randomUUID(),inputCeiling:100,outputCeiling:100,costCeilingMicros:200};
  const first=await ledger.reserve(input),replay=await ledger.reserve(input);assert.equal(first.canExecute,true);assert.equal(replay.canExecute,false);assert.equal(first.id,replay.id);
  await assert.rejects(ledger.reserve({...input,costCeilingMicros:300}),/identity/);await assert.rejects(ledger.reserve({...input,operationId:randomUUID(),costCeilingMicros:0}),/understates/);
 });
 await test("Current revocation and expiry block new reservations without provider calls",async()=>{
  const approved=grant("revoked",{maxCalls:2});await registerApprovedStorefrontModelGrant(db,scope,approved,"owner");await revokeStorefrontModelGrant(db,scope,approved.id,"owner");
  await assert.rejects(postgresStorefrontModelLedger(db,scope).reserve({grant:approved,operationId:randomUUID(),inputCeiling:1,outputCeiling:1,costCeilingMicros:2}),/revoked/);
  const expiring=grant("expiry",{expiresAt:new Date(Date.now()+1000).toISOString()});await registerApprovedStorefrontModelGrant(db,scope,expiring,"owner");await new Promise(resolve=>setTimeout(resolve,1100));
  await assert.rejects(postgresStorefrontModelLedger(db,scope).reserve({grant:expiring,operationId:randomUUID(),inputCeiling:1,outputCeiling:1,costCeilingMicros:2}),/persisted/);
 });
 await test("Grant/reservation identity and settlement history are immutable; anonymous SQL is denied",async()=>{
  await assert.rejects(db.query("update storefront_model_fixture.grants set max_calls=999 where id='shared-factories'"),/append only/);
  await assert.rejects(db.query("delete from storefront_model_fixture.reservations where grant_id='shared-factories'"),/cannot be deleted/);
  const client=await db.connect();try{await client.query("begin");await client.query("set local role authenticated");await assert.rejects(client.query("select * from storefront_model_fixture.grants"),{code:"42501"});}finally{await client.query("rollback");client.release();}
 });
 await mkdir("docs/intelligence/storefront-v2/evidence",{recursive:true});await writeFile(join("docs/intelligence/storefront-v2/evidence","model-budget-results.json"),JSON.stringify({synthetic:true,liveProviderCalls:0,database:"disposable local PostgreSQL 17",results},null,2)+"\n");
 console.log(`${results.length}/${results.length} durable model budget groups passed; all provider transports synthetic, actual model calls 0.`);
}finally{await db.end();await cluster.stop();}
