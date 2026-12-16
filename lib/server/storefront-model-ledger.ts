/** Durable grant quotas. Reservation ceilings are never refunded automatically, including failed/uncertain calls. */
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { StorefrontModelGrant } from "./storefront-model-provider";
export type ModelBudgetScope = { businessId: string; entityId: string };
export type ModelReservation = { id: string; canExecute: boolean };
export interface StorefrontModelUsageLedger {
 reserve(input: { grant: StorefrontModelGrant; operationId: string; inputCeiling: number; outputCeiling: number; costCeilingMicros: number }): Promise<ModelReservation>;
 settle(id: string, result: { status: "completed" | "uncertain" | "rejected"; inputTokens?: number; outputTokens?: number }): Promise<void>;
}
function stable(value: unknown): unknown { return Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,stable(item)])) : value; }
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
export function usdMicros(value: number): number {
 const text=String(value);if(!/^\d+(?:\.\d{1,6})?$/.test(text))throw new Error("Approved model spend must use at most six USD decimal places.");
 const [whole,fraction=""]=text.split("."),result=Number(whole)*1000000+Number(fraction.padEnd(6,"0"));if(!Number.isSafeInteger(result))throw new Error("Approved model spend is outside the supported range.");return result;
}
async function transaction<T>(db:Pool,work:(tx:PoolClient)=>Promise<T>){const tx=await db.connect();try{await tx.query("begin");const result=await work(tx);await tx.query("commit");return result;}catch(error){await tx.query("rollback");throw error;}finally{tx.release();}}
/** Server-owned approval setup only: callers must authenticate the owner and obtain explicit spending approval first. No HTTP endpoint invokes this helper. */
export async function registerApprovedStorefrontModelGrant(db:Pool,scope:ModelBudgetScope,grant:StorefrontModelGrant,approvedBy:string){
 if(grant.businessId!==scope.businessId||grant.entityId!==scope.entityId||grant.purpose!=="storefront"||!approvedBy||!grant.id||grant.id.length>160||!Number.isSafeInteger(grant.maxCalls)||grant.maxCalls<1||Date.parse(grant.expiresAt)<=Date.now()||!Number.isFinite(Date.parse(grant.expiresAt)))throw new Error("A current exact-scope model spending approval is required.");
 if(![grant.maxInputTokens,grant.maxOutputTokens].every(value=>Number.isSafeInteger(value)&&value>0)||![grant.pricing.inputPerMillion,grant.pricing.outputPerMillion].every(value=>Number.isFinite(value)&&value>=0)||!grant.model||!grant.pricing.reference||Date.parse(grant.pricing.validUntil)<=Date.now()||!Number.isFinite(Date.parse(grant.pricing.validUntil)))throw new Error("Current approved model pricing and token ceilings are required.");
 const ceiling=usdMicros(grant.maxCost);if(ceiling<=0)throw new Error("A positive approved model ceiling is required.");
 await transaction(db,async tx=>{await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`storefront-model-grant:${grant.id}`]);const {rows:[old]}=await tx.query("select grant_hash from storefront_model_fixture.grants where id=$1",[grant.id]);if(old){if(old.grant_hash!==hash(grant))throw new Error("An existing model grant cannot be expanded or rebound.");return;}await tx.query("insert into storefront_model_fixture.grants(id,business_id,entity_id,approved_by,grant_hash,payload,max_calls,max_cost_micros,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9)",[grant.id,scope.businessId,scope.entityId,approvedBy,hash(grant),JSON.stringify(grant),grant.maxCalls,ceiling,grant.expiresAt]);});
}
export async function revokeStorefrontModelGrant(db:Pool,scope:ModelBudgetScope,id:string,revokedBy:string){await transaction(db,async tx=>{const{rows:[grant]}=await tx.query("select id from storefront_model_fixture.grants where id=$1 and business_id=$2 and entity_id=$3 for update",[id,scope.businessId,scope.entityId]);if(!grant||!revokedBy)throw new Error("Model grant unavailable in this scope.");await tx.query("insert into storefront_model_fixture.revocations(grant_id,business_id,entity_id,revoked_by) values($1,$2,$3,$4) on conflict do nothing",[id,scope.businessId,scope.entityId,revokedBy]);});}
export function postgresStorefrontModelLedger(db:Pool,scope:ModelBudgetScope):StorefrontModelUsageLedger{
 return {
  async reserve(input){
   const {grant,operationId,inputCeiling,outputCeiling,costCeilingMicros}=input;
   if(grant.businessId!==scope.businessId||grant.entityId!==scope.entityId||![inputCeiling,outputCeiling,costCeilingMicros].every(value=>Number.isSafeInteger(value)&&value>=0)||inputCeiling>grant.maxInputTokens||outputCeiling>grant.maxOutputTokens||!/^[0-9a-f-]{36}$/i.test(operationId))throw new Error("Model reservation scope or ceiling is invalid.");
   const requiredCost=Math.ceil(inputCeiling*grant.pricing.inputPerMillion+outputCeiling*grant.pricing.outputPerMillion);if(!Number.isSafeInteger(requiredCost)||costCeilingMicros<requiredCost)throw new Error("Model reservation understates the approved pricing ceiling.");
   return transaction(db,async tx=>{
    const {rows:[approved]}=await tx.query("select *,expires_at>now() as current from storefront_model_fixture.grants where id=$1 and business_id=$2 and entity_id=$3 for update",[grant.id,scope.businessId,scope.entityId]);
    if(!approved||!approved.current||approved.grant_hash!==hash(grant))throw new Error("A current persisted model grant is required.");
    if((await tx.query("select 1 from storefront_model_fixture.revocations where grant_id=$1",[grant.id])).rowCount)throw new Error("The model grant was revoked.");
    const requestHash=hash({operationId,inputCeiling,outputCeiling,costCeilingMicros});
    const{rows:[prior]}=await tx.query("select id,request_hash from storefront_model_fixture.reservations where grant_id=$1 and operation_id=$2",[grant.id,operationId]);
    if(prior){if(prior.request_hash!==requestHash)throw new Error("Model operation identity was reused for another reservation.");return{id:prior.id,canExecute:false};}
    const{rows:[usage]}=await tx.query("select count(*)::int calls,coalesce(sum(cost_ceiling_micros),0)::text micros from storefront_model_fixture.reservations where grant_id=$1",[grant.id]);
    if(usage.calls>=approved.max_calls||BigInt(usage.micros)+BigInt(costCeilingMicros)>BigInt(approved.max_cost_micros))throw new Error("The shared model call or spending grant is exhausted.");
    const id=randomUUID();await tx.query("insert into storefront_model_fixture.reservations(id,grant_id,business_id,entity_id,operation_id,request_hash,cost_ceiling_micros,input_ceiling,output_ceiling,status) values($1,$2,$3,$4,$5,$6,$7,$8,$9,'reserved')",[id,grant.id,scope.businessId,scope.entityId,operationId,requestHash,costCeilingMicros,inputCeiling,outputCeiling]);return{id,canExecute:true};
   });
  },
  async settle(id,result){
   if(!["completed","uncertain","rejected"].includes(result.status)||[result.inputTokens,result.outputTokens].some(value=>value!==undefined&&(!Number.isSafeInteger(value)||value<0)))throw new Error("Invalid model settlement.");
   await transaction(db,async tx=>{const{rows:[old]}=await tx.query("select * from storefront_model_fixture.reservations where id=$1 and business_id=$2 and entity_id=$3 for update",[id,scope.businessId,scope.entityId]);if(!old)throw new Error("Model reservation unavailable in this scope.");if(old.status!=="reserved"){if(old.status!==result.status||old.actual_input!==(result.inputTokens??null)||old.actual_output!==(result.outputTokens??null))throw new Error("Model settlement already recorded.");return;}await tx.query("update storefront_model_fixture.reservations set status=$1,actual_input=$2,actual_output=$3,settled_at=now() where id=$4",[result.status,result.inputTokens??null,result.outputTokens??null,id]);});
  },
 };
}
