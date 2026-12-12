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

/** An Item Master's own match key, memoised per object: records are replaced, never mutated in place. */
const masterKeys = new WeakMap<T.ItemMaster, string>();
function itemKey(item: T.ItemMaster) {
  let key = masterKeys.get(item);
  if (key === undefined) {
    key = getItemMasterMatchKey({ supplierId: item.supplier_id, supplierItemCode: item.supplier_item_code, description: item.supplier_item_description || item.item_name });
    masterKeys.set(item, key);
  }
  return key;
}

/** First row per key, matching Array.find's first-match result for that key. */
function firstBy<R, K>(rows: readonly R[] | undefined, key: (row: R) => K) {
  const index = new Map<K, R>();
  for (const row of rows || []) {
    const value = key(row);
    if (!index.has(value)) index.set(value, row);
  }
  return index;
}

export function findItemMasterForReference(
  items: T.ItemMaster[],
  input: { supplierId?: string | null; supplierItemCode?: string | null; description?: string | null },
) {
  const key = getItemMasterMatchKey(input);
  return items.find((item) => itemKey(item) === key) || null;
}

/** Item Master lookups for one call over a fixed list: same first matches as findItemMasterForReference and items.find by id. */
function masterIndex(items: T.ItemMaster[]) {
  const byKey = firstBy(items, itemKey), byId = firstBy(items, (item) => item.id);
  return {
    reference: (input: Parameters<typeof getItemMasterMatchKey>[0]) => byKey.get(getItemMasterMatchKey(input)) || null,
    id: (id: string) => byId.get(id),
  };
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
  // Indexed first matches replace per-row scans; results are identical to Array.find.
  const purchaseById = firstBy(input.purchases, (entry) => entry.id);
  const productById = firstBy(input.products, (entry) => entry.id);
  const partyById = firstBy(input.parties, (party) => party.id);
  const existingByKey = firstBy(existing, itemKey);
  // Stock rows per product, with their position, so each group sums in the original order.
  const stockRows = new Map<string, number[]>();
  input.inventoryUnits.forEach((unit, position) => {
    if (["sold", "written_off"].includes(unit.status)) return;
    const rows = stockRows.get(unit.product_id);
    if (rows) rows.push(position);
    else stockRows.set(unit.product_id, [position]);
  });

  input.purchaseLines.filter(isItemMasterProductLine).forEach((line) => {
    const purchase = purchaseById.get(line.purchase_entry_id);
    const product = productById.get((line.product_id || line.mapped_product_passport_id) as string);
    const supplierId = purchase?.supplier_id || product?.supplier_id || null;
    const supplierName = partyById.get(supplierId as string)?.name || null;
    const key = product?.identity_version===2?`v2:${product.canonical_product_id||product.id}`:getItemMasterMatchKey({ supplierId, supplierItemCode: line.supplier_item_code || product?.supplier_item_code, description: line.supplier_item_description || line.normalized_description || line.raw_description || product?.title });
    const group = grouped.get(key) || { lines: [], products: [], supplierId, supplierName };
    group.lines.push(line);
    if (product && !group.products.some((entry) => entry.id === product.id)) group.products.push(product);
    grouped.set(key, group);
  });

  input.products.forEach((product) => {
    const supplierName = partyById.get(product.supplier_id as string)?.name || null;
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
    const previous = byId.get(derivedId) || (representativeProduct?.identity_version===2?undefined:existingByKey.get(key));
    const chronological = [...group.lines].sort((a, b) => {
      const aPurchase = purchaseById.get(a.purchase_entry_id);
      const bPurchase = purchaseById.get(b.purchase_entry_id);
      return String(aPurchase?.invoice_date || aPurchase?.created_at || "").localeCompare(String(bPurchase?.invoice_date || bPurchase?.created_at || ""));
    });
    const latestLine = chronological.at(-1) || representativeLine;
    const latestPurchase = latestLine ? purchaseById.get(latestLine.purchase_entry_id) : null;
    const totalQuantity = group.lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
    const weightedCost = group.lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.rate || 0), 0);
    const linkedPositions = Array.from(new Set(group.products.map((product) => product.id))).flatMap((id) => stockRows.get(id) || []);
    if (group.products.length > 1) linkedPositions.sort((a, b) => a - b);
    const currentStock = linkedPositions.reduce((sum, position) => sum + Number(input.inventoryUnits[position].quantity || 0), 0);
    const firstPurchase = chronological[0] ? purchaseById.get(chronological[0].purchase_entry_id) : null;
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
  const generatedKeys = new Set(generated.filter((item) => !item.id.startsWith("im-v2-")).map(itemKey));
  return [...generated, ...existing.filter((item) => !generatedIds.has(item.id) && !supersededIds.has(item.id) && !(!item.id.startsWith("im-v2-") && generatedKeys.has(itemKey(item))))]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function linkProductsToItemMasters(products: T.Product[], items: T.ItemMaster[]) {
  const index = masterIndex(items);
  return products.map((product) => {
    if (product.identity_version!==2 && product.item_master_id && index.id(product.item_master_id)) return product;
    const match = product.identity_version===2?index.id(`im-v2-${product.canonical_product_id||product.id}`):index.reference({
      supplierId: product.supplier_id,
      supplierItemCode: product.supplier_item_code || product.barcode || product.palki_sku || product.business_product_code,
      description: product.supplier_item_description || product.title,
    });
    return match ? { ...product, item_master_id: match.id } : product;
  });
}

export function linkPurchaseLinesToItemMasters(lines: T.PurchaseLineItem[], purchases: T.PurchaseEntry[], products: T.Product[], items: T.ItemMaster[]) {
  const index = masterIndex(items);
  const purchaseById = firstBy(purchases, (entry) => entry.id), productById = firstBy(products, (entry) => entry.id);
  return lines.map((line) => {
    if (!isItemMasterProductLine(line)) return line;
    const purchase = purchaseById.get(line.purchase_entry_id);
    const product = productById.get((line.product_id || line.mapped_product_passport_id) as string);
    if (product?.identity_version!==2 && line.item_master_id && index.id(line.item_master_id)) return line;
    const match = product?.identity_version===2?index.id(`im-v2-${product.canonical_product_id||product.id}`):index.reference({ supplierId: purchase?.supplier_id || product?.supplier_id, supplierItemCode: line.supplier_item_code || product?.supplier_item_code, description: line.supplier_item_description || line.normalized_description || line.raw_description || product?.title });
    return match ? { ...line, item_master_id: match.id } : line;
  });
}

export function linkMovementsToItemMasters(movements: T.InventoryMovement[], products: T.Product[]) {
  return movements.map((movement) => movement.item_master_id ? movement : { ...movement, item_master_id: products.find((product) => product.id === movement.product_id)?.item_master_id || null });
}
