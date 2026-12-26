import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import type { GstSnapshot } from "@/lib/tax/gst";

/** What the e-way file needs from an issued invoice. Amounts are paise, as recorded at issue: nothing here is worked out again. */
export type EwaySource = {
  invoice: string; date: string; status: "required" | "review_state_rules" | "not_required";
  from: { name: string; gstin: string; address: string };
  to: { name: string; gstin: string; address: string; state: string };
  lines: { name: string; hsn: string; quantity: number; unit: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number; amount: number }[];
  payable: number;
  transport: { transporter: string; receipt: string; vehicle: string };
  /** Some of the goods have already come back. */
  returned: boolean;
};

/** Why there is no file, and whether a number from the portal could still belong to this invoice. */
export type EwayStop = { stop: string; number: boolean };

const text = (value: unknown) => String(value ?? "").trim();
/** A service has a code of its own, starting 99. It is on the invoice, but it does not travel. */
export const isService = (hsn: string) => hsn.startsWith("99");

/** The invoice, or the plain reason there is no file to make from it. */
export function ewaySource(doc: VoucherDocument, returned: { quantity: number; returned: number }[] = []): EwaySource | EwayStop {
  const h = doc.h, tax = doc.taxSnapshot as GstSnapshot | undefined;
  if (h.supply_mode !== "delivery") return { stop: "This customer collected the goods from the shop, so there is no delivery to make a file for.", number: false };
  if (!tax?.lines.length || !text(h.issued_invoice_number)) return { stop: "This invoice was made without full GST details, so the file cannot be made from it. Make the e-way bill on the portal.", number: true };
  if (returned.length && returned.every((line) => line.returned >= line.quantity)) return { stop: "Everything on this invoice has come back.", number: true };
  const rows = new Map(doc.lines.map((line) => [line.id, line]));
  const lines = tax.lines.map((line) => {
    const row = rows.get(line.id);
    return { name: text(row?.name), hsn: line.hsn, quantity: Number(row?.qty), unit: text(row?.unit), rate: line.rate, taxable: line.taxable, cgst: line.cgst, sgst: line.sgst + line.utgst, igst: line.igst, amount: line.amount };
  });
  if (lines.every((line) => isService(line.hsn))) return { stop: "This invoice is for a service only. An e-way bill is for goods.", number: false };
  return {
    invoice: text(h.issued_invoice_number), date: text(h.date), status: h.eway_status === "required" || h.eway_status === "not_required" ? h.eway_status : "review_state_rules",
    from: { name: text(h.seller_name), gstin: tax.sellerGstin, address: text(h.seller_address) },
    to: { name: text(h.customer_name) || "Walk-in", gstin: tax.recipientGstin, address: text(h.supply_address), state: text(h.supply_state) || tax.placeOfSupply },
    lines, payable: tax.totals.payable,
    transport: { transporter: text(h.transporter), receipt: text(h.lr_no), vehicle: text(h.vehicle) },
    returned: returned.some((line) => line.returned > 0),
  };
}
