import { type VoucherDocument } from "./voucher-config";
import { validatePurchaseAction,hasPurchaseSource } from "./purchase-invoice";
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
  if(Number(doc.h.item_identity_version)>=2&&doc.sourceTotal===undefined&&!(doc.h.purchase_manual_entry===true&&!hasPurchaseSource(doc)))errors.push('Enter the supplier invoice total.');
  if(Number(doc.h.purchase_receiving_version)===1){
    for(const line of doc.lines){
      if(!/^\d{4}(?:\d{2})?(?:\d{2})?$/.test(String(line.hsn||'').trim()))errors.push(`${line.name}: verify the original HSN.`);
      if(line.gst===undefined||line.gst===''||!Number.isFinite(Number(line.gst))||Number(line.gst)<0||Number(line.gst)>100)errors.push(`${line.name}: enter the verified GST rate (including an explicit 0% when applicable).`);
      if(line.rate===undefined||line.rate===''||!Number.isFinite(Number(line.rate)))errors.push(`${line.name}: enter the invoice rate.`);
    }
    const h=doc.h,printed=doc.extractedInvoice?.tax_summary,printedSingle=Boolean(printed&&((Number(printed.igst)>0&&!Number(printed.cgst)&&!Number(printed.sgst))||(!Number(printed.igst)&&(Number(printed.cgst)>0||Number(printed.sgst)>0))));
    const gstins=String(h.supplier_gstin||'').trim().match(/^\d{2}[A-Z0-9]{13}$/i)&&String(h.buyer_gstin||doc.extractedInvoice?.buyer?.gstin||'').trim().match(/^\d{2}[A-Z0-9]{13}$/i);
    if(!h.reverse&&doc.lines.some(line=>Number(line.gst)>0)&&!['igst','cgst_sgst'].includes(String(h.tax_treatment||''))&&!printedSingle&&!gstins)errors.push('Verify CGST + SGST or IGST in invoice tax details.');
  }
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
