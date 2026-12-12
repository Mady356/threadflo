export const AGENT_ROLES = [
  { id: "advertising", title: "Advertising", capabilities: ["creative.compose"],
    owner: "Advertising creative project", prerequisite: "Approved product references, copy and candidate review. Campaign execution requires separate channel access and authority." },
  { id: "product_stock", title: "Product & Stock", capabilities: ["report.stock", "report.unsold", "report.slow", "product_stock.profile", "product_stock.review"],
    owner: "Inventory and sales services", prerequisite: "Current branch inventory and recorded sales. Storefront availability requires its own source." },
  { id: "order_operations", title: "Order Operations", capabilities: ["orders.operations"],
    owner: "Order and fulfillment services", prerequisite: "Authorised Sales orders and exact source evidence. Staff follow-up is available for unsupported external actions." },
  { id: "cash_reconciliation", title: "Cash & Reconciliation", capabilities: ["report.payments"],
    owner: "Accounting domain", prerequisite: "Customer balances use recorded sales. Existing deterministic connected reconciliation needs a granted source and exact order, payment, settlement and bank references." },
  { id: "storefront_conversion", title: "Storefront & Conversion", capabilities: ["storefront.inspect", "storefront.preview", "storefront.review"],
    owner: "Storefront investigation and local preview services", prerequisite: "Authorized exact store and read-only destination, bounded task inspection and scoped product facts. Supported local demonstrations retain independent verification; publication requires a separate adapter and approval." },
  { id: "customer_assistance", title: "Staff-first Customer Assistance", capabilities: ["product.customer_reply"],
    owner: "Staff using Ask Threadflo", prerequisite: "An authorized product and reviewed evidence for its exact scope." },
] as const;
