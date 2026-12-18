import sharp from "sharp";
import {
  DINO_MODEL,
  DINO_VERSION,
  embedPinnedRegion,
} from "../visual-decomposition/pretrained";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import type { OperationalActor } from "./operational/authz";
import { type GarmentJob } from "./garment-queue";
import {
  captureAsset,
  captureCheck,
  captureDB,
  clothingProfile,
  sourceBytes,
} from "./smart-capture";
import { capMatchEnabled } from "./cap-match-scope";
import { currentViews } from "../smart-capture/views";
import type {
  CapCandidate,
  CapDesignMatch,
} from "../smart-capture/generated/clothing-profile";
import { CAP_PROTOCOL, decideCaps } from "../vision/caps/decision";
import { compareCaps, providerImage, unanswered } from "../vision/caps/jev";
import { matchingEmbedding } from "../visual-decomposition/similarity";
import { cosineSimilarity } from "../visual-decomposition/engine";
import type { Decomposition } from "../visual-decomposition/contracts";
import type { WorkerContext } from "./garment-worker";
import { mapConcurrent } from "../async-work";
import { UUID } from "./sales-workspace";

const space = {
  modelId: DINO_MODEL,
  modelVersion: DINO_VERSION,
  dimension: 384,
  level: "whole",
} as const;
type Reference = {
  productId: string;
  assetId: string;
  profileId: string;
  garmentJobId: string;
  sha256: string;
};
type Gallery = {
  businessId: string;
  entityId: string;
  externalProcessingAuthorized: true;
  references: Reference[];
};

