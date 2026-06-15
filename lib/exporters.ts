import type { CustomerFeedback, InventoryUnit, Product, QCIssue } from "@/lib/types";

function csv(rows: Array<Record<string, unknown>>) {
  const headers = Array.from(rows.reduce((keys, row) => {
    Object.keys(row).forEach((key) => keys.add(key));
    return keys;
  }, new Set<string>()));
  const escape = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  return [headers.join(","), ...rows.map((row) => headers.map((header) => escape(row[header])).join(","))].join("\n");
}

export function exportProductMaster(products: Product[]) {
  return csv(products.map((product) => ({ sku: product.sku, design_id: product.design_id, title: product.title, category: product.category, status: product.status, price: product.price, stock: product.stock })));
}

export function exportInventory(units: InventoryUnit[]) {
  return csv(units.map((unit) => ({ sku: unit.sku, product_id: unit.product_id, barcode_qr: unit.barcode_qr, location: unit.location, status: unit.status, cost_price: unit.cost_price, selling_price: unit.selling_price })));
}

export function exportQCReport(issues: QCIssue[]) {
  return csv(issues.map((issue) => ({ product_id: issue.product_id, inventory_unit_id: issue.inventory_unit_id, issue_type: issue.issue_type, severity: issue.severity, component: issue.affected_component, status: issue.resolution_status })));
}

export function exportSalesFeedback(feedback: CustomerFeedback[]) {
  return csv(feedback.map((item) => ({ product_id: item.product_id, customer_id: item.customer_id, tag: item.feedback_tag, sentiment: item.sentiment, notes: item.notes })));
}

export function exportAccountingCsv(products: Product[]) {
  return csv(products.map((product) => ({ sku: product.sku, title: product.title, posted_revenue: product.status === "sold" ? product.price : 0, accounting_code: product.sku || product.id })));
}
