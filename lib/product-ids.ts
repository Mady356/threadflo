/** Historical PRD/PK label parser. New products use independent UUIDs.
 * These legacy aliases remain read-only so issued codes keep resolving.
 */

export const ENTITY_ID_CODES: Record<string, string> = {
  "ent-advayam": "ADV",
  "ent-palki": "PK",
};

export const CATEGORY_CODES: Record<string, string> = {
  saree: "SAR",
  set: "GHS",
  "ghagra set": "GHS",
  lehenga: "LEH",
  blouse: "BLU",
  dupatta: "DUP",
  kurta: "KUR",
  suit: "SUT",
  fabric: "FAB",
  chunni: "CHN",
  "salwar suit": "SAL",
};

const PRODUCT_ID_PATTERN = /^PRD-([A-Z]{2,3})-([A-Z]{3})-(\d{4})$/;

export function entityCode(entityId?: string | null): string {
  if (!entityId) return "GEN";
  return ENTITY_ID_CODES[entityId] ?? "GEN";
}

export function categoryCode(category?: string | null, productType?: string | null): string {
  const raw = (category || productType || "gen").toLowerCase().trim();
  if (CATEGORY_CODES[raw]) return CATEGORY_CODES[raw];
  const cleaned = raw.replace(/[^a-z0-9]/g, "");
  if (cleaned.length >= 3) return cleaned.slice(0, 3).toUpperCase();
  return cleaned.toUpperCase().padEnd(3, "X");
}

export function formatProductId(entityId: string, category: string, sequence: number, productType?: string): string {
  return `PRD-${entityCode(entityId)}-${categoryCode(category, productType)}-${String(sequence).padStart(4, "0")}`;
}

export function parseProductId(id: string): { entity: string; category: string; sequence: number } | null {
  const match = PRODUCT_ID_PATTERN.exec(id);
  if (!match) return null;
  return { entity: match[1], category: match[2], sequence: parseInt(match[3], 10) };
}

export function isStandardProductId(id: string): boolean {
  return PRODUCT_ID_PATTERN.test(id);
}

export function nextProductSequence(existingIds: string[], entityId: string, category: string, productType?: string): number {
  const prefix = `PRD-${entityCode(entityId)}-${categoryCode(category, productType)}-`;
  const sequences = existingIds
    .filter((id) => id.startsWith(prefix))
    .map((id) => parseInt(id.slice(prefix.length), 10))
    .filter((n) => !Number.isNaN(n));
  return sequences.length ? Math.max(...sequences) + 1 : 1;
}

export function createProductId(
  existingProducts: Array<{ id: string }>,
  entityId: string,
  category: string,
  productType?: string
): string {
  // New canonical identities are independent of names, shop aliases and categories.
  // Legacy format/parse helpers below remain for already-issued labels only.
  return crypto.randomUUID();
}

export function productCodesFromId(productId: string): {
  barcode: string;
  palkiSku: string | null;
  internalCode: string;
  shortCode: string;
} {
  const parsed = parseProductId(productId);
  if (!parsed) {
    return { barcode: productId, palkiSku: null, internalCode: productId, shortCode: productId };
  }
  const suffix = `${parsed.category}-${String(parsed.sequence).padStart(4, "0")}`;
  return {
    barcode: `${parsed.entity}-${suffix}`,
    palkiSku: `PK-${parsed.category}-${String(parsed.sequence).padStart(3, "0")}`,
    internalCode: productId,
    shortCode: suffix,
  };
}

/** Deterministic id for seed/demo data */
export function seedProductId(entityId: string, category: string, sequence: number, productType?: string): string {
  return formatProductId(entityId, category, sequence, productType);
}
