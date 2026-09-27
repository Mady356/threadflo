/** Invoice line matching. Exact codes can link. Names and visual scores cannot. */

export type MatchableProduct = {
  id: string;
  title?: string | null;
  supplier_item_code?: string | null;
  business_product_code?: string | null;
  barcode?: string | null;
};

export type LineMatch = {
  product: MatchableProduct | null;
  status: "exact" | "confirm" | "candidate" | "new";
  reason: string;
  candidates: MatchableProduct[];
};

const norm = (value?: string | null) => (value || "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/gi, "");

function tokens(value?: string | null) {
  return new Set((value || "").toLowerCase().split(/[^a-z0-9]+/).filter((part) => part.length > 2));
}

function overlap(left?: string | null, right?: string | null) {
  const a = tokens(left);
  const b = tokens(right);
  if (!a.size || !b.size) return 1;
  let shared = 0;
  for (const token of Array.from(a)) if (b.has(token)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

export function matchPurchaseLine(line: { supplierCode?: string | null; description?: string | null }, products: MatchableProduct[]): LineMatch {
  const code = norm(line.supplierCode);
  if (code) {
    const exact = products.filter((product) => [product.supplier_item_code, product.business_product_code, product.barcode].some((value) => norm(value) === code));
    if (exact.length === 1) {
      const agrees = overlap(line.description, exact[0].title);
      if (line.description && exact[0].title && agrees === 0) {
        return { product: null, status: "confirm", reason: "The code matches one product, but the description does not. Confirm before linking.", candidates: exact };
      }
      return { product: exact[0], status: "exact", reason: "Exact supplier, business, or barcode match.", candidates: exact };
    }
    if (exact.length > 1) return { product: null, status: "confirm", reason: "That code matches more than one product.", candidates: exact };
  }
  const name = norm(line.description);
  if (!name) return { product: null, status: "new", reason: "No code or description to match.", candidates: [] };
  const named = products.filter((product) => norm(product.title) === name);
  if (named.length) return { product: null, status: "candidate", reason: "Name match only. Not linked automatically.", candidates: named };
  const fuzzy = products.filter((product) => {
    const title = norm(product.title);
    return title.length > 3 && (title.includes(name) || name.includes(title));
  });
  if (fuzzy.length) return { product: null, status: "candidate", reason: "Similar name only. Not linked automatically.", candidates: fuzzy.slice(0, 5) };
  return { product: null, status: "new", reason: "No product matched.", candidates: [] };
}
