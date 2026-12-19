import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { resolveProductKnowledge } from "./resolved";
import { detailKey } from "./shared";
import { currentViews, mainPhoto } from "@/lib/smart-capture/views";
/** Presentation copy only. Complete append-only history remains in storage and
 * is available through the same authorized passport API's history view. */
export function compactPassportProfile(
  profile: ClothingProfile,
): ClothingProfile {
  const p = structuredClone(profile),
    fields = resolveProductKnowledge(profile).fields;
  const ids = new Set(
    fields.flatMap((f) => [
      ...(f.selected ? [f.selected.observation_id] : []),
      ...f.suggestions.slice(-3).map((o) => o.observation_id),
    ]),
  );
  p.observations = p.observations.filter((o) => ids.has(o.observation_id));
  const evidence = new Set(p.observations.flatMap((o) => o.evidence_ids));
  p.evidence = p.evidence.filter((e) => evidence.has(e.evidence_id));
  const selected = new Set(
    fields.flatMap((f) => (f.selected ? [f.selected.observation_id] : [])),
  );
  const decisions = new Map<string, ClothingProfile["review_events"][number]>();
  for (const e of p.review_events)
    if (
      e.action === "clear" ||
      (e.action === "accept" && selected.has(e.observation_id!))
    )
      decisions.set(detailKey(e.target, e.attribute_key), e);
  p.review_events = Array.from(decisions.values()).sort(
    (a, b) => a.sequence - b.sequence,
  );
  const gallery = currentViews(profile)
    .filter((a) => a.kind === "image")
    .map((a) => a.asset_id);
  p.photo_selection = {
    active_ids: gallery,
    main_id: mainPhoto(profile)?.asset_id || null,
  };
  const retained = new Set([
    ...gallery,
    ...(p.cap_design_matches || []).map(match => match.asset_id),
    ...p.evidence.flatMap((e) =>
      "asset_id" in e && e.asset_id ? [e.asset_id] : [],
    ),
  ]);
  p.assets = p.assets.filter((a) => retained.has(a.asset_id));
  p.analysis_runs = [];
  return p;
}
