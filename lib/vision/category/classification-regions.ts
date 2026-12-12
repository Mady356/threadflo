import type {
  ClothingProfile,
  Observation,
} from "@/lib/smart-capture/generated/clothing-profile";
import { validateProfile } from "@/lib/smart-capture/validation";
import { appendClassification } from "./classification-profile";
import { CAP_TAXONOMY_11, attributeById } from "./taxonomy";
type Box = { x: number; y: number; width: number; height: number };
/** Localized proposals stay in canonical component regions/evidence/history, never another attribute authority. */
export function appendLocalizedDecorations(
  profile: ClothingProfile,
  input: Omit<
    Parameters<typeof appendClassification>[1],
    "attributes" | "taxonomy"
  > & { regions: { id: string; assetId: string; box: Box }[] },
) {
  if (input.regions.length > 24) throw Error("decoration_region_limit");
  if (profile.analysis_runs.some((r) => r.run_id === input.runId))
    return profile;
  const p = appendClassification(profile, {
    ...input,
    attributes: [],
    taxonomy: CAP_TAXONOMY_11,
  });
  const component = p.components.find((c) => c.role === "primary")!;
  const ids: string[] = [];
  const evidenceIds: string[] = [];
  for (const [i, r] of input.regions.entries()) {
    if (
      !input.images.some((a) => a.assetId === r.assetId) ||
      component.region_slots.some((x) => x.region_id === r.id) ||
      ids.includes(r.id)
    )
      throw Error("decoration_region_source_mismatch");
    component.region_slots.push({
      region_id: r.id,
      kind: "decoration",
      label: "Decoration " + (i + 1),
    });
    ids.push(r.id);
    const id = input.runId + ":region-evidence:" + i;
    evidenceIds.push(id);
    p.evidence.push({
      evidence_id: id,
      kind: "image_region",
      asset_id: r.assetId,
      page_number: null,
      bbox: r.box,
      description:
        "Unreviewed separate decoration candidate on the original image; no identity or technique established.",
    });
  }
  if (ids.length) {
    const a = attributeById("cap.decoration.instances", CAP_TAXONOMY_11)!;
    p.observations.push({
      observation_id: input.runId + ":instances",
      target: { component_id: component.component_id, region_id: null },
      attribute_key: a.id,
      availability: "value",
      value: ids,
      basis: "visual_inference",
      evidence_ids: evidenceIds,
      confidence_band: null,
      producer: { kind: "model", actor_id: input.model },
      run_id: input.runId,
      created_at: input.at,
      raw_text:
        "Bounded unreviewed region inventory; additional hidden decorations may exist.",
      supersedes_observation_id: null,
      classification: {
        taxonomy_id: CAP_TAXONOMY_11.id,
        taxonomy_version: "1.1.0",
        question_version: input.questionVersion ?? "cap-regions-1.1.0",
        knowledge_kind: a.knowledge_kind,
        ownership: a.ownership,
        confidence: null,
        confidence_calibrated: false,
        source_sha256s: input.images.map((i) => i.sha256),
        view_labels_verified: false,
        provider_request_ids: input.receipts.flatMap((r) =>
          r.requestId ? [r.requestId] : [],
        ),
        status_reason: "explicit_visible_region; review_required",
      },
    } as Observation);
  }
  return validateProfile(p);
}
