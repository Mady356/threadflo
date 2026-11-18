import type {
  ClothingProfile,
  Observation,
  Target,
} from "@/lib/smart-capture/generated/clothing-profile";
import { agreedSuggestion, passportDetails, detailKey, label } from "./shared";
import { currentViews } from "@/lib/smart-capture/views";
export type ResolvedField = {
  key: string;
  target: Target;
  attribute: string;
  selected: Observation | null;
  suggestions: Observation[];
  conflicts: Observation[];
};
export type ProductKnowledge = {
  version: 1;
  scope: ClothingProfile["subject"] | null;
  revision: number | null;
  fields: ResolvedField[];
  legacy: {
    status: "available" | "unavailable";
    claims: Record<string, unknown>[];
  };
};
/** Reviewed values win. Multiple incompatible pending values require explicit review. */
export function productUIProjection(knowledge: ProductKnowledge) {
  return knowledge.fields.map(f => {
    const pending = agreedSuggestion(f.suggestions);
    const observation = f.selected ?? pending;
    return { key: f.key, target: f.target, attribute: f.attribute, value: observation?.value ?? null,
      availability: observation?.availability ?? 'unknown',
      status: f.selected ? 'reviewed' : pending ? 'suggested' : f.suggestions.length ? 'conflict' : 'unknown',
      observationId: observation?.observation_id ?? null };
  });
}
export function knowledgeDetails(knowledge: ProductKnowledge) {
  const selected = new Map<string, Observation>(), suggestions = new Map<string, Observation>();
  const disagreements = new Map<string, Observation[]>();
  for (const field of knowledge.fields) {
    if (field.selected) selected.set(field.key, field.selected);
    const pending = agreedSuggestion(field.suggestions);
    if (pending) suggestions.set(field.key, pending);
    else if (field.suggestions.length) disagreements.set(field.key, field.suggestions);
  }
  return { selected, suggestions, disagreements };
}
/** Canonical human selection is authoritative at its exact scope. Legacy claims
 * remain attributable, never copied into every region or promoted by recency. */
export function resolveProductKnowledge(
  profile: ClothingProfile | null,
  legacy: ProductKnowledge["legacy"] = { status: "available", claims: [] },
): ProductKnowledge {
  if (!profile)
    return { version: 1, scope: null, revision: null, fields: [], legacy };
  const projection = passportDetails(profile),
    groups = new Map<string, Observation[]>(),
    active = new Set(currentViews(profile).map((a) => a.asset_id));
  for (const o of profile.observations) {
    const key = detailKey(o.target, o.attribute_key);
    const rows = groups.get(key) || [];
    rows.push(o);
    groups.set(key, rows);
  }
  const fields = Array.from(groups, ([key, rows]) => {
    const selected = projection.selected.get(key) || null;
    // Superseded human selections remain history, never a new pending proposal.
    const rejected = new Set(
      profile.review_events.map((e) => e.observation_id),
    );
    const clearedAt = profile.review_events
      .filter(
        (e) =>
          e.action === "clear" && detailKey(e.target, e.attribute_key) === key,
      )
      .at(-1)?.at;
    const suggestions = rows.filter(
      (o) =>
        o.observation_id !== selected?.observation_id &&
        !rejected.has(o.observation_id) &&
        (!clearedAt || o.created_at > clearedAt) &&
        !o.evidence_ids.some((id) => {
          const e = profile.evidence.find((e) => e.evidence_id === id);
          return e && "asset_id" in e && e.asset_id && !active.has(e.asset_id);
        }),
    );
    return {
      key,
      target: rows[0].target,
      attribute: rows[0].attribute_key,
      selected,
      suggestions,
      conflicts: selected
        ? suggestions.filter(
            (o) =>
              o.availability === "value" &&
              JSON.stringify(o.value) !== JSON.stringify(selected.value),
          )
        : [],
    };
  });
  return {
    version: 1,
    scope: profile.subject,
    revision: profile.revision,
    fields,
    legacy,
  };
}
export function productFactsText(title: string, knowledge: ProductKnowledge) {
  const values = knowledge.fields
    .filter((f) => f.selected)
    .map((f) => {
      const o = f.selected!;
      return `${label(f.attribute)} (${f.target.component_id}${f.target.region_id ? ` / ${f.target.region_id}` : " / whole component"}): ${o.availability === "value" ? label(o.value) : label(o.availability)} — reviewed; basis: ${label(o.basis)}.`;
    });
  return `${title}\n${values.length ? values.join("\n") : "No reviewed visual attributes recorded for this exact scope."}\nPending suggestions are not confirmed facts. Stock and transaction totals remain in their operational reports.${knowledge.legacy.status === "unavailable" ? " Legacy knowledge is currently unavailable." : ""}`;
}
export function validateProductKnowledge(value: unknown): ProductKnowledge {
  const v = value as ProductKnowledge;
  if (
    !v ||
    v.version !== 1 ||
    !Array.isArray(v.fields) ||
    !v.legacy ||
    !["available", "unavailable"].includes(v.legacy.status) ||
    !Array.isArray(v.legacy.claims)
  )
    throw Error("Invalid resolved product contract");
  for (const f of v.fields)
    if (
      typeof f.attribute !== "string" ||
      !f.target ||
      typeof f.target.component_id !== "string" ||
      !Array.isArray(f.suggestions) ||
      !Array.isArray(f.conflicts) ||
      f.key !== detailKey(f.target, f.attribute)
    )
      throw Error("Invalid scoped product field");
  return v;
}
