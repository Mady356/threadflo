import type * as T from "@/lib/os-types";
import { settleCatalogue } from "@/lib/operational/derive-catalogue";
import { productLine, type Store } from "@/lib/threadflo/data";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";

/**
 * Server half of Purchase Entry's bounded data source. It derives the same
 * catalogue the operational store settles on (shared functions, same snapshot)
 * and returns only what one purchase needs: the supplier list, or one
 * supplier's products, Item Masters, ready-made lines and the codes in use.
 */
export type CatalogueView = {
  products: T.Product[];
  itemMasters: T.ItemMaster[];
  purchaseLines: T.PurchaseLineItem[];
  parties: T.ExternalParty[];
  inventoryUnits: T.InventoryUnit[];
  saleLines: T.SaleLineItem[];
  media: T.ProductMedia[];
};

export type SupplierSlice = {
  supplierId: string;
  products: T.Product[];
  itemMasters: T.ItemMaster[];
  /** Purchase-line defaults per product ID (line IDs are reassigned by the client). */
  lines: Record<string, VoucherLine>;
  /** Every business product and Item Master code, in store order, for unique suggestions. */
  codes: (string | null)[];
};

const SUPPLIER_TYPES = ["supplier", "manufacturer"];

/** Builds the settled catalogue view from a snapshot's data. */
export function catalogueView(data: {
  businessGroup: { id: string };
  products?: T.Product[];
  itemMasters?: T.ItemMaster[];
  purchases?: T.PurchaseEntry[];
  purchaseLines?: T.PurchaseLineItem[];
  inventoryUnits?: T.InventoryUnit[];
  parties?: T.ExternalParty[];
  saleLines?: T.SaleLineItem[];
  media?: T.ProductMedia[];
}): CatalogueView {
  const settled = settleCatalogue({
    businessId: data.businessGroup.id,
    products: data.products || [],
    itemMasters: data.itemMasters,
    purchases: data.purchases || [],
    purchaseLines: data.purchaseLines || [],
    inventoryUnits: data.inventoryUnits || [],
    parties: data.parties || [],
  });
  return {
    products: settled.products,
    itemMasters: settled.itemMasters,
    purchaseLines: settled.purchaseLines,
    parties: data.parties || [],
    inventoryUnits: data.inventoryUnits || [],
    saleLines: data.saleLines || [],
    media: data.media || [],
  };
}

export function supplierList(view: CatalogueView) {
  return view.parties.filter((p) => SUPPLIER_TYPES.includes(p.party_type));
}

/** Every business product and Item Master code, in store order, for unique suggestions. */
export function businessCodes(view: CatalogueView) {
  return [...view.products.map((p) => p.business_product_code ?? null), ...view.itemMasters.map((i) => i.business_item_code ?? null)];
}

export function supplierSlice(view: CatalogueView, supplierId: string): SupplierSlice {
  const supplierMasterIds = new Set(view.itemMasters.filter((m) => m.supplier_id === supplierId).map((m) => m.id));
  // Products the store would consider for this supplier: direct, or through its Item Master.
  const products = view.products.filter((p) => p.supplier_id === supplierId || (p.item_master_id && supplierMasterIds.has(p.item_master_id)));
  const productIds = new Set(products.map((p) => p.id));
  const masterIds = new Set([...Array.from(supplierMasterIds), ...(products.map((p) => p.item_master_id).filter(Boolean) as string[])]);
  const itemMasters = view.itemMasters.filter((m) => masterIds.has(m.id));
  // Order-preserving subsets keep every first-match lookup identical to the full store.
  const lineStore = {
    itemMasters,
    getCurrentProductVersion: () => null,
    inventoryUnits: view.inventoryUnits.filter((u) => productIds.has(u.product_id)),
    purchaseLines: view.purchaseLines.filter((l) => l.product_id && productIds.has(l.product_id)),
    saleLines: view.saleLines.filter((l) => l.product_id && productIds.has(l.product_id)),
    media: view.media.filter((m) => m.product_id && productIds.has(m.product_id)),
  } as unknown as Store;
  const lines = Object.fromEntries(products.map((p) => [p.id, productLine(lineStore, p, "pe")]));
  return {
    supplierId,
    products,
    itemMasters,
    lines,
    codes: businessCodes(view),
  };
}
