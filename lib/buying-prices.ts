/**
 * What the shop paid is for the owner, managers and the people who enter purchases. Everyone else gets the same records
 * without it: hiding a price on a screen is not enough when the phone was sent it.
 *
 * The database keeps the same rule for anyone who reads it with their own sign-in: public.sees_buying_prices().
 */
const BUYERS = new Set(["owner", "admin", "manager", "purchase", "accounts"]);
export const seesBuyingPrices = (role: string | null | undefined) => BUYERS.has(String(role || ""));

type Row = Record<string, unknown>;
const COST = /cost|purchase_?(rate|price|value|amount)|buying|landed|valuation/i;
const plain = (value: unknown): value is Row => {
  const kind = value && typeof value === "object" ? Object.getPrototypeOf(value) : undefined;
  return kind === Object.prototype || kind === null;
};
function withoutCosts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutCosts);
  if (!plain(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !COST.test(key)).map(([key, inner]) => [key, withoutCosts(inner)]));
}
/** Items, pieces of stock and karigar jobs, with every cost in them left out for someone who may not see it. */
export const costsFor = <T>(role: string | null | undefined, value: T): T => seesBuyingPrices(role) ? value : withoutCosts(value) as T;

/**
 * A purchase is prices all through, so only the columns named here are kept. The rest stay in the row but empty: a price
 * column added later is empty too until someone names it.
 */
const KEPT: Record<string, string[]> = {
  purchases: ["id", "company_entity_id", "business_group_id", "supplier_id", "invoice_number", "invoice_date", "status", "source_media_id", "created_by", "created_at", "updated_at"],
  purchaseLines: ["id", "purchase_entry_id", "product_id", "raw_description", "normalized_description", "supplier_code", "internal_code", "quantity", "unit", "hsn_code", "gst_rate", "is_new_product", "linked_previous_product_id", "review_status", "created_at"],
  purchaseReturns: ["id", "purchase_entry_id", "supplier_id", "reason", "status", "created_at", "product_id", "quantity", "product_version_id", "purchase_line_id"],
};
/** Money the shop took, and work it gave out. The rest of the accounts are purchases, supplier payments and stock at cost. */
const NOT_BUYING = /^(sale|sales|production|job)_/;

/** The whole shop's records, as read from the database and before they are shaped for a phone. */
export function shopRecordsFor<T extends Record<string, unknown>>(role: string | null | undefined, raw: T): T {
  if (seesBuyingPrices(role)) return raw;
  const rows = (name: string) => (Array.isArray(raw[name]) ? raw[name] : []) as Row[];
  return {
    ...raw,
    ...Object.fromEntries(Object.entries(KEPT).map(([name, kept]) => [name, rows(name).map((row) => Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, kept.includes(key) ? value : key === "metadata" ? {} : null])))])),
    products: withoutCosts(rows("products")),
    inventoryUnits: withoutCosts(rows("inventoryUnits")),
    jobIssueSlips: withoutCosts(rows("jobIssueSlips")),
    accounting: rows("accounting").filter((row) => NOT_BUYING.test(String(row.related_entity_type || ""))),
  };
}

/**
 * A saved purchase for someone who may not see what was paid: what came, how many and who saved it, without amounts or
 * the supplier's bill. Staff type the amounts in when they record a purchase; once it is saved they are the owner's.
 */
const PAID = /rate|amount|disc|total|charge|freight|packing|round|paid|due|value|price|cost|tds|tcs|credit|net|taxable|cgst|sgst|igst|cess/i;
const BILL = /capture_pages|invoice_upload|invoice_ingestion|manual_invoice_attachment|source/i;
type Saved = { h?: Row; lines?: unknown; [key: string]: unknown };
export function savedPurchaseFor<T>(role: string | null | undefined, document: T): T {
  if (seesBuyingPrices(role) || !plain(document)) return document;
  const doc = document as Saved, keep = (row: unknown, also?: RegExp) => plain(row)
    ? Object.fromEntries(Object.entries(row).filter(([key]) => !PAID.test(key) && !also?.test(key))) : row;
  return {
    ...Object.fromEntries(Object.entries(doc).filter(([key]) => !PAID.test(key) && !BILL.test(key) && key !== "history")),
    h: keep(doc.h, BILL), lines: Array.isArray(doc.lines) ? doc.lines.map((line) => keep(line)) : [], amountsHidden: true,
  } as T;
}
/** The same, for every saved purchase anywhere in an answer: { receipts: [{ document }] } and the like. */
export function savedPurchasesFor<T>(role: string | null | undefined, value: T): T {
  if (seesBuyingPrices(role)) return value;
  const walk = (inner: unknown): unknown => Array.isArray(inner) ? inner.map(walk) : !plain(inner) ? inner
    : Object.fromEntries(Object.entries(inner).filter(([key]) => key !== "total" && key !== "summaryTotal").map(([key, next]) =>
      [key, key === "document" ? savedPurchaseFor(role, next) : key === "header" ? (plain(next) ? Object.fromEntries(Object.entries(next).filter(([k]) => !PAID.test(k) && !BILL.test(k))) : next) : walk(next)]));
  return walk(value) as T;
}
