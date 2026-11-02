/**
 * ERP / accounting systems people can pick during setup.
 *
 * `availability` is honest about what works today:
 *  - direct:    a real connector exists (TallyPrime)
 *  - limited:   connector exists but only checks the connection (Success ERP,
 *               until its integration spec is known)
 *  - threadflo: cloud connection managed in Threadflo Bridge settings (Zoho Books)
 *  - files:     no direct connector yet; works through import/export files now
 */

import type { ErpConnectionMode } from "../types";

export type ErpCatalogEntry = {
  id: string;
  name: string;
  description: string;
  availability: "direct" | "limited" | "threadflo" | "files" | "none";
  modes: ErpConnectionMode[];
  defaultMode: ErpConnectionMode | null;
  keywords?: string;
};

export const ERP_CATALOG: ErpCatalogEntry[] = [
  { id: "tally", name: "TallyPrime", description: "Popular in fashion & retail", availability: "direct", modes: ["bridge_local_http"], defaultMode: "bridge_local_http", keywords: "tally erp 9 prime" },
  { id: "success", name: "Success ERP", description: "Apparel & retail ERP", availability: "limited", modes: ["bridge_local_http", "bridge_odbc", "bridge_files", "vendor_api", "custom"], defaultMode: "bridge_local_http" },
  { id: "ginesys", name: "Ginesys", description: "Fashion retail ERP", availability: "files", modes: ["bridge_files"], defaultMode: "bridge_files" },
  { id: "logic", name: "LOGIC ERP", description: "Retail & distribution", availability: "files", modes: ["bridge_files"], defaultMode: "bridge_files" },
  { id: "zoho_books", name: "Zoho Books", description: "Cloud accounting", availability: "threadflo", modes: ["vendor_api"], defaultMode: "vendor_api", keywords: "zoho" },
  { id: "gofrugal", name: "GoFrugal", description: "Retail POS & ERP", availability: "files", modes: ["bridge_files"], defaultMode: "bridge_files" },
  { id: "marg", name: "Marg ERP", description: "Accounting & inventory", availability: "files", modes: ["bridge_files"], defaultMode: "bridge_files" },
  { id: "busy", name: "BUSY", description: "Accounting & inventory", availability: "files", modes: ["bridge_files"], defaultMode: "bridge_files" },
  { id: "sap_b1", name: "SAP Business One", description: "ERP for growing businesses", availability: "files", modes: ["bridge_files"], defaultMode: "bridge_files", keywords: "sap b1" },
  { id: "dynamics", name: "Microsoft Dynamics", description: "Business Central / NAV", availability: "files", modes: ["bridge_files"], defaultMode: "bridge_files", keywords: "microsoft business central nav" },
  { id: "netsuite", name: "NetSuite", description: "Oracle cloud ERP", availability: "files", modes: ["bridge_files"], defaultMode: "bridge_files", keywords: "oracle" },
  { id: "custom", name: "Other / Custom ERP", description: "Connect via API or files", availability: "files", modes: ["bridge_files", "custom"], defaultMode: "bridge_files", keywords: "other custom in-house" },
  { id: "none", name: "I don't use one", description: "You can add one later", availability: "none", modes: [], defaultMode: null },
];

export function catalogEntry(id: string): ErpCatalogEntry | undefined {
  return ERP_CATALOG.find((e) => e.id === id);
}

export const MODE_LABEL: Record<ErpConnectionMode, string> = {
  bridge_local_http: "Threadflo Bridge",
  bridge_odbc: "Database / ODBC",
  bridge_files: "Import / export files",
  vendor_api: "Vendor API",
  custom: "Custom",
};

export function searchCatalog(query: string): ErpCatalogEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return ERP_CATALOG;
  return ERP_CATALOG.filter((e) => `${e.name} ${e.description} ${e.keywords ?? ""}`.toLowerCase().includes(q));
}
