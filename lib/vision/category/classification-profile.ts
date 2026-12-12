import type {
  ClothingProfile,
  Observation,
} from "@/lib/smart-capture/generated/clothing-profile";
import { validateProfile } from "@/lib/smart-capture/validation";
import { currentViews } from "@/lib/smart-capture/views";
import {
  CAP_TAXONOMY,
  attributeById,
  type AttributeTaxonomy,
} from "./taxonomy";
import { QUESTION_VERSION, type ClassifiedAttribute } from "./classification";
import type { ClassificationReceipt } from "./classification-provider";

/** Enrich the existing append-only profile; never select an attribute or mutate identity. */
export function appendClassification(
  profile: ClothingProfile,
  input: {
    runId: string;
    taxonomy?: AttributeTaxonomy;
    questionVersion?: string;
    model: string;
    at: string;
    images: {
      assetId: string;
      sha256: string;
      viewVerified: boolean;
      bbox?: { x: number; y: number; width: number; height: number };
      derivedSha256?: string;
      recipe?: string;
    }[];
    attributes: ClassifiedAttribute[];
    receipts: ClassificationReceipt[];
  },
) {
  const taxonomy = input.taxonomy ?? CAP_TAXONOMY;
  const questionVersion = input.questionVersion ?? QUESTION_VERSION;
  if (profile.analysis_runs.some((r) => r.run_id === input.runId))
    return profile;
  const active = new Set(currentViews(profile).map((a) => a.asset_id));
  if (!input.images.length || input.images.some((i) => !active.has(i.assetId)))
    throw Error("sources_changed");
  const component = profile.components.find((c) => c.role === "primary");
  if (component?.category !== "cap")
    throw Error("classification_category_requires_confirmation");
  const p = structuredClone(profile);
  const evidenceIds = input.images.map((image, i) => {
    const evidenceId = input.runId + ":image:" + i;
    p.evidence.push({
      evidence_id: evidenceId,
      kind: "image_region",
      asset_id: image.assetId,
      page_number: null,
      bbox: image.bbox ?? null,
      description: image.bbox
        ? "Derived region of the original photo; coordinates map to that source. Hidden surfaces remain unknown."
        : "Original full-frame photographic evidence; hidden surfaces remain unknown.",
    });
    return evidenceId;
  });
  p.analysis_runs.push({
    run_id: input.runId,
    asset_ids: input.images.map((i) => i.assetId) as [string, ...string[]],
    model_version: input.model,
    prompt_version: questionVersion,
    pipeline_version: "product-classification-v1",
    status: "completed",
    created_at: input.at,
  });
  for (const [i, value] of input.attributes.entries()) {
    const a = attributeById(value.key, taxonomy);
    if (!a || value.status === "unsupported" || value.status === "api_error")
      continue;
    if (a.knowledge_kind === "supplied")
      throw Error("model_cannot_establish_commercial_fact");
    const availability =
      value.status === "proposed"
        ? "value"
        : taxonomy.version === "1.1.0"
          ? value.reason === "not_applicable"
            ? "not_applicable"
            : ["hidden", "too_small"].includes(value.reason ?? "")
              ? "not_visible"
              : "unknown"
          : "not_visible";
    const target = { component_id: component.component_id, region_id: null };
    const prior = p.observations
      .filter(
        (o) =>
          o.attribute_key === value.key &&
          o.target.component_id === target.component_id &&
          o.target.region_id === null &&
          o.producer.kind === "model",
      )
      .at(-1);
    p.observations.push({
      observation_id: input.runId + ":o" + i,
      target,
      attribute_key: value.key,
      availability,
      value: availability === "value" ? value.value : null,
      basis: availability === "value" ? "visual_inference" : "unestablished",
      evidence_ids: evidenceIds,
      confidence_band: null,
      producer: { kind: "model", actor_id: input.model },
      run_id: input.runId,
      created_at: input.at,
      raw_text: value.reason || a.definition,
      supersedes_observation_id: prior?.observation_id ?? null,
      classification: {
        taxonomy_id: taxonomy.id,
        taxonomy_version: taxonomy.version,
        question_version: questionVersion,
        knowledge_kind: a.knowledge_kind,
        ownership: a.ownership,
        confidence: value.confidence,
        confidence_calibrated: false,
        source_sha256s: input.images.map((i) => i.sha256),
        view_labels_verified: input.images.every((i) => i.viewVerified),
        provider_request_ids: input.receipts.flatMap((r) =>
          r.requestId ? [r.requestId] : [],
        ),
        status_reason: value.reason,
        ...(input.images.some((i) => i.derivedSha256)
          ? {
              source_derivations: input.images
                .filter((i) => i.derivedSha256)
                .map((i) => ({
                  parent_sha256: i.sha256,
                  derived_sha256: i.derivedSha256!,
                  bbox: i.bbox ?? null,
                  recipe: i.recipe ?? "unspecified",
                })),
            }
          : {}),
      },
    } as Observation);
  }
  p.revision++;
  return validateProfile(p);
}
