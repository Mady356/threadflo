import { calculate, number, type VoucherDocument } from "./voucher-config";
import { invoiceInterstate, validatePurchaseAction } from "./purchase-invoice";

/** Presentation switch only; return handlers and historical records are retained. */
export const PURCHASE_RETURN_VISIBLE = false;
export const supplierItemKey = (value: unknown) =>
  String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");

export function purchaseEntryErrors(doc: VoucherDocument): string[] {
  const candidate = structuredClone(doc);
  const errors: string[] = [];
  if (
    candidate.h.purchase_supplier_state === "new" &&
    String(candidate.h.supplier_name || "").trim()
  )
    candidate.h.party = "new";
  if (candidate.h.purchase_supplier_state === "uncertain")
    errors.push("Confirm whether this is the same supplier or a new supplier.");
  candidate.lines.forEach((line, index) => {
    if (
      !line.photo ||
      line.photo.startsWith("blob:") ||
      line.visualUploadStatus === "failed"
    )
      errors.push(`Add a saved photo for item ${index + 1}.`);
    if (!String(line.code || "").trim())
      errors.push(`Enter a business code for item ${index + 1}.`);
    if (!line.pid && !supplierItemKey(line.supplierCode))
      errors.push(`Enter the supplier item code for item ${index + 1}.`);
    if (line.ocrUnresolved)
      errors.push(`Correct the quantity or rate for item ${index + 1}.`);
    line.needsSetup = false;
  });
  try {
    validatePurchaseAction(candidate, "post");
  } catch (e) {
    errors.push(e instanceof Error ? e.message : "Check invoice details.");
  }
  return Array.from(new Set(errors));
}

export function purchaseShareText(doc: VoucherDocument) {
  const t = calculate(doc, invoiceInterstate(doc));
  const money = (n: number) =>
    `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const summary = `Purchase invoice\n${doc.h.supplier_name || "Supplier"} · ${doc.h.bill_no || ""}\n${doc.h.date} · ${doc.lines.length} items · ${t.qty} units\nNet ${money(t.net)}`;
  const masters = [
    doc.h.purchase_supplier_state === "new"
      ? `NEW SUPPLIER\n${doc.h.supplier_name}\nGSTIN: ${doc.h.supplier_gstin || "Not recorded"}\nAddress: ${doc.h.supplier_address || "Not recorded"}\nTerms: ${doc.h.payment_terms || "Not recorded"}`
      : "",
    ...doc.lines
      .filter((l) => l.purchaseNewItem)
      .map(
        (l) =>
          `NEW ITEM\n${l.code}\n${l.name}\nSupplier code: ${l.supplierCode || "Not recorded"}\nRate: ${money(number(l.rate))}`,
      ),
  ].filter(Boolean);
  return { summary, masters, text: [summary, ...masters].join("\n\n") };
}

export const shareFilename = (value: unknown) =>
  String(value || "purchase")
    .replace(new RegExp("[^\\p{L}\\p{N}._-]+", "gu"), "-")
    .slice(0, 100);
