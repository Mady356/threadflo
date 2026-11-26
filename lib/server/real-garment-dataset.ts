import { AuthError } from "./auth";
import { captureDB, captureScope } from "./smart-capture";
import type { OperationalActor } from "./operational/authz";
import { assertEvaluationEnabled } from "./verified-evaluation";
import { preparePublication, publicationDocument, type StoredManifest } from "@/lib/vision/verified-evaluation";
import { REAL_GARMENT_DATASET_PROTOCOL, realGarmentDatasetItems, type RealGarmentSource } from "@/lib/vision/real-garment-dataset";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuid(value: unknown) { if (typeof value !== "string" || !UUID.test(value)) throw new AuthError("Invalid dataset reference.",400); return value; }
function text(value: unknown,max=500) { if(typeof value!=="string" || !value.trim() || value.length>max) throw new AuthError("Add the required dataset source details.",400);return value.trim(); }
function failure(error: {message?:string}|null) {
 if(!error)return;
 if(/eval_denied/.test(error.message||""))throw new AuthError("Your role cannot publish evaluation evidence.",403);
 if(/scope/.test(error.message||""))throw new AuthError("This source is outside your branch.",404);
 if(/frozen|leakage|registry_|source_|idempotency|duplicate|constraint/.test(error.message||""))throw new AuthError("The source authorization, frozen roster or split registry does not match. Keep excluded evidence accounted for and review its provenance.",409);
 throw new AuthError("The dataset evidence could not be saved.",503);
}
async function scope(actor:OperationalActor,entity:unknown) {
 assertEvaluationEnabled();const entityId=uuid(entity);await captureScope(actor,entityId,"product");return entityId;
}
export async function recordRealGarmentSource(actor:OperationalActor,body:Record<string,unknown>) {
 const entityId=await scope(actor,body.entityId);
 const {data,error}=await captureDB().rpc("record_real_garment_source",{p_business:actor.businessId,p_entity:entityId,p_actor:actor.userId,p_role:actor.role,p_reference:uuid(body.referenceId),p_key:text(body.idempotencyKey,160),p_input:{
  kind:body.action==="revoke"?"revoke":"authorize",evidenceKind:body.evidenceKind,garmentSourceId:text(body.garmentSourceId,160),garmentSource:text(body.garmentSource),authorizationReference:text(body.authorizationReference),designFamilyId:text(body.designFamilyId,160),condition:body.condition,
 }});failure(error);return data;
}
export async function publishRealGarmentDataset(actor:OperationalActor,body:Record<string,unknown>) {
 const entityId=await scope(actor,body.entityId);
 if(!Array.isArray(body.referenceIds)||!body.referenceIds.length||body.referenceIds.length>10000)throw new AuthError("Choose the complete dataset reference roster.",400);
 const referenceIds=body.referenceIds.map(uuid);
 let prior:StoredManifest|null=null;
 const priorId=body.priorManifestId ? text(body.priorManifestId,200) : null;
 if(priorId){
  const {data,error}=await captureDB().rpc("load_verified_registry",{p_business:actor.businessId,p_manifest:priorId});failure(error);
  if(data.document.entityId!==entityId)throw new AuthError("This registry is outside your branch.",404);
  prior={id:priorId,businessId:actor.businessId,entityId,checksum:data.checksum,evidenceClass:data.evidenceClass,document:data.document};
 }
 const {data:sources,error:sourceError}=await captureDB().rpc("load_real_garment_dataset_sources",{p_business:actor.businessId,p_entity:entityId,p_actor:actor.userId,p_role:actor.role,p_references:referenceIds});failure(sourceError);
 try{
  const dataset=realGarmentDatasetItems(sources as RealGarmentSource[],prior?.document.items);
  const prepared=preparePublication({businessId:actor.businessId,entityId,items:dataset.items,gallery:{snapshotId:text(body.snapshotId,200),checksum:text(body.snapshotChecksum,64)},prior});
  const document={...publicationDocument({entityId,priorId:prepared.priorId,manifest:prepared.manifest}),datasetProtocol:REAL_GARMENT_DATASET_PROTOCOL,sourceEvidence:dataset.evidence,sourceExclusions:dataset.exclusions,processingPurpose:"human-supervised-evaluation",trainingAuthorized:false};
  const {data,error}=await captureDB().rpc("publish_verified_manifest",{p_business:actor.businessId,p_entity:entityId,p_actor:actor.userId,p_role:actor.role,p_prior:priorId,p_document:document});failure(error);
  return {manifest:data,exclusions:dataset.exclusions,empiricalTesting:"NOT_RUN",researchApproval:"refused"};
 }catch(error){
  if(error instanceof AuthError)throw error;
  if(/registry_|roster_|frozen|dataset_/.test((error as Error).message))throw new AuthError("Keep the complete published roster, source pins and frozen split assignments.",409);
  throw error;
 }
}
