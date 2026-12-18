/** Visual relationship only. Never a product, variant, supplier article, or physical item. */
export const RELATIONSHIPS = [
  "exact_visual_design",
  "same_design_different_colourway",
  "bespoke_derivative",
  "different_design",
  "insufficient_evidence",
] as const;

export type DesignRelationship = (typeof RELATIONSHIPS)[number];

export function isRelationship(value: unknown): value is DesignRelationship {
  return typeof value === "string" && (RELATIONSHIPS as readonly string[]).includes(value);
}

/** A visual judgment cannot write Item Master, stock, purchases, production, or invoices. */
export const OPERATIONAL_EFFECT = "none" as const;