export async function readGallery(businessId: string, entityId: string) {
  const file = process.env.THREADFLO_CAP_GALLERY_FILE;
  if (
    !file ||
    !capMatchEnabled(businessId, entityId) ||
    !process.env.TYPESAFE_API_KEY
  )
    throw Error("Cap matching not configured");
  const bytes = await readFile(file);
  const data: Gallery = JSON.parse(bytes.toString("utf8"));
  if (
    data.businessId !== businessId ||
    data.entityId !== entityId ||
    data.externalProcessingAuthorized !== true ||
    !Array.isArray(data.references) ||
    data.references.length < 1 ||
    data.references.length > 60 ||
    data.references.some(
      (r) =>
        !r ||
        ![r.assetId, r.productId, r.profileId, r.garmentJobId].every(
          (v) => typeof v === "string" && UUID.test(v),
        ) ||
        !/^[a-f0-9]{64}$/.test(r.sha256),
    ) ||
    new Set(data.references.map((r) => r.assetId)).size !==
      data.references.length
  )
    throw Error("Invalid cap reference gallery");
  return {
    references: data.references,
    version: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function checkedReference(
  actor: OperationalActor,
  entity: string,
  ref: Reference,
) {
  const asset = await captureAsset(actor, ref.assetId);
  if (
    asset.entity_id !== entity ||
    asset.target_type !== "product" ||
    asset.target_id !== ref.productId ||
    asset.mode !== "product" ||
    asset.status !== "stored" ||
    asset.metadata?.original?.sha256 !== ref.sha256
  )
    throw Error("Reference source changed");
  const profile = await clothingProfile(actor, ref.profileId);
  if (
    profile.entity_id !== entity ||
    profile.target_type !== "product" ||
    profile.target_id !== ref.productId ||
    !currentViews(profile.document).some((a) => a.asset_id === ref.assetId)
  )
    throw Error("Reference is no longer active");
  return asset;
}

async function rankGallery(
  actor: OperationalActor,
  entity: string,
  refs: Reference[],
  vector: number[],
  identity: {
    sourceAssetId: string;
    originalSha256: string;
    preprocessing: string;
  },
) {
  const eligible = refs.filter(
    (r) =>
      r.assetId !== identity.sourceAssetId &&
      r.sha256 !== identity.originalSha256,
  );
  const rows = await mapConcurrent(eligible, 4, async (ref) => {
    await checkedReference(actor, entity, ref);
    // Load only the designated asset's stored DINO input and embeddings from its scoped job.
    const view = 'output->views->"' + ref.assetId + '"';
    const run = captureCheck(
      await captureDB()
        .from("visual_pipeline_runs")
        .select(
          "job_input,identity:" +
            view +
            "->featureIdentity,embeddings:" +
            view +
            "->embeddings",
        )
        .eq("id", ref.garmentJobId)
        .eq("business_id", actor.businessId)
        .eq("lease_protocol", 1)
        .eq("status", "needs_review")
        .maybeSingle(),
    ) as unknown as {
      job_input: { profileId: string };
      identity: Decomposition["featureIdentity"];
      embeddings: Decomposition["embeddings"];
    } | null;
    if (
      !run ||
      run.job_input.profileId !== ref.profileId ||
      run.identity?.sourceAssetId !== ref.assetId ||
      run.identity.originalSha256 !== ref.sha256 ||
      run.identity.preprocessing !== identity.preprocessing ||
      !Array.isArray(run.embeddings)
    ) {
      throw Error("Reference embedding provenance mismatch");
    }
    const referenceVector = matchingEmbedding(
      { embeddings: run.embeddings } as Decomposition,
      space,
    );
    if (!referenceVector) throw Error("Reference DINO vector unavailable");
    const product = captureCheck(
      await captureDB()
        .from("products")
        .select("title,internal_code")
        .eq("id", ref.productId)
        .eq("business_group_id", actor.businessGroupId)
        .eq("current_entity_id", entity)
        .single(),
    );
    return {
      ...unanswered,
      product_id: ref.productId,
      asset_id: ref.assetId,
      reference_sha256: ref.sha256,
      title: String(product.title || product.internal_code || ref.productId),
      similarity: Math.min(
        1,
        Math.max(-1, cosineSimilarity(vector, referenceVector.vector)),
      ),
    };
  });
  rows.sort(
    (a, b) =>
      b.similarity - a.similarity || a.asset_id.localeCompare(b.asset_id),
  );
  const designs = new Map<string, CapCandidate>();
  for (const row of rows)
    if (!designs.has(row.product_id)) designs.set(row.product_id, row);
  // The schema generates a union of tuples of length 0–5.
  return [...designs.values()].slice(0, 5) as CapDesignMatch["candidates"];
}

export async function runCapComparison(
  actor: OperationalActor,
  entity: string,
  job: GarmentJob,
  ctx: WorkerContext,
  assetId: string,
  bytes: Buffer,
  source: { originalSha256: string; preprocessing: string },
  output: Record<string, any>,
) {
  if (job.job_input.capQueryAssetId !== assetId)
    throw Error("Cap source mismatch");
  const gallery = await readGallery(actor.businessId, entity);
  const checkpoint = (step: string) =>
    ctx.publish(job.claim_token + ":cap:" + step, {
      output,
      stages: job.stages,
    });
  const hash = source.originalSha256;
  let result: CapDesignMatch = output.capMatch;
  if (result) {
    if (
      result.gallery_version !== gallery.version ||
      result.source_sha256 !== hash ||
      result.asset_id !== assetId ||
      result.run_id !== job.id ||
      result.protocol !== CAP_PROTOCOL
    )
      throw Error("Cap input changed");
  } else {
    const meta = await sharp(bytes).metadata();
    if (!meta.width || !meta.height) throw Error("Invalid query dimensions");
    const query = await embedPinnedRegion(bytes, {
      x: 0,
      y: 0,
      width: meta.width,
      height: meta.height,
    });
    ctx.signal.throwIfAborted();
    if (!query?.checkpointVerified)
      throw Error("Query DINO vector unavailable");
    result = {
      run_id: job.id,
      asset_id: assetId,
      source_sha256: hash,
      protocol: CAP_PROTOCOL,
      gallery_version: gallery.version,
      created_at: new Date().toISOString(),
      outcome: "processing_error",
      suggested_product_id: null,
      candidates: await rankGallery(
        actor,
        entity,
        gallery.references,
        query.vector,
        { ...source, sourceAssetId: assetId },
      ),
    };
    output.capMatch = result;
    await checkpoint("ranked");
  }
  const left = await providerImage(bytes);
  for (const candidate of result.candidates) {
    ctx.signal.throwIfAborted();
    if (
      candidate.answer === "same_design" ||
      candidate.answer === "provider_error"
    )
      break;
    if (candidate.answer !== "unassessed") continue;
    // A lost worker after dispatch has an unknown paid outcome. Never resubmit it on lease recovery.
    if (output.capPendingAssetId === candidate.asset_id) {
      candidate.answer = "provider_error";
      delete output.capPendingAssetId;
      await checkpoint("unknown:" + candidate.asset_id);
      break;
    }
    const profile = await clothingProfile(actor, job.job_input.profileId);
    if (!currentViews(profile.document).some((a) => a.asset_id === assetId))
      throw Error("sources_changed");
    await captureAsset(actor, assetId);
    const ref = gallery.references.find(
      (r) => r.assetId === candidate.asset_id,
    )!;
    const row = await checkedReference(actor, entity, ref);
    const original = await sourceBytes(actor, row);
    if (createHash("sha256").update(original).digest("hex") !== ref.sha256)
      throw Error("Reference bytes changed");
    const right = await providerImage(original);
    output.capPendingAssetId = ref.assetId;
    await checkpoint("dispatch:" + ref.assetId);
    const receipt = await compareCaps(
      left,
      right,
      process.env.TYPESAFE_API_KEY!,
      ctx.signal,
    );
    Object.assign(candidate, receipt);
    delete output.capPendingAssetId;
    await checkpoint("receipt:" + ref.assetId);
    if (receipt.answer === "same_design" || receipt.answer === "provider_error")
      break;
  }
  Object.assign(result, decideCaps(result.candidates));
  return result;
}
