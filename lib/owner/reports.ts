export type OwnerReportDomain = "inventory" | "sales" | "production" | "customers" | "suppliers";

export type OwnerReportDefinition = {
  key: string;
  domain: OwnerReportDomain;
  title: string;
  description?: string;
  filters: Array<"date_range" | "category" | "supplier" | "location" | "customer" | "worker" | "ageing">;
  visualizationType: "table" | "bars" | "trend";
  exportable: boolean;
  href: string;
};

export const OWNER_REPORTS: OwnerReportDefinition[] = [
  {
    key: "inventory_ageing",
    domain: "inventory",
    title: "Inventory ageing",
    description: "Stock with no recorded movement by age bucket",
    filters: ["ageing", "category", "supplier", "location"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/inventory_ageing",
  },
  {
    key: "inventory_by_category",
    domain: "inventory",
    title: "Stock by category",
    filters: ["category", "location"],
    visualizationType: "bars",
    exportable: true,
    href: "/owner/reports/inventory_by_category",
  },
  {
    key: "inventory_by_supplier",
    domain: "inventory",
    title: "Supplier concentration",
    filters: ["supplier", "ageing"],
    visualizationType: "bars",
    exportable: true,
    href: "/owner/reports/inventory_by_supplier",
  },
  {
    key: "sales_by_category",
    domain: "sales",
    title: "Sales by category",
    filters: ["date_range", "category"],
    visualizationType: "bars",
    exportable: true,
    href: "/owner/reports/sales_by_category",
  },
  {
    key: "sales_by_product",
    domain: "sales",
    title: "Sales by product",
    filters: ["date_range", "category"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/sales_by_product",
  },
  {
    key: "sales_by_customer",
    domain: "sales",
    title: "Sales by customer",
    filters: ["date_range", "customer"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/sales_by_customer",
  },
  {
    key: "production_ageing",
    domain: "production",
    title: "Job ageing",
    filters: ["worker"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/production_ageing",
  },
  {
    key: "production_by_worker",
    domain: "production",
    title: "By external worker",
    filters: ["worker"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/production_by_worker",
  },
  {
    key: "customer_purchase_value",
    domain: "customers",
    title: "Customer value",
    filters: ["date_range", "customer"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/customer_purchase_value",
  },
  {
    key: "supplier_purchase_value",
    domain: "suppliers",
    title: "Purchases by supplier",
    filters: ["date_range", "supplier"],
    visualizationType: "bars",
    exportable: true,
    href: "/owner/reports/supplier_purchase_value",
  },
  {
    key: "supplier_ageing_stock",
    domain: "suppliers",
    title: "Ageing stock by supplier",
    filters: ["supplier", "ageing"],
    visualizationType: "table",
    exportable: true,
    href: "/owner/reports/supplier_ageing_stock",
  },
];

export function getReportsForDomain(domain: OwnerReportDomain) {
  return OWNER_REPORTS.filter((report) => report.domain === domain);
}

export function getReportByKey(key: string) {
  return OWNER_REPORTS.find((report) => report.key === key) || null;
}
