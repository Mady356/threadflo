import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { currentViews } from "@/lib/smart-capture/views";
import { detailKey } from "@/lib/passport/shared";

/** Shared evidence projection for all agents. Requires an already authorized complete profile. */
export function visualAttributeIntelligence(
  profile: ClothingProfile,
  asOf?: string,
) {
  if (asOf && !Number.isFinite(Date.parse(asOf)))
    throw Error("invalid_as_of_time");
  const cutoff = asOf ? Date.parse(asOf) : Infinity;
  const observations = profile.observations.filter(
    (o) => (o.classification || o.attribute_key.startsWith("cap.")) && Date.parse(o.created_at) <= cutoff,
  );
  const byId = new Map(
    profile.observations
      .filter((o) => Date.parse(o.created_at) <= cutoff)
      .map((o) => [o.observation_id, o]),
  );
  const accepted = new Map<string, string>();
  for (const e of profile.review_events.filter(
    (e) => Date.parse(e.at) <= cutoff,
  )) {
    const key = detailKey(e.target, e.attribute_key);
    if (e.action === "accept" && e.observation_id)
      accepted.set(key, e.observation_id);
    if (e.action === "clear") accepted.delete(key);
  }
  const active = new Set(currentViews(profile).map((a) => a.asset_id));
  return {
    schema: "threadflo.visual-intelligence.v1",
    authority: "evidence_only",
    subject: profile.subject,
    profileId: profile.profile_id,
    revision: profile.revision,
    asOf: asOf ?? null,
    sourceAvailabilityAsOf: asOf
      ? "not_reconstructable_from_current_photo_selection"
      : "current_selection",
    observations: observations.map((o) => {
      const selectedId = accepted.get(detailKey(o.target, o.attribute_key)),
        selected = selectedId ? byId.get(selectedId) : null;
      const decisions = profile.review_events.filter(
        (e) =>
          e.observation_id === o.observation_id && Date.parse(e.at) <= cutoff,
      );
      const sourceAssets = o.evidence_ids.flatMap((id) => {
        const e = profile.evidence.find((e) => e.evidence_id === id);
        return e && "asset_id" in e && e.asset_id ? [e.asset_id] : [];
      });
      return {
        id: o.observation_id,
        attribute: o.attribute_key,
        target: o.target,
        value: o.value,
        availability: o.availability,
        basis: o.basis,
        provenance: o.classification,
        recordedAt: o.created_at,
        sourceAssets,
        sourceCurrentlyActive: sourceAssets.every((id) => active.has(id)),
        reviewStatus:
          selectedId === o.observation_id
            ? "human_confirmed"
            : decisions.some((e) => e.action === "reject")
              ? "rejected"
              : "suggested",
        authoritativeValue: selected?.value ?? null,
        authoritativeObservationId: selectedId ?? null,
        conflictsWithConfirmed: Boolean(
          selected &&
          JSON.stringify(selected.value) !== JSON.stringify(o.value),
        ),
        supersedes: o.supersedes_observation_id,
        reviews: decisions,
      };
    }),
    limitations: [
      "No stock, sales or margin is inferred from photographs.",
      "Provider confidence is uncalibrated.",
      "Use complete stored history for point-in-time queries; compact UI copies omit older observations.",
    ],
  };
}
