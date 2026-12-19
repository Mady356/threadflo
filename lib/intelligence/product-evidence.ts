import type { ClothingProfile, Evidence, Observation } from "@/lib/smart-capture/generated/clothing-profile";
import type { ProductKnowledge } from "@/lib/passport/resolved";
import { visualAttributeIntelligence } from './visual-attributes';
import {qualifiedVisualFacts} from './visual-analysis';

export const CUSTOMER_REPLY_TASK = "Prepare a customer reply using reviewed product details";
const MAX_FIELDS = 48;
const MAX_REFERENCES = 12;
const declared = new Set(["supplier_declared", "manufacturer_declared", "label_declared"]);
const observed = new Set([...declared, "measured", "staff_observed"]);
const replyFields = new Map([
  ["colour.primary", { name: "main colour", bases: observed }],
  ["colour.secondary", { name: "secondary colour", bases: observed }],
  ["colour.shade_label", { name: "shade", bases: observed }],
  ["pattern.family", { name: "pattern", bases: observed }],
  ["closure.type", { name: "closure", bases: observed }],
  ["materials.fibre_composition", { name: "fibre composition", bases: declared }],
  ["materials.fabric_name", { name: "material", bases: declared }],
  ["size.label", { name: "labelled size", bases: declared }],
  ["care.instructions", { name: "care guidance", bases: declared }],
]);

function sourceReference(evidence: Evidence) {
  return { id: evidence.evidence_id, kind: evidence.kind,
    ...("asset_id" in evidence ? { assetId: evidence.asset_id } : {}),
    ...("record_id" in evidence ? { recordId: evidence.record_id, revision: evidence.record_version } : {}) };
}

export function productEvidence(input: {
  product: { id: string; title: string; code: string; category: string | null; entity: string };
  knowledge?: ProductKnowledge;
  source?: { id: string; profile: ClothingProfile };
  unavailable?: boolean;
  retrievedAt: string;
}) {
  const { product, knowledge, source, retrievedAt } = input;
  const profile = source?.profile;
  const components = new Map(profile?.components.map(component => [component.component_id, component]));
  const observations = new Map(profile?.observations.map(row => [row.observation_id, row]));
  const evidence = new Map(profile?.evidence.map(row => [row.evidence_id, row]));
  const reviews = new Map(profile?.review_events
    .filter(row => row.action === "accept" && row.observation_id)
    .map(row => [row.observation_id, row]));
  function project(observation: Observation) {
    const ids = observations.get(observation.observation_id)?.evidence_ids ?? observation.evidence_ids;
    const review = reviews.get(observation.observation_id);
    const refs = ids.slice(0, MAX_REFERENCES).map(id => {
      const item = evidence.get(id);
      return item ? sourceReference(item) : { id, kind: "unresolved" as const };
    });
    const value = observation.value;
    return {
      id: observation.observation_id, basis: observation.basis, recordedAt: observation.created_at,
      reviewId: review?.decision_id ?? null, reviewedAt: review?.at ?? null,
      value: observation.availability === "value" && typeof value === "string" && value.length <= 160 ? value : null,
      availability: observation.availability, refs, omittedReferences: Math.max(0, ids.length - refs.length),
    };
  }
  const fields = input.unavailable ? [] : knowledge?.fields ?? [];
  return {
    version: 1 as const, authority: "evidence_only" as const, retrievedAt,
    product: { id: product.id, title: product.title, code: product.code, category: product.category, branch: product.entity },
    visualIntelligence: profile ? visualAttributeIntelligence(profile) : null,
    reviewedVisualFacts: profile ? qualifiedVisualFacts(profile,retrievedAt,false) : null,
    profile: profile && source ? { id: source.id, sourceId: profile.profile_id, revision: profile.revision, scope: profile.subject } : null,
    coverage: { stock: "unavailable", price: "unavailable", transactions: "unavailable" } as const,
    missing: [...(!profile ? ["An exact reviewed profile is unavailable."] : []),
      ...(fields.length > MAX_FIELDS ? ["Additional fields are available in the passport."] : []),
      "Current stock, price and transactions were not read."],
    fields: fields.slice(0, MAX_FIELDS).map(field => {
      const component = components.get(field.target.component_id);
      const region = component?.region_slots.find(slot => slot.region_id === field.target.region_id);
      const label = [component?.label, region?.label].filter(Boolean).join(" / ").slice(0, 100);
      return {
        attribute: field.attribute, target: field.target,
        ...(label && (components.size > 1 || field.target.region_id) ? { targetLabel: label } : {}),
        reviewed: field.selected ? project(field.selected) : null,
        pendingCount: field.suggestions.length, conflictCount: field.conflicts.length || (!field.selected && field.suggestions.length > 1 && new Set(field.suggestions.map(o => JSON.stringify([o.availability,o.value]))).size > 1 ? field.suggestions.length : 0),
      };
    }),
  };
}

export type ProductEvidence = ReturnType<typeof productEvidence>;

export function prepareCustomerReply(bundle: ProductEvidence) {
  const facts = bundle.fields.flatMap(field => {
    const row = field.reviewed;
    const supported = replyFields.get(field.attribute);
    if (!row?.reviewId || !row.value?.trim() || field.conflictCount) return [];
    if (!supported?.bases.has(row.basis)) return [];
    const target = field.targetLabel ? ` for ${field.targetLabel}` : "";
    const value = row.value.trim().replace(/\s+/g, " ").replace(/\.$/, "");
    return [{ observationId: row.id, attribute: field.attribute, target: field.target,
      text: `The ${supported.name}${target} is ${value}.` }];
  });
  const observed = facts.slice(0, 8);
  return {
    text: observed.length ? `Thanks for asking about ${bundle.product.title}. ${observed.map(fact => fact.text).join(" ")}` : null,
    facts: observed,
    missing: [...bundle.missing, ...(bundle.fields.some(field => field.conflictCount) ? ["Conflicting observations were excluded from the reply."] : []),
      ...(!observed.length ? ["No reviewed details support a customer reply for this scope."] : [])],
  };
}
