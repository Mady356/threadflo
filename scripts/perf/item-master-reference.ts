/** Frozen copy of lib/item-master.ts at 6b8d5f05, the reference for the indexed rewrite. Do not edit. */
import type * as T from "@/lib/os-types";

const CHARGE_LINE = /\b(freight|shipping|tax|gst|round\s*off|discount|subtotal|grand total|packing|handling|delivery charge)\b/i;

const normalize = (value?: string | null) => String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function isItemMasterProductLine(line: T.PurchaseLineItem) {
  if (line.mapping_status === "ignored") return false;
  if (CHARGE_LINE.test(line.raw_description || "")) return false;
  return Boolean(line.product_id || line.mapped_product_passport_id || line.supplier_item_code || line.normalized_description || line.raw_description);
}

export function getItemMasterMatchKey(input: { supplierId?: string | null; supplierItemCode?: string | null; description?: string | null }) {
  const supplier = normalize(input.supplierId) || "supplier-pending";
  const identity = normalize(input.supplierItemCode) || normalize(input.description) || "item";
  return `${supplier}:${identity}`;
}

export function getItemMasterId(input: { supplierId?: string | null; supplierItemCode?: string | null; description?: string | null }) {
  return `im-${getItemMasterMatchKey(input).replaceAll(":", "-")}`;
}

export function findItemMasterForReference(
  items: T.ItemMaster[],
  input: { supplierId?: string | null; supplierItemCode?: string | null; description?: string | null },
) {
  const key = getItemMasterMatchKey(input);
  return items.find((item) => getItemMasterMatchKey({ supplierId: item.supplier_id, supplierItemCode: item.supplier_item_code, description: item.supplier_item_description || item.item_name }) === key) || null;
}

type BuildInput = {
  businessId: string;
  existing?: T.ItemMaster[];
  products: T.Product[];
  purchases: T.PurchaseEntry[];
  purchaseLines: T.PurchaseLineItem[];
  inventoryUnits: T.InventoryUnit[];
  parties?: T.ExternalParty[];
};

