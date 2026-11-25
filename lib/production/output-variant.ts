/** Actual selected-master facts only; customer demand/description is not
 * evidence of a received physical colour or size. Missing stays missing. */
export type ProductionOutputVariant = { colour?: string; size?: string };
export type ProductionOutputMaster = {
  id: string;
  title: string;
  business_product_code?: string | null;
  metadata?: Record<string, unknown>;
};
export function readProductionOutputMasters(
  value: unknown,
  offset: number,
): { products: ProductionOutputMaster[]; next: number | null } {
  const body = value as {
      products: ProductionOutputMaster[];
      next: number | null;
    },
    uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    !body ||
    !Array.isArray(body.products) ||
    body.products.length > 25 ||
    new Set(body.products.map((row) => row?.id)).size !==
      body.products.length ||
    body.products.some(
      (row) =>
        !row ||
        !uuid.test(row.id) ||
        typeof row.title !== "string" ||
        !row.title.trim() ||
        (row.business_product_code !== undefined &&
          row.business_product_code !== null &&
          typeof row.business_product_code !== "string") ||
        (row.metadata !== undefined &&
          (!row.metadata ||
            typeof row.metadata !== "object" ||
            Array.isArray(row.metadata))),
    ) ||
    (body.next !== null &&
      (!Number.isSafeInteger(body.next) || body.next !== offset + 25))
  )
    throw Error(
      "Item Master variants could not be verified. Retry before choosing.",
    );
  body.products.forEach((row) => productionOutputVariant(row));
  return body;
}
type Product = {
  metadata?: Record<string, unknown> | null;
  colour?: unknown;
  color?: unknown;
  size?: unknown;
};
const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
export function productionOutputVariant(
  product: Product,
  candidate: ProductionOutputVariant = {},
): ProductionOutputVariant {
  const metadata = product.metadata;
  if (
    metadata !== undefined &&
    metadata !== null &&
    (typeof metadata !== "object" || Array.isArray(metadata))
  )
    throw Error("The selected Item Master variant could not be verified.");
  const fact = (values: unknown[]) => {
    for (const value of values) {
      if (value === null || value === undefined || value === "") continue;
      if (typeof value !== "string" || value.length > 100)
        throw Error("The selected Item Master variant could not be verified.");
      if (value.trim()) return value.trim();
    }
    return undefined;
  };
  const colour = fact([
      product.colour,
      product.color,
      metadata?.colour,
      metadata?.color,
      metadata?.pieceColour,
    ]),
    size = fact([product.size, metadata?.size, metadata?.pieceSize]);
  for (const key of ["colour", "size"] as const) {
    const supplied = candidate[key],
      actual = key === "colour" ? colour : size;
    if (
      supplied !== undefined &&
      (typeof supplied !== "string" || supplied.length > 100)
    )
      throw Error("Review the received item variant.");
    if (supplied?.trim() && (!actual || !same(supplied, actual)))
      throw Error(
        "The selected Item Master variant changed. Review it before confirming receipt.",
      );
  }
  return { ...(colour ? { colour } : {}), ...(size ? { size } : {}) };
}
