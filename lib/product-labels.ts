import { getProductBarcodeValue, getProductDisplayCode, getProductShortCode } from "@/lib/business-product-codes";
import { productCodesFromId } from "@/lib/product-ids";
import type * as T from "@/lib/os-types";

export type ProductLabelCodes = {
  productCode: string;
  shortCode: string;
  legacyBarcode: string;
  barcodeValue: string;
};

export function getProductLabelCodes(product: Pick<T.Product, "id" | "barcode" | "palki_sku" | "business_product_code" | "barcode_value">): ProductLabelCodes {
  const codes = productCodesFromId(product.id);
  const productCode = getProductDisplayCode(product);
  const barcodeValue = getProductBarcodeValue(product);
  return {
    productCode,
    shortCode: getProductShortCode(product),
    legacyBarcode: product.barcode || codes.barcode,
    barcodeValue,
  };
}

export function getProductScanTab(
  product: T.Product,
  data: {
    currentVersion?: T.ProductVersion | null;
    jobs?: T.ProductionJob[];
    qcRecords?: T.QCRecord[];
    saleLines?: T.SaleLineItem[];
    saleEntries?: T.SaleEntry[];
    interactions?: T.CustomerInteraction[];
    purchases?: T.PurchaseEntry[];
    purchaseLines?: T.PurchaseLineItem[];
  } = {},
): "purchase" | "production" | "inventory" | "sales" {
  const stage = data.currentVersion?.stage || product.status;
  const hasActiveJob = (data.jobs || []).some((job) => job.product_id === product.id && !["completed", "cancelled"].includes(job.status));
  const hasOpenQc = (data.qcRecords || []).some((record) => record.product_id === product.id && record.resolution_status === "open");
  if (hasActiveJob || hasOpenQc || /production|work|qc|karigar|tailor|dyer|finisher/i.test(`${stage} ${product.status}`)) return "production";

  const hasSale = (data.saleLines || []).some((line) => line.product_id === product.id);
  const hasCustomerActivity = (data.interactions || []).some((interaction) => interaction.product_id === product.id);
  if (["ready_for_sale", "finished_good", "sold", "returned"].includes(stage) || ["ready", "active", "sold", "returned"].includes(product.status) || hasSale || hasCustomerActivity) return "sales";

  const purchaseLine = (data.purchaseLines || []).find((line) =>
    line.product_id === product.id ||
    line.internal_code === product.id ||
    line.internal_code === product.barcode ||
    line.internal_code === product.business_product_code ||
    line.mapped_business_product_code === product.business_product_code ||
    line.supplier_item_code === product.supplier_item_code
  );
  const purchase = purchaseLine ? (data.purchases || []).find((row) => row.id === purchaseLine.purchase_entry_id) : null;
  if (product.supplier_id || stage === "raw_fabric" || purchase?.status === "pending_review" || purchaseLine?.mapping_status === "needs_review") return "purchase";

  return "inventory";
}

export function buildProductScanPath(
  product: T.Product,
  data: Parameters<typeof getProductScanTab>[1] = {},
): string {
  const tab = getProductScanTab(product, data);
  return `/products/${encodeURIComponent(product.id)}?source=scan&tab=${tab}`;
}
