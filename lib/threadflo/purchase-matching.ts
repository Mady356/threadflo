import type { Store } from "./data";
import type { VoucherDocument } from "./voucher-config";
import type { ItemMaster } from "@/lib/os-types";
import { suggestItemBusinessCode } from "@/lib/worker-item-details";
import { supplierItemKey } from "./purchase-entry";
import { purchaseItemCode, namingRule } from './item-naming';

export type MatchingCatalogue = Pick<Store, "parties" | "products" | "itemMasters">;

/**
 * Exact supplier+code only. Never use garment attributes or description similarity.
 * `existingCodes` lists every business code in use when `s` holds only part of the
 * catalogue (new-code suggestions must stay unique across the whole business).
 */
export function mapPurchaseItems(doc: VoucherDocument, s: MatchingCatalogue, existingCodes?: (string | null | undefined)[]) {
  if (Number(doc.h.item_identity_version) === 3) {
    // Retail design identity and display codes come from the business-scoped SQL
    // preview. Never run the legacy SAT/serial generator while that read loads.
    return;
  }
  if (Number(doc.h.item_identity_version) === 2) {
    // The authoritative colour identity registry is server-owned. Never fall back
    // to legacy supplier-only matching, including during initial invoice reading.
    for (const line of doc.lines) {
      line.pid = ''; delete line.itemMasterId;
      line.code = purchaseItemCode(doc,line);
      line.purchaseNewItem = true; line.needsSetup = false;
    }
    return;
  }
  const supplier = s.parties.find((p) => p.id === doc.h.party);
  const codes = existingCodes ? [...existingCodes] : [
    ...s.products.map((p) => p.business_product_code),
    ...s.itemMasters.map((i) => i.business_item_code),
  ];
  const assigned = new Map<string, string>();
  for (const line of doc.lines) {
    const key = supplierItemKey(line.supplierCode);
    const items =
      supplier && key
        ? s.itemMasters.filter(
            (i) =>
              i.supplier_id === supplier.id &&
              supplierItemKey(i.supplier_item_code) === key,
          )
        : [];
    const products =
      supplier && key
        ? s.products.filter(
            (p) =>
              p.status!=='archived' &&
              p.supplier_id === supplier.id &&
              (supplierItemKey(p.supplier_item_code) === key ||
                items.some((i) => p.item_master_id === i.id)),
          )
        : [];
    const product = products.length === 1 ? products[0] : undefined,
      item = items.length === 1 ? items[0] : undefined;
    line.pid = product?.id || "";
    line.itemMasterId = item?.id;
    line.needsSetup = false;
    line.purchaseNewItem = !product && !item;
    line.name = line.name.replace(/^Confirm: /, "");
    line.code =
      product?.business_product_code ||
      item?.business_item_code ||
      assigned.get(key) ||
      suggestItemBusinessCode({
        namingRule: namingRule(doc),
        item: {
          id: "",
          item_name: line.name,
          supplier_name: String(doc.h.supplier_name || ""),
          supplier_item_code: String(line.supplierCode || ""),
          category: line.category || "other",
        } as ItemMaster,
        supplier,
        existingCodes: codes,
      });
    if (key && line.code) assigned.set(key, line.code);
    if (line.code) codes.push(line.code);
  }
}
