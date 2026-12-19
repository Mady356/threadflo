import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { captureDB, captureCheck, clothingProfile } from "./smart-capture";
import type { GarmentJob } from "./garment-queue";
import type { OperationalActor } from "./operational/authz";
import type { WorkerContext } from "./garment-worker";
import { currentViews } from "@/lib/smart-capture/views";
import {
  classificationQuestions,
  classificationDigest,
  interpretClassification,
  CLASSIFICATION_MODEL,
  QUESTION_VERSION,
  CLASSIFICATION_PREPROCESS,
} from "@/lib/vision/category/classification";
import {
  requestClassification,
  MAX_REQUEST_RESERVATION_USD,
  type ClassificationReceipt,
  type ClassificationStore,
} from "@/lib/vision/category/classification-provider";
import { appendClassification } from "@/lib/vision/category/classification-profile";
import {classificationDispatchAuthorized} from "@/lib/vision/category/processing-authorization";
import {classificationQuestions11,interpretClassification11,QUESTION_VERSION_11} from "@/lib/vision/category/classification-v11";
import { CLASSIFICATION_FIELDS, CLASSIFICATION_LANE } from './classification-lane';
import { CAP_TAXONOMY, CAP_TAXONOMY_11 } from "@/lib/vision/category/taxonomy";

/** Separate opt-in from the retained comparison experiment. No browser key or broad implicit consent. */
export function productClassificationEnabled(
  businessId: string,
  entityId: string,
) {
  return (
    process.env.THREADFLO_PRODUCT_CLASSIFICATION === "1" &&
    process.env.THREADFLO_CLASSIFICATION_BUSINESS_ID === businessId &&
    process.env.THREADFLO_CLASSIFICATION_ENTITY_ID === entityId
  );
}
export function publicClassificationAuthorized(hash: string) {
  return classificationDispatchAuthorized(hash,(process.env.THREADFLO_CLASSIFICATION_PUBLIC_SHA256S||'').split(','));
}

