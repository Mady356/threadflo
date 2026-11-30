/**
 * Category attribute schemas as data, keyed by the id stored in products.attribute_schema_id (proposed P01).
 * Product attributes describe the design; variant attributes describe a sellable option. One shape for every
 * category: no per-category tables, no check constraints. Vision protocols (Agent 4) reference these ids.
 */
type Field = { type: "text" } | { type: "number"; unit?: string } | { type: "enum"; values: readonly string[] };
export type AttributeSchema = { id: string; label: string; product: Record<string, Field>; variant: Record<string, Field> };

const text: Field = { type: "text" };
export const ATTRIBUTE_SCHEMAS: Record<string, AttributeSchema> = {
  "apparel.saree.v1": { id: "apparel.saree.v1", label: "Saree", product: { fabric: text, work: text, occasion: text, length: { type: "number", unit: "m" } }, variant: { colour: text } },
  "apparel.garment.v1": { id: "apparel.garment.v1", label: "Garment", product: { fabric: text, fit: text }, variant: { size: text, colour: text } },
  "headwear.cap.v1": {
    id: "headwear.cap.v1", label: "Cap",
    product: { material: text, brand: text, closure: { type: "enum", values: ["snapback", "strapback", "velcro", "buckle", "fitted", "elastic", "none"] }, panels: { type: "number" } },
    variant: { size: text, colour: text },
  },
  "general.item.v1": { id: "general.item.v1", label: "General item", product: { material: text, brand: text }, variant: {} },
};

/**
 * Known keys are type-checked; other keys are the merchant's own options and are kept as they are.
 * A missing value stays missing: nothing is defaulted, inferred from a name, or coerced from a string.
 */
export function validateAttributes(schemaId: string | null, level: "product" | "variant", attributes: Record<string, unknown>): string[] {
  if (schemaId === null) return [];
  const schema = ATTRIBUTE_SCHEMAS[schemaId];
  if (!schema) return [`unknown_schema:${schemaId}`];
  const errors: string[] = [];
  for (const [key, field] of Object.entries(schema[level])) {
    const value = attributes[key];
    if (value === undefined || value === null) continue;
    const ok = field.type === "text" ? typeof value === "string" && value.trim().length > 0 && value.length <= 200
      : field.type === "number" ? typeof value === "number" && Number.isFinite(value)
      : typeof value === "string" && field.values.includes(value);
    if (!ok) errors.push(`invalid:${key}`);
  }
  return errors;
}
