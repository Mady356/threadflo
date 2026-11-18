import { gstStates } from "@/lib/tax/states";
import { visitTotals, type SalesVisit } from "@/lib/threadflo/sales-visit";
import type { ErpVoucher } from "./erp/connector";
export type ApprovedIdentity = { kind: string; canonical_id: string | null; decision: string; evidence: { name: string; unit?: string } };
export function saleVoucher(snapshot: { id: string; customer_id: string | null; total: number; document: SalesVisit }, invoice: string, identities: ApprovedIdentity[]): ErpVoucher {
  const v = snapshot.document, t = visitTotals(v), tax = v.document.taxSnapshot;
  if (v.document.taxSnapshot?.unionTerritory) throw Error("Approve a UTGST ledger mapping before exporting this invoice.");
  if (Math.abs(t.net - Number(snapshot.total)) > 0.01 || t.tcs || t.tds || v.exchange)
    throw Error("Sale totals, TCS/TDS or exchange require accounting review before export.");
  const identity = (kind: string, id: string | null) => {
    const matches = identities.filter(r => r.kind === kind && r.canonical_id === id && r.decision === "linked" && id);
    if (matches.length !== 1) throw Error(`Exactly one approved ${kind} mapping is required.`);
    return matches[0].evidence;
  };
  const customer = identity("customer", snapshot.customer_id);
  const lines = t.lines.map(l => {
    const product = identity("product", l.pid);
    if (!product.unit || product.unit !== String(l.unit || "pcs")) throw Error("Product units need an exact approved match.");
    return { itemName: product.name, quantity: Number(l.qty), unit: product.unit, rate: l.taxable / Number(l.qty), taxable: l.taxable, gstPercent: Number(l.gst || 0), hsn: String(l.hsn || "") };
  });
  const number = (n: number) => Math.round(n * 100) / 100;
  const cgst = number(t.cgst), sgst = number(t.sgst), igst = number(t.igst);
  const charges = number(t.charges);
  const rounded = lines.map(l => ({ ...l, taxable: number(l.taxable) }));
  const roundOff = number(t.net - rounded.reduce((s,l) => s+l.taxable,0) - charges-cgst-sgst-igst);
  return {
    localId: snapshot.id,
    number: invoice,
    date: String(v.document.h.date),
    party: { name: customer.name, ledgerName: customer.name, gstin: tax?.recipientGstin },
    gstRegistration: tax ? { sellerGstin: tax.sellerGstin, placeOfSupply: gstStates[tax.placeOfSupply], interstate: tax.interstate } : undefined,
    lines: rounded, cgst, sgst, igst, charges, roundOff, total: Number(snapshot.total),
  };
}