/** Uses one execution cache, not another attribute authority. All reads/writes are tenant scoped. */
function databaseStore(
  actor: OperationalActor,
  entity: string,
  profileId: string,
): ClassificationStore {
  const table = () => captureDB().from("visual_classification_requests");
  const scope = (q: any) =>
    q
      .eq("business_id", actor.businessId)
      .eq("entity_id", entity)
      .eq("profile_id", profileId);
  return {
    async get(key) {
      const row = captureCheck(
        await scope(table().select("receipt"))
          .eq("request_key", key)
          .maybeSingle(),
      ) as { receipt: ClassificationReceipt } | null;
      return row?.receipt ?? null;
    },
    async reserve(record) {
      const epoch=process.env.THREADFLO_CLASSIFICATION_BUDGET_EPOCH;
      if(!epoch)throw Error('THREADFLO_CLASSIFICATION_BUDGET_EPOCH required; shared budget must be funded before dispatch');
      return captureCheck(await captureDB().rpc('reserve_visual_classification',{p_epoch:epoch,p_business:actor.businessId,p_entity:entity,p_profile:profileId,p_receipt:record})) as boolean;
    },
    async checkpoint(record){
      captureCheck(await captureDB().rpc('save_visual_classification',{p_epoch:process.env.THREADFLO_CLASSIFICATION_BUDGET_EPOCH,p_business:actor.businessId,p_entity:entity,p_profile:profileId,p_receipt:record,p_checkpoint:true}));
    },
    async put(record) {
      captureCheck(await captureDB().rpc('save_visual_classification',{p_epoch:process.env.THREADFLO_CLASSIFICATION_BUDGET_EPOCH,p_business:actor.businessId,p_entity:entity,p_profile:profileId,p_receipt:record,p_checkpoint:false}));
    },
  };
}
export async function enrichCapturedProduct(input: {
  job: GarmentJob;
  ctx: WorkerContext;
  classificationOnly?: boolean;
  downloadMs?: number;
  files: {
    assetId: string;
    originalBytes: Buffer;
    source: { originalSha256: string };
  }[];
  output: Record<string, any>;
  actor: () => Promise<OperationalActor>;
  publish: (
    op: string,
    status?: string,
    revision?: number,
    document?: unknown,
  ) => Promise<void>;
}) {
  const actor = await input.actor(),
    initial = await clothingProfile(actor, input.job.job_input.profileId);
  const initialProfile = initial.document as ClothingProfile;
  if (
    !productClassificationEnabled(actor.businessId, initial.entity_id) ||
    initialProfile.components.find((c) => c.role === "primary")?.category !==
      "cap"
  )
    return;
  const files = input.files.slice(-4); // Bounded complementary views; all original photos remain in the profile.
  if (
    !files.length ||
    files.some((f) => !publicClassificationAuthorized(f.source.originalSha256))
  ) {
    input.output.productClassification = {
      status: "not_authorized",
      reason:
        "No explicit server-side public-image authorization for every source.",
    };
    return;
  }
  const v11=input.classificationOnly||process.env.THREADFLO_CLASSIFICATION_TAXONOMY==='1.1.0';
  const taxonomy=v11?CAP_TAXONOMY_11:CAP_TAXONOMY,questionVersion=input.classificationOnly?CLASSIFICATION_LANE:v11?QUESTION_VERSION_11:QUESTION_VERSION,batchSize=input.classificationOnly?8:v11?32:8;
  const questions=v11?classificationQuestions11().filter(q=>!input.classificationOnly||CLASSIFICATION_FIELDS.has(q.attribute)):classificationQuestions(taxonomy,files.length);
  const timings:{stage:string;ms:number}[]=[];
  if(input.downloadMs!==undefined)timings.push({stage:'source_download',ms:input.downloadMs});
  const queueWait=Date.parse(input.job.started_at)-Date.parse(input.job.created_at);
  if(Number.isFinite(queueWait)&&queueWait>=0)timings.push({stage:'queue_wait',ms:queueWait});
  const signature = classificationDigest([
    actor.businessId,
    initial.entity_id,
    initial.id,
    files.map((f) => input.classificationOnly?[f.assetId,f.source.originalSha256]:f.source.originalSha256),
    taxonomy,
    questions,
    CLASSIFICATION_MODEL,
    questionVersion,
    CLASSIFICATION_PREPROCESS,
  ]);
  const runId = "classification:" + signature;
  if (initialProfile.analysis_runs.some((r) => r.run_id === runId)) {
    input.output.productClassification = {...input.output.productClassification,signature,status:'completed'};
    return;
  }
  const store = databaseStore(actor, initial.entity_id, initial.id),
    receipts: ClassificationReceipt[] = [];
  let remaining = Math.min(
    5,
    Number(process.env.THREADFLO_CLASSIFICATION_JOB_BUDGET_USD || ".05"),
  );
  const images = files.map((f) => ({
    assetId: f.assetId,
    original: f.originalBytes,
    sha256: f.source.originalSha256,
    authorizedForExternalProcessing: true,
  }));
  for (let i = 0; i < questions.length; i += batchSize) {
    const current = await clothingProfile(await input.actor(), initial.id),
      active = new Set(currentViews(current.document).map((a) => a.asset_id));
    if (files.some((f) => !active.has(f.assetId)))
      throw Error("sources_changed");
    const receipt = await requestClassification({
      businessId: actor.businessId,
      entityId: initial.entity_id,
      profileId: initial.id,
      images,
      questions: questions.slice(i, i + batchSize),
      store,
      key: process.env.TYPESAFE_API_KEY || "",
      remainingUsd: remaining,
      signal: input.ctx.signal,
      taxonomy,questionVersion,maxQuestions:batchSize,onTiming:(stage,ms)=>timings.push({stage,ms}),
    }).catch(error=>{
      if(!(error instanceof Error)||!['classification_budget_exhausted','aggregate_classification_budget_exhausted'].includes(error.message))throw error;
      return null;
    });
    if(!receipt){
      input.output.productClassification={signature,receipts,timings,status:'budget_exhausted'};
      return;
    }
    receipts.push(receipt);
    remaining -=
      receipt.costUsd ??
      MAX_REQUEST_RESERVATION_USD;
    input.output.productClassification = {
      signature,
      receipts,
      timings,
      status: receipt.status,
    };
    await input.publish("classification:receipt:" + i);
    if (receipt.status !== "completed") break;
  }
  const answers = Object.assign({}, ...receipts.map((r) => r.answers || {}));
  const all =
    receipts.length === Math.ceil(questions.length / batchSize) &&
    receipts.every((r) => r.status === "completed");
  const views = v11?[]:files.map((f, i) => ({
    view:
      answers[questions.find((q) => q.attribute === "photo.view." + i)!.id]
        ?.choice ?? "unknown",
    sha256: f.source.originalSha256,
    viewVerified: false,
    usable: true,
  }));
  const attributes = v11?interpretClassification11(questions,answers).filter(a=>!input.classificationOnly||CLASSIFICATION_FIELDS.has(a.key)):interpretClassification(questions, answers, views, !all);
  input.output.productClassification = {
    signature,
    receipts,
    attributes,
    status: all ? "completed" : "processing_error",
    failure: all?undefined:receipts.at(-1)?.status,
    model: CLASSIFICATION_MODEL,
    taxonomy: taxonomy.version,
    timings,
    unsupported:taxonomy.attributes.filter(a=>!attributes.some(v=>v.key===a.id)).map(a=>({key:a.id,reason:a.knowledge_kind==='supplied'?'requires_supplied_record':'specialist_not_enabled_in_hosted_worker'})),
  };
  if (!all) {
    await input.publish("classification:incomplete");
    return;
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await clothingProfile(await input.actor(), initial.id);
    const document = appendClassification(row.document, {
      runId,
      model: CLASSIFICATION_MODEL,
      taxonomy,questionVersion,
      at: new Date().toISOString(),
      images: files.map((f) => ({
        assetId: f.assetId,
        sha256: f.source.originalSha256,
        viewVerified: false,
      })),
      attributes,
      receipts,
    });
    if (document === row.document) return;
    try {
      const persistenceStart=performance.now();
      await input.publish(
        "classification:profile",
        "processing",
        row.revision,
        document,
      );
      timings.push({stage:'canonical_persistence',ms:performance.now()-persistenceStart});
      await input.publish("classification:timing");
      return;
    } catch (e) {
      if ((e as { code?: string }).code !== "40001" || attempt === 3) throw e;
    }
  }
}
