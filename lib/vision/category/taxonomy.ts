import cap from "./taxonomies/cap.v1.json";
import cap11 from "./taxonomies/cap.v1.1.json";
import type { EvidenceSource, VisualProtocol } from "./protocol";
import { CAP_V0 } from "./cap";

export type TaxonomyAttribute = {
  id: string;
  name: string;
  definition: string;
  classification_criteria: string;
  permitted_values: string[] | { type: string; [key: string]: unknown };
  selection: "single" | "multiple";
  categories: string[];
  photographic_views: string[];
  view_requirement: string;
  evidence_sources: string[];
  ownership: "product" | "variant" | "photograph";
  knowledge_kind: "observable" | "calculated" | "inferred" | "supplied";
  region: string | null;
  aliases: string[];
  unknown_policy: string;
  downstream_use: string;
  review_required: boolean;
};
export type AttributeTaxonomy = {
  schema: string;
  id: string;
  version: string;
  status: string;
  attributes: TaxonomyAttribute[];
  sources: string[];
};
export const CAP_TAXONOMY = cap as AttributeTaxonomy;
export const CAP_TAXONOMY_11 = cap11 as AttributeTaxonomy;
export function taxonomyVersion(version:string){return version===CAP_TAXONOMY.version?CAP_TAXONOMY:version===CAP_TAXONOMY_11.version?CAP_TAXONOMY_11:null;}
export const attributeById = (id: string, taxonomy = CAP_TAXONOMY) =>
  taxonomy.attributes.find((a) => a.id === id);

export function taxonomyProblems(t: AttributeTaxonomy) {
  const errors: string[] = [];
  const seen = new Set<string>();
  if (
    t.schema !== "threadflo.attribute-taxonomy.v1" ||
    !/^\d+\.\d+\.\d+$/.test(t.version)
  )
    errors.push("version");
  for (const a of t.attributes) {
    if (seen.has(a.id) || !/^([a-z][a-z0-9_]*\.)+[a-z][a-z0-9_]*$/.test(a.id))
      errors.push(a.id + ":id");
    seen.add(a.id);
    if (
      !a.name ||
      !a.definition ||
      !a.classification_criteria ||
      !a.unknown_policy ||
      !a.downstream_use
    )
      errors.push(a.id + ":documentation");
    if (
      (a.knowledge_kind === "supplied") ===
      a.evidence_sources.includes("photograph")
    )
      errors.push(a.id + ":source");
    if (a.knowledge_kind === "supplied" && a.photographic_views.length)
      errors.push(a.id + ":hidden_commercial_fact");
    if (
      Array.isArray(a.permitted_values) &&
      (!a.permitted_values.length ||
        new Set(a.permitted_values).size !== a.permitted_values.length)
    )
      errors.push(a.id + ":values");
  }
  return errors;
}

const source = (s: string): EvidenceSource =>
  s === "photograph"
    ? "image"
    : s === "supplier_record"
      ? "supplier_metadata"
      : s === "physical_inspection"
        ? "physical_inspection"
        : "merchant_metadata";
/** Rich taxonomy extends the SAME category protocol; historical versions are unchanged. */
export const CAP_V1: VisualProtocol = {
  ...CAP_V0,
  protocolId: "cap-v1",
  version: "1.0.0",
  status: "provisional",
  attributes: CAP_TAXONOMY.attributes.map((a) => ({
    key: a.id,
    values: Array.isArray(a.permitted_values)
      ? a.permitted_values
      : "structured",
    selection: a.selection,
    sources: [...new Set(a.evidence_sources.map(source))],
    views: a.photographic_views,
    region: a.region === "rear" ? null : a.region,
    productAttribute: null,
    note: a.definition,
  })),
};

/** Aliases are tenant-local display vocabulary, never identity or canonical values. */
export function resolveAttributeAlias(
  alias: string,
  merchantAliases: Record<string, string>,
  taxonomy = CAP_TAXONOMY,
) {
  const direct = attributeById(alias, taxonomy);
  if (direct) return direct.id;
  const mapped = merchantAliases[alias.trim().toLocaleLowerCase("en")];
  if (mapped && attributeById(mapped, taxonomy)) return mapped;
  const matches = taxonomy.attributes.filter((a) =>
    a.aliases.some(
      (v) => v.toLocaleLowerCase("en") === alias.trim().toLocaleLowerCase("en"),
    ),
  );
  return matches.length === 1 ? matches[0].id : null;
}

/** Separate provisional id keeps existing cap-v1 default resolution frozen. */
export const CAP_V11:VisualProtocol={...CAP_V1,protocolId:'cap-v1.1',version:'1.1.0',attributes:CAP_TAXONOMY_11.attributes.map(a=>({key:a.id,values:Array.isArray(a.permitted_values)?a.permitted_values:'structured',selection:a.selection,sources:[...new Set(a.evidence_sources.map(source))],views:a.photographic_views,region:a.region==='rear'?null:a.region,productAttribute:null,note:a.definition}))};
