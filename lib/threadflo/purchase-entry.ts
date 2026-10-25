import { type VoucherDocument } from "./voucher-config";
import { validatePurchaseAction } from "./purchase-invoice";
import {receiptErrors} from './retail-workflow';
import { colourQuantityErrors } from './purchase-colours';

/** Presentation switch only; return handlers and historical records are retained. */
export const PURCHASE_RETURN_VISIBLE = false;
export const supplierItemKey = (value: unknown) =>
  String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");

export function purchaseEntryErrors(doc: VoucherDocument): string[] {
  const candidate = structuredClone(doc);
  const errors: string[] = [...colourQuantityErrors(doc),...receiptErrors(doc)];
  if (
    candidate.h.purchase_supplier_state === "new" &&
    String(candidate.h.supplier_name || "").trim()
  )
    candidate.h.party = "new";
  if (candidate.h.purchase_supplier_state === "uncertain")
    errors.push("Confirm whether this is the same supplier or a new supplier.");
  if(Number(doc.h.item_identity_version)>=2&&doc.sourceTotal===undefined)errors.push('Enter the supplier invoice total.');
  candidate.lines.forEach((line, index) => {
    if (Number(doc.h.item_identity_version) === 2 && !String(line.category || '').trim())
      errors.push(`Choose the product for item ${index + 1}.`);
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

export const shareFilename = (value: unknown) =>
  String(value || "purchase")
    .replace(new RegExp("[^\\p{L}\\p{N}._-]+", "gu"), "-")
    .slice(0, 100);
