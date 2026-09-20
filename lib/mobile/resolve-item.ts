import { getProductDisplayCode } from "@/lib/business-product-codes";
import type { ItemMaster, Product } from "@/lib/os-types";

export type MobileResolvedItem = {
  item: ItemMaster;
  product: Product | null;
  code: string;
  locationId: string | null;
  qtyOnHand: number;
  unit: string;
  statusLabel: string;
};

export function productForItemMaster(products: Product[], item?: ItemMaster | null) {
  if (!item) return null;
  return products.find((product) => product.item_master_id === item.id) || null;
}

export function itemOperationalCode(item: ItemMaster, product?: Product | null) {
  if (product) {
    return getProductDisplayCode(product) || product.barcode_value || product.barcode || product.id;
  }
  return item.barcode || item.business_item_code || item.supplier_item_code || item.id;
}

export function itemSearchBlob(item: ItemMaster, product?: Product | null) {
  return [
    item.item_name,
    item.business_item_code,
    item.barcode,
    item.supplier_item_code,
    item.category,
    item.item_type,
    item.fabric,
    item.colour,
    item.occasion,
    product?.id,
    product?.business_product_code,
    product?.barcode_value,
    product?.barcode,
    product ? getProductDisplayCode(product) : null,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function findItemByCode(
  itemMasters: ItemMaster[],
  products: Product[],
  rawCode: string,
): MobileResolvedItem | null {
  const normalized = rawCode.trim().toLowerCase();
  if (!normalized) return null;

  const match = itemMasters.find((item) => {
    const product = productForItemMaster(products, item);
    return [
      item.id,
      item.item_name,
      item.business_item_code,
      item.barcode,
      item.supplier_item_code,
      product?.id,
      product?.business_product_code,
      product?.barcode_value,
      product?.barcode,
      product ? getProductDisplayCode(product) : null,
    ].some((entry) => String(entry || "").toLowerCase() === normalized);
  });

  if (!match) return null;
  return resolveItem(match, products);
}

export function searchItems(
  itemMasters: ItemMaster[],
  products: Product[],
  query: string,
  limit = 12,
): MobileResolvedItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  return itemMasters
    .filter((item) => itemSearchBlob(item, productForItemMaster(products, item)).includes(normalized))
    .slice(0, limit)
    .map((item) => resolveItem(item, products));
}

export function resolveItem(item: ItemMaster, products: Product[]): MobileResolvedItem {
  const product = productForItemMaster(products, item);
  return {
    item,
    product,
    code: itemOperationalCode(item, product),
    locationId: product?.current_location_id || null,
    qtyOnHand: Number(item.current_stock_quantity ?? 0),
    unit: item.default_unit || "pcs",
    statusLabel: String(product?.status || "Ready"),
  };
}

export function itemInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "•";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}
