import type { VoucherDocument, VoucherLine } from "@/lib/threadflo/voucher-config";
import { calculateGst, gstinState, type GstSnapshot } from "./gst";
import type { TaxProfile } from "./classification";

export const taxMoney = (paise: number) => paise / 100;
const amount = (value: unknown) => Number(value ?? 0);
function readProfile(line: VoucherLine): TaxProfile | undefined {
  try { return line.tax_profile ? JSON.parse(String(line.tax_profile)) : undefined; }
  catch { return undefined; }
}

export function saleSupplyState(doc: VoucherDocument) {
  const h = doc.h;
  if (h.supply_mode === "delivery") return String(h.supply_state || "");
  if (h.supply_mode !== "pickup" || doc.lines.some(line => line.handover === "Deliver")) return "";
  if (!h.recipient_gstin && String(h.date || "") >= "2023-10-01" && h.recipient_address)
    return String(h.recipient_state || "");
  return gstinState(String(h.seller_gstin || ""));
}

export function saleTax(doc: VoucherDocument) {
  const h = doc.h;
  if (h.reverse || amount(h.tcs) || amount(h.tds))
    return { snapshot: null, issues: ["This sale needs review for reverse charge, TCS or TDS."] };
  if (doc.lines.some(line => amount(line.serviceCharge) > 0))
    return { snapshot: null, issues: ["Paid alterations need their own reviewed SAC and invoice line."] };
  const sellerGstin = String(h.seller_gstin || "");
  const pickup = h.supply_mode === "pickup";
  const delivery = h.supply_mode === "delivery";
  if (!pickup && !delivery) return { snapshot: null, issues: ["Confirm pickup or delivery and the place of supply in GST details."] };
  if (pickup && doc.lines.some(line => line.handover === "Deliver"))
    return { snapshot: null, issues: ["A delivery line requires a delivery place of supply."] };
  const recipientGstin = String(h.recipient_gstin || "");
  const date = String(h.date || "");
  return calculateGst({
    transaction: "sale", date, inclusive: h.tax_inclusive === true,
    sellerGstin, recipientGstin,
    placeOfSupply: saleSupplyState(doc),
    discount: amount(h.discount_ch), incidentalCharges: amount(h.freight) + amount(h.packing) + amount(h.other_ch),
    lines: doc.lines.map(line => ({
      id: line.id, name: line.name, quantity: amount(line.qty), unit: String(line.unit || ""),
      unitPrice: amount(line.rate), discountPercent: amount(line.disc), profile: readProfile(line),
    })),
  });
}

export function voucherTotalsFromTax(doc: VoucherDocument, tax: GstSnapshot) {
  const t = tax.totals;
  const byId = new Map(tax.lines.map(line => [line.id, line]));
  const lines = doc.lines.map((line): VoucherLine & { taxable: number; tax: number; amount: number } => {
    const row = byId.get(line.id)!;
    return { ...line, hsn: row.hsn, gst: row.rate, taxable: taxMoney(row.taxable),
      tax: taxMoney(row.cgst + row.sgst + row.utgst + row.igst), amount: taxMoney(row.amount) };
  });
  const paid = amount(doc.h.advance) + amount(doc.h.pay_cash) + amount(doc.h.pay_upi) + amount(doc.h.pay_card);
  return {
    lines, qty: doc.lines.reduce((sum, line) => sum + amount(line.qty), 0), gross: taxMoney(t.gross), disc: taxMoney(t.discount),
    taxable: taxMoney(t.taxable), goodsTaxable: taxMoney(t.taxable), cgst: taxMoney(t.cgst),
    sgst: taxMoney(t.sgst + t.utgst), igst: taxMoney(t.igst), overallDiscount: amount(doc.h.discount_ch),
    charges: 0, chargeTax: 0, tcs: 0, tds: 0, net: taxMoney(t.payable), round: taxMoney(t.roundOff),
    paid, balance: taxMoney(t.payable) - paid,
  };
}
