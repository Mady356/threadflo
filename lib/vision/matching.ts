import type { ExternalParty, ItemMaster, PurchaseEntry } from "@/lib/os-types";
import type { Invoice, InvoiceLine } from "./contracts";
const norm = (value?: string | null) => (value || "").normalize("NFKC").toLowerCase().replace(new RegExp("[^\\p{L}\\p{N}]", "gu"), "");
const phone = (value?: string | null) => (value || "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
export type Match<T> = { exact: T | null; candidates: T[]; reason: string };
function result<T>(rows: T[], reason: string, certain: boolean): Match<T> { return { exact: certain && rows.length === 1 ? rows[0] : null, candidates: rows, reason }; }
export function matchSupplier(supplier: Invoice["supplier"], parties: ExternalParty[]): Match<ExternalParty> {
  const rows = parties.filter(p => p.party_type === "supplier");
  for (const [value, match, reason] of [
    [norm(supplier.gstin), (p: ExternalParty) => norm(p.gstin), "GSTIN"],
    [phone(supplier.phone), (p: ExternalParty) => phone(p.phone), "phone"],
  ] as const) {
    const found = value ? rows.filter(p => match(p) === value) : [];
    if (found.length) return result(found, reason, true);
  }
  const name = norm(supplier.name);
  const exact = name ? rows.filter(p => norm(p.name) === name && norm(supplier.state) && norm(p.location) === norm(supplier.state)) : [];
  if (exact.length) return result(exact, "name and location", true);
  return result(name ? rows.filter(p => norm(p.name).includes(name) || name.includes(norm(p.name)) && !!norm(p.name)) : [], "name candidate", false);
}
export function matchItem(line: InvoiceLine, supplierId: string, items: ItemMaster[]): Match<ItemMaster> {
  const code = norm(line.supplier_item_code);
  if (code) {
    const supplierCode = items.filter(i => i.supplier_id === supplierId && norm(i.supplier_item_code) === code);
    if (supplierCode.length) return result(supplierCode, "supplier item code", true);
    for (const key of ["business_item_code", "barcode"] as const) {
      const found = items.filter(i => norm(i[key]) === code);
      if (found.length) return result(found, key, true);
    }
  }
  const name = norm(line.description);
  const found = name ? items.filter(i => i.supplier_id === supplierId && norm(i.item_name) === name) : [];
  return result(found, "name candidate", false);
}
export function duplicatePurchases(invoice: Invoice, supplierId: string, purchases: PurchaseEntry[]) {
  const number = norm(invoice.invoice.invoice_number);
  return purchases.filter(p => p.status !== "cancelled" && p.supplier_id === supplierId && !!number && norm(p.invoice_number) === number && (p.invoice_date === invoice.invoice.invoice_date || Math.abs(p.total - (invoice.totals.grand_total ?? Infinity)) <= 1));
}
