export const maxCsvBytes = 2_000_000;
export const maxCsvRows = 500;

export const masterLists = {
  items: {
    label: "Items", noun: "item", destination: "Item Master", href: "/more/products",
    headers: ["Name", "Code", "Category", "Fabric", "Colour", "Size", "HSN", "Unit", "Price", "Parent code", "Supplier name", "Supplier GSTIN", "Supplier article code"],
  },
  supplier: {
    label: "Suppliers", noun: "supplier", destination: "Supplier Master", href: "/more/suppliers",
    headers: ["Name", "Phone", "City", "GSTIN", "State", "Notes"],
  },
  customer: {
    label: "Customers", noun: "customer", destination: "Customer Master", href: "/more/customers",
    headers: ["Name", "Phone", "City", "GSTIN", "State", "Type", "Notes"],
  },
} as const;

export type MasterKind = keyof typeof masterLists;
export const isMasterKind = (value: string): value is MasterKind => Object.hasOwn(masterLists, value);
export type ImportState = "pending" | "created" | "exists" | "correction";
export type ImportRow = { number: number; name: string; state: ImportState; reason: string | null; id: string | null };
export type MasterImport = { id: string; kind: MasterKind; file: string; confirmed: boolean; rows: ImportRow[] };
export const correctionColumns = ["Original row", "Correction reason", "Extra cells"];
