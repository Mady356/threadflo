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
import { CAP_TAXONOMY } from "@/lib/vision/category/taxonomy";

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
  return (
    (process.env.THREADFLO_CLASSIFICATION_PUBLIC_SHA256S || "")
      .split(",")
      .includes(hash) && /^[a-f0-9]{64}$/.test(hash)
  );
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
      const rows = captureCheck(
        await table()
          .upsert(
            {
              business_id: actor.businessId,
              entity_id: entity,
              profile_id: profileId,
              request_key: record.key,
              receipt: record,
            },
            {
              onConflict: "business_id,entity_id,profile_id,request_key",
              ignoreDuplicates: true,
            },
          )
          .select("request_key"),
      );
      return !!rows.length;
    },
    async put(record) {
      captureCheck(
        await scope(table().update({ receipt: record })).eq(
          "request_key",
          record.key,
        ),
      );
    },
  };
}
export async function enrichCapturedProduct(input: {
  job: GarmentJob;
  ctx: WorkerContext;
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
  const questions = classificationQuestions(CAP_TAXONOMY, files.length);
  const signature = classificationDigest([
    actor.businessId,
    initial.entity_id,
    initial.id,
    files.map((f) => f.source.originalSha256),
    CAP_TAXONOMY,
    questions,
    CLASSIFICATION_MODEL,
    QUESTION_VERSION,
    CLASSIFICATION_PREPROCESS,
  ]);
  const runId = "classification:" + signature;
  if (initialProfile.analysis_runs.some((r) => r.run_id === runId)) return;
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
  for (let i = 0; i < questions.length; i += 8) {
    const current = await clothingProfile(await input.actor(), initial.id),
      active = new Set(currentViews(current.document).map((a) => a.asset_id));
    if (files.some((f) => !active.has(f.assetId)))
      throw Error("sources_changed");
    const receipt = await requestClassification({
      businessId: actor.businessId,
      entityId: initial.entity_id,
      profileId: initial.id,
      images,
      questions: questions.slice(i, i + 8),
      store,
      key: process.env.TYPESAFE_API_KEY || "",
      remainingUsd: remaining,
      signal: input.ctx.signal,
    });
    receipts.push(receipt);
    remaining -=
      receipt.costUsd ??
      (receipt.status === "http_error" ? 0 : MAX_REQUEST_RESERVATION_USD);
    input.output.productClassification = {
      signature,
      receipts,
      status: receipt.status,
    };
    await input.publish("classification:receipt:" + i);
    if (receipt.status !== "completed") break;
  }
  const answers = Object.assign({}, ...receipts.map((r) => r.answers || {}));
  const all =
    receipts.length === Math.ceil(questions.length / 8) &&
    receipts.every((r) => r.status === "completed");
  const views = files.map((f, i) => ({
    view:
      answers[questions.find((q) => q.attribute === "photo.view." + i)!.id]
        ?.choice ?? "unknown",
    sha256: f.source.originalSha256,
    viewVerified: false,
    usable: true,
  }));
  const attributes = interpretClassification(questions, answers, views, !all);
  input.output.productClassification = {
    signature,
    receipts,
    attributes,
    status: all ? "completed" : "processing_error",
    model: CLASSIFICATION_MODEL,
    taxonomy: CAP_TAXONOMY.version,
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
      await input.publish(
        "classification:profile",
        "processing",
        row.revision,
        document,
      );
      return;
    } catch (e) {
      if ((e as { code?: string }).code !== "40001" || attempt === 3) throw e;
    }
  }
}