export function buildItemMastersFromRecords(input: BuildInput): T.ItemMaster[] {
  const existing = input.existing || [];
  const byId = new Map(existing.map((item) => [item.id, item]));
  const grouped = new Map<string, { lines: T.PurchaseLineItem[]; products: T.Product[]; supplierId: string | null; supplierName: string | null }>();

  input.purchaseLines.filter(isItemMasterProductLine).forEach((line) => {
    const purchase = input.purchases.find((entry) => entry.id === line.purchase_entry_id);
    const product = input.products.find((entry) => entry.id === (line.product_id || line.mapped_product_passport_id));
    const supplierId = purchase?.supplier_id || product?.supplier_id || null;
    const supplierName = input.parties?.find((party) => party.id === supplierId)?.name || null;
    const key = product?.identity_version===2?`v2:${product.canonical_product_id||product.id}`:getItemMasterMatchKey({ supplierId, supplierItemCode: line.supplier_item_code || product?.supplier_item_code, description: line.supplier_item_description || line.normalized_description || line.raw_description || product?.title });
    const group = grouped.get(key) || { lines: [], products: [], supplierId, supplierName };
    group.lines.push(line);
    if (product && !group.products.some((entry) => entry.id === product.id)) group.products.push(product);
    grouped.set(key, group);
  });

  input.products.forEach((product) => {
    const supplierName = input.parties?.find((party) => party.id === product.supplier_id)?.name || null;
    const key = product.identity_version===2?`v2:${product.canonical_product_id||product.id}`:getItemMasterMatchKey({
      supplierId: product.supplier_id,
      supplierItemCode: product.supplier_item_code || product.barcode || product.palki_sku || product.business_product_code,
      description: product.supplier_item_description || product.title,
    });
    const group = grouped.get(key) || { lines: [], products: [], supplierId: product.supplier_id || null, supplierName };
    if (!group.products.some((entry) => entry.id === product.id)) group.products.push(product);
    grouped.set(key, group);
  });

  const generated = Array.from(grouped.entries()).map(([key, group]) => {
    const representativeLine = group.lines[0];
    const representativeProduct = group.products.find(p=>`v2:${p.id}`===key) || group.products[0];
    const derivedId = (representativeProduct?.identity_version===2?`im-v2-${representativeProduct.canonical_product_id||representativeProduct.id}`:undefined) || representativeProduct?.item_master_id || representativeLine?.item_master_id || getItemMasterId({
      supplierId: group.supplierId,
      supplierItemCode: representativeLine?.supplier_item_code || representativeProduct?.supplier_item_code,
      description: representativeLine?.supplier_item_description || representativeLine?.normalized_description || representativeLine?.raw_description || representativeProduct?.title,
    });
    const previous = byId.get(derivedId) || (representativeProduct?.identity_version===2?undefined:existing.find((item) => getItemMasterMatchKey({ supplierId: item.supplier_id, supplierItemCode: item.supplier_item_code, description: item.supplier_item_description || item.item_name }) === key));
    const chronological = [...group.lines].sort((a, b) => {
      const aPurchase = input.purchases.find((entry) => entry.id === a.purchase_entry_id);
      const bPurchase = input.purchases.find((entry) => entry.id === b.purchase_entry_id);
      return String(aPurchase?.invoice_date || aPurchase?.created_at || "").localeCompare(String(bPurchase?.invoice_date || bPurchase?.created_at || ""));
    });
    const latestLine = chronological.at(-1) || representativeLine;
    const latestPurchase = latestLine ? input.purchases.find((entry) => entry.id === latestLine.purchase_entry_id) : null;
    const totalQuantity = group.lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
    const weightedCost = group.lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.rate || 0), 0);
    const linkedProductIds = new Set(group.products.map((product) => product.id));
    const currentStock = input.inventoryUnits.filter((unit) => linkedProductIds.has(unit.product_id) && !["sold", "written_off"].includes(unit.status)).reduce((sum, unit) => sum + Number(unit.quantity || 0), 0);
    const firstPurchase = chronological[0] ? input.purchases.find((entry) => entry.id === chronological[0].purchase_entry_id) : null;
    const createdAt = previous?.created_at || firstPurchase?.created_at || representativeProduct?.created_at || new Date().toISOString();
    const updatedAt = latestPurchase?.created_at || representativeProduct?.updated_at || previous?.updated_at || createdAt;
    return {
      id: previous?.id || derivedId,
      business_id: previous?.business_id || input.businessId,
      ...(representativeProduct?.identity_version===2?{business_item_code:representativeProduct.business_product_code,colour:representativeProduct.colour}:{}),
      item_name: previous?.item_name || representativeLine?.normalized_description || representativeLine?.supplier_item_description || representativeLine?.raw_description || representativeProduct?.title || "Inventory item",
      item_type: previous?.item_type || representativeProduct?.product_type || representativeProduct?.category || "item",
      category: previous?.category || representativeProduct?.category || "Uncategorised",
      category_code: previous?.category_code || representativeProduct?.category_code || null,
      supplier_id: previous?.supplier_id || group.supplierId,
      supplier_name: previous?.supplier_name || group.supplierName,
      supplier_item_code: previous?.supplier_item_code || representativeLine?.supplier_item_code || representativeProduct?.supplier_item_code || null,
      supplier_item_description: previous?.supplier_item_description || representativeLine?.supplier_item_description || representativeProduct?.supplier_item_description || representativeLine?.raw_description || null,
      hsn_sac: latestLine?.hsn_code || previous?.hsn_sac || null,
      default_unit: latestLine?.unit || previous?.default_unit || "pcs",
      default_rate: previous?.default_rate ?? latestLine?.rate ?? null,
      last_purchase_rate: latestLine?.rate ?? previous?.last_purchase_rate ?? null,
      last_purchase_date: latestPurchase?.invoice_date || previous?.last_purchase_date || null,
      average_purchase_rate: totalQuantity > 0 ? Math.round((weightedCost / totalQuantity) * 100) / 100 : previous?.average_purchase_rate ?? null,
      total_purchased_quantity: totalQuantity || previous?.total_purchased_quantity || 0,
      current_stock_quantity: currentStock,
      reorderable: previous?.reorderable ?? false,
      reorder_level: previous?.reorder_level ?? null,
      preferred_location_id: previous?.preferred_location_id || representativeProduct?.current_location_id || null,
      notes: previous?.notes || null,
      status: previous?.status || "active",
      created_at: createdAt,
      updated_at: updatedAt,
    } satisfies T.ItemMaster;
  });

  const supersededIds = new Set(input.products.filter(p=>p.identity_version===2&&p.canonical_product_id&&p.canonical_product_id!==p.id).map(p=>`im-v2-${p.id}`));
  const generatedIds = new Set(generated.map((item) => item.id));
  return [...generated, ...existing.filter((item) => !generatedIds.has(item.id) && !supersededIds.has(item.id) && !generated.some((generatedItem) => !generatedItem.id.startsWith("im-v2-") && !item.id.startsWith("im-v2-") && getItemMasterMatchKey({ supplierId: generatedItem.supplier_id, supplierItemCode: generatedItem.supplier_item_code, description: generatedItem.supplier_item_description || generatedItem.item_name }) === getItemMasterMatchKey({ supplierId: item.supplier_id, supplierItemCode: item.supplier_item_code, description: item.supplier_item_description || item.item_name })))]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function linkProductsToItemMasters(products: T.Product[], items: T.ItemMaster[]) {
  return products.map((product) => {
    if (product.identity_version!==2 && product.item_master_id && items.some((item) => item.id === product.item_master_id)) return product;
    const match = product.identity_version===2?items.find(i=>i.id===`im-v2-${product.canonical_product_id||product.id}`):findItemMasterForReference(items, {
      supplierId: product.supplier_id,
      supplierItemCode: product.supplier_item_code || product.barcode || product.palki_sku || product.business_product_code,
      description: product.supplier_item_description || product.title,
    });
    return match ? { ...product, item_master_id: match.id } : product;
  });
}

export function linkPurchaseLinesToItemMasters(lines: T.PurchaseLineItem[], purchases: T.PurchaseEntry[], products: T.Product[], items: T.ItemMaster[]) {
  return lines.map((line) => {
    if (!isItemMasterProductLine(line)) return line;
    const purchase = purchases.find((entry) => entry.id === line.purchase_entry_id);
    const product = products.find((entry) => entry.id === (line.product_id || line.mapped_product_passport_id));
    if (product?.identity_version!==2 && line.item_master_id && items.some((item) => item.id === line.item_master_id)) return line;
    const match = product?.identity_version===2?items.find(i=>i.id===`im-v2-${product.canonical_product_id||product.id}`):findItemMasterForReference(items, { supplierId: purchase?.supplier_id || product?.supplier_id, supplierItemCode: line.supplier_item_code || product?.supplier_item_code, description: line.supplier_item_description || line.normalized_description || line.raw_description || product?.title });
    return match ? { ...line, item_master_id: match.id } : line;
  });
}

export function linkMovementsToItemMasters(movements: T.InventoryMovement[], products: T.Product[]) {
  return movements.map((movement) => movement.item_master_id ? movement : { ...movement, item_master_id: products.find((product) => product.id === movement.product_id)?.item_master_id || null });
}
