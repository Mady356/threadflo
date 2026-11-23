import type { IdentityAssociation, IdentityCatalogue, MotifIdentity } from "@/lib/vision/motif-identities";

// Clearly synthetic: these IDs and crops are not business photographs and must never be promoted into a catalogue.
const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;
const box = { kind: "rectangle" as const, x: 0.3, y: 0.3, width: 0.3, height: 0.3 };

function identity(id: string, name: string, patch: Partial<MotifIdentity> = {}): MotifIdentity {
  return { id, working_name: name, description: null, status: "confirmed", canonical_id: null, origin: "reference", seed_reference_id: null, revision: 2, created_by: "synthetic-reviewer", created_at: at(0), confirmed_by: "synthetic-manager", ...patch };
}

function association(id: string, identityId: string, referenceId: string, state: IdentityAssociation["state"], patch: Partial<IdentityAssociation> = {}): IdentityAssociation {
  return { id, identity_id: identityId, reference_id: referenceId, reference_revision: 1, state, rationale: null, decided_by: "synthetic-manager", decided_at: at(1), previous_id: null, superseded_at: null, asset_id: `synthetic-asset-${referenceId}`, geometry: box, description: `Synthetic crop ${referenceId.toUpperCase()}`, reference_removed: false, evidence_eligible: true, ...patch };
}

export function syntheticIdentityCatalogue(): IdentityCatalogue {
  return {
    identities: [
      identity("x", "Synthetic peacock, raised tail", { status: "merged", canonical_id: "y", revision: 4 }),
      identity("y", "Synthetic peacock drawing", { revision: 5 }),
      identity("z", "Synthetic paisley", { status: "proposed", revision: 1 }),
    ],
    associations: [
      association("ax", "x", "a", "accepted"),
      association("by-old", "x", "b", "accepted", { superseded_at: at(3) }),
      association("bx", "x", "b", "removed", { previous_id: "by-old", rationale: "Different feather count", decided_at: at(3) }),
      association("by", "y", "b", "accepted"),
      association("cy", "y", "c", "accepted"),
      association("dy", "y", "d", "uncertain", { evidence_eligible: false }),
      association("ez", "z", "e", "proposed"),
    ],
    references: ["a", "b", "c", "d", "e", "f"].map(id => ({ id, asset_id: `synthetic-asset-${id}`, session_id: `synthetic-session-${id}`, observation_id: `synthetic-observation-${id}`, revision: 1, geometry: box, description: `Synthetic crop ${id.toUpperCase()}`, removed: false, eligible: id !== "d" })),
    aliases: [{ identity_id: "x", alias: "Synthetic mor" }],
    relations: [{ from_identity_id: "x", to_identity_id: "y", kind: "superseded_by", retracted_at: null }],
    events: [
      { id: "e-merge", actor_id: "synthetic-manager", actor_role: "manager", kind: "identity_merged", identity_id: "x", related_identity_id: "y", reference_id: null, association_ids: [], before: { status: "confirmed" }, after: {}, rationale: "Same drawing in a different colour", reverses_event_id: null, created_at: at(5) },
      { id: "e-remove", actor_id: "synthetic-manager", actor_role: "manager", kind: "association_removed", identity_id: "x", related_identity_id: null, reference_id: "b", association_ids: ["bx"], before: { state: "accepted" }, after: {}, rationale: "Different feather count", reverses_event_id: null, created_at: at(3) },
      { id: "e-propose", actor_id: "synthetic-reviewer", actor_role: "purchase", kind: "identity_proposed", identity_id: "x", related_identity_id: null, reference_id: "a", association_ids: ["ax"], before: null, after: {}, rationale: null, reverses_event_id: null, created_at: at(0) },
    ],
  };
}
