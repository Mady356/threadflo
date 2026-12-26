import { calculateGst, type GstLineInput } from "../../lib/tax/gst";
import type { VoucherDocument } from "../../lib/threadflo/voucher-config";
import type { TaxProfile } from "../../lib/tax/classification";

/** Made-up shops, people and GST numbers. */
export const SHOP = "24AAAAA0000A1Z5", BUYER = "27BBBBB1111B1Z4", CARRIER = "24CCCCC2222C1Z3";
const profile = (id: string, hsn: string, more: Partial<TaxProfile> = {}): TaxProfile => ({ id, hsn, effectiveFrom: "2025-09-22", status: "approved", description: "Made up", category: "Made up", form: "unstitched set", construction: "woven", fibre: "cotton", rule: "fixed", treatment: "standard", rate: 5, source: "manual", reference: "Made up", evidence: "Made up", ...more });
export const saree: GstLineInput = { id: "l1", name: "Bandhani saree, red", quantity: 12, unit: "pcs", unitPrice: 4999.5, discountPercent: 3, profile: profile("p1", "500720") };
export const cloth: GstLineInput = { id: "l2", name: "Cotton cloth", quantity: 40.25, unit: "metre", unitPrice: 333.33, profile: profile("p2", "520852") };
export const stitching: GstLineInput = { id: "l3", name: "Fall and pico", quantity: 1, unit: "job", unitPrice: 750, profile: profile("p3", "998822", { form: "service" }) };

export function issued(o: { to?: string; gstin?: string; from?: string; lines?: GstLineInput[]; inclusive?: boolean; date?: string; h?: Record<string, string> } = {}): VoucherDocument {
  const to = o.to ?? "27", lines = o.lines ?? [saree, cloth], date = o.date ?? "2026-12-20", { snapshot, issues } = calculateGst({ transaction: "sale", date, inclusive: o.inclusive ?? true, sellerGstin: o.from ?? SHOP, recipientGstin: o.gstin, placeOfSupply: to, lines, discount: 111.11, incidentalCharges: 250 });
  if (!snapshot) throw Error(issues.join(" "));
  return {
    id: "made-up", form: "si", conf: {}, history: [], taxSnapshot: snapshot,
    h: { date, supply_mode: "delivery", supply_state: to, supply_address: "Shop 4, Lotus Lane, Dadar West, Mumbai 400 028", seller_name: "Made Up Sarees", seller_address: "12 Ring Road, Surat, Gujarat 395002", customer_name: "Asha Stores", issued_invoice_number: "TF/2627/0000012", eway_status: "required", ...o.h },
    lines: lines.map((line) => ({ id: line.id, name: line.name, qty: line.quantity, unit: line.unit })),
  } as unknown as VoucherDocument;
}
