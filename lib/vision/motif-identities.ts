import type { RegionGeometry } from "@/lib/vision/region-geometry";

// Phase 4 analytical motif identities. A human decides every identity and association; a retrieval score is context only.

export function motifIdentitiesEnabled() {
  return process.env.THREADFLO_MOTIF_IDENTITIES === "1";
}

export const IDENTITY_ACTIONS = ["propose", "confirm", "associate", "rename", "alias", "relate", "merge", "unmerge", "split", "unsplit", "archive"] as const;
export type IdentityAction = (typeof IDENTITY_ACTIONS)[number];
const GOVERNED: IdentityAction[] = ["confirm", "rename", "merge", "unmerge", "split", "unsplit", "archive"];
const REVIEWERS = ["owner", "admin", "manager", "purchase"];
const GOVERNORS = ["owner", "admin", "manager"];

export type IdentityStatus = "proposed" | "confirmed" | "merged" | "archived";
export type AssociationState = "proposed" | "uncertain" | "accepted" | "rejected" | "removed";

export type MotifIdentity = {
  id: string;
  working_name: string;
  description: string | null;
  status: IdentityStatus;
  canonical_id: string | null;
  origin: "reference" | "split";
  seed_reference_id: string | null;
  revision: number;
  created_by: string;
  created_at: string;
  confirmed_by: string | null;
};

export type IdentityAssociation = {
  id: string;
  identity_id: string;
  reference_id: string;
  reference_revision: number;
  state: AssociationState;
  rationale: string | null;
  decided_by: string | null;
  decided_at: string;
  previous_id: string | null;
  superseded_at: string | null;
  asset_id: string;
  geometry: RegionGeometry;
  description: string | null;
  reference_removed: boolean;
  evidence_eligible: boolean;
};

export type IdentityEvent = {
  id: string;
  actor_id: string | null;
  actor_role: string;
  kind: string;
  identity_id: string;
  related_identity_id: string | null;
  reference_id: string | null;
  association_ids: string[];
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  rationale: string | null;
  reverses_event_id: string | null;
  created_at: string;
};

export type CatalogueReference = { id: string; asset_id: string; session_id: string; observation_id: string; revision: number; geometry: RegionGeometry; description: string | null; removed: boolean; eligible: boolean };

export type IdentityCatalogue = {
  identities: MotifIdentity[];
  associations: IdentityAssociation[];
  references: CatalogueReference[];
  aliases: { identity_id: string; alias: string }[];
  relations: { from_identity_id: string; to_identity_id: string; kind: string; retracted_at: string | null }[];
  events: IdentityEvent[];
};

export function canDecide(role: string, action: IdentityAction, state?: AssociationState) {
  if (!REVIEWERS.includes(role)) return false;
  if (GOVERNED.includes(action) || (action === "associate" && (state === "accepted" || state === "removed"))) return GOVERNORS.includes(role);
  return true;
}

// Follows merge redirects so an old UUID still opens the identity that replaced it.
export function resolveIdentity(identities: MotifIdentity[], id: string) {
  const byId = new Map(identities.map(identity => [identity.id, identity]));
  const path: string[] = [];
  let cursor = byId.get(id);
  while (cursor && !path.includes(cursor.id)) {
    path.push(cursor.id);
    if (!cursor.canonical_id) return { requested: id, canonical: cursor, path, historical: path.length > 1 };
    cursor = byId.get(cursor.canonical_id);
  }
  return null;
}

export function currentAssociations(catalogue: Pick<IdentityCatalogue, "associations">) {
  return catalogue.associations.filter(association => !association.superseded_at);
}

export function identityView(catalogue: IdentityCatalogue, id: string) {
  const resolved = resolveIdentity(catalogue.identities, id);
  if (!resolved) return null;
  const canonical = resolved.canonical;
  // Identities merged into this one keep their own rows; their accepted crops count here while the merge stands.
  const members = catalogue.identities.filter(identity => resolveIdentity(catalogue.identities, identity.id)?.canonical.id === canonical.id).map(identity => identity.id);
  const live = currentAssociations(catalogue).filter(association => members.includes(association.identity_id));
  const accepted = live.filter(association => association.state === "accepted");
  const related = (event: IdentityEvent) => members.includes(event.identity_id) || (event.related_identity_id !== null && members.includes(event.related_identity_id));
  return {
    requested: resolved.requested,
    historical: resolved.historical,
    identity: canonical,
    mergedIdentityIds: members.filter(member => member !== canonical.id),
    aliases: catalogue.aliases.filter(alias => members.includes(alias.identity_id)).map(alias => alias.alias),
    acceptedCount: accepted.length,
    representative: accepted.filter(association => association.evidence_eligible).slice(0, 4),
    needsReview: live.filter(association => association.state !== "removed" && association.state !== "rejected" && !association.evidence_eligible),
    pending: live.filter(association => association.state === "proposed" || association.state === "uncertain"),
    directAccepted: accepted.filter(association => association.identity_id === canonical.id),
    recent: catalogue.events.filter(related).slice(0, 10),
    structural: catalogue.events.filter(event => related(event) && ["identity_merged", "merge_reversed", "identity_split", "split_reversed"].includes(event.kind)),
    relations: catalogue.relations.filter(relation => !relation.retracted_at && (members.includes(relation.from_identity_id) || members.includes(relation.to_identity_id))),
  };
}

export type RetrievalCandidate = { referenceId: string; cosine: number };

// Maps gallery neighbours to identities a person already accepted. The score is shown as context and never decides.
export function suggestIdentities(catalogue: IdentityCatalogue, candidates: RetrievalCandidate[]) {
  const accepted = currentAssociations(catalogue).filter(association => association.state === "accepted");
  const seen = new Set<string>();
  const suggestions: { identityId: string; workingName: string; viaReferenceId: string; cosine: number; scoreInterpretation: "uncalibrated_ranking"; identityAccepted: false }[] = [];
  for (const candidate of candidates) {
    const link = accepted.find(association => association.reference_id === candidate.referenceId);
    const resolved = link && resolveIdentity(catalogue.identities, link.identity_id);
    if (!resolved || resolved.canonical.status !== "confirmed" || seen.has(resolved.canonical.id)) continue;
    seen.add(resolved.canonical.id);
    suggestions.push({ identityId: resolved.canonical.id, workingName: resolved.canonical.working_name, viaReferenceId: candidate.referenceId, cosine: candidate.cosine, scoreInterpretation: "uncalibrated_ranking", identityAccepted: false });
  }
  return suggestions;
}
