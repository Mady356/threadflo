import type {
  ErpConnectionView,
  JobView,
  PrinterView,
} from "@/lib/bridge/types";
export type NativeStatus = {
  initializing?: boolean;
  paired: boolean;
  online: boolean;
  version: string;
  desktopVersion?: string;
  server?: string;
  deviceId?: string;
  osVersion?: string;
  lastContact?: number;
  tallyReachable?: boolean;
  tallyStatusCode?: string;
  tallyCompany?: string;
  tallyCompanyGuid?: string;
  deviceName?: string;
  businessName?: string;
  lastError?: string;
  printers: { systemName: string; driver?: string; status: string }[];
};
export type StartupState = { available: boolean; enabled: boolean };
export type PrintJob = JobView & {
  printerArchived?: boolean;
  printKind?: string;
  reviewToken?: string;
  operatorOutcome?: "printed" | "missing" | "closed" | null;
  requestedAt?: string;
};
export type LabelPage = {
  labels: Array<{ index: number; barcode: string; detail: string }>;
  total: number;
  next: number | null;
};
export type PrintPage = { jobs: PrintJob[]; nextCursor: string | null };
export type PrintResolution =
  "printed" | "missing" | "closed" | "retryAll" | "retryRemaining";
export type ZohoStatus = {
  configured: boolean;
  company: string | null;
  label: string;
  sync: string | null;
};
export type Workspace = {
  zoho?: ZohoStatus | null;
  printers: PrinterView[];
  jobs: PrintJob[];
  nextCursor?: string | null;
  connections: (ErpConnectionView & {
    setupComplete?: boolean;
    syncEnabled?: boolean | null;
    /** Entries wait until someone sends them from Threadflo. */
    checkFirst?: boolean;
    pendingReview?: number;
  })[];
};
export type DesktopAdapter = {
  zohoReview?(operation: string, payload: string): Promise<unknown>;
  tallyReview?(
    id: string,
    operation: string,
    payload: string,
  ): Promise<unknown>;
  preview?: boolean;
  previewLabel?: string;
  status(): Promise<NativeStatus>;
  /** Read, or with a value change, whether Bridge starts with Windows. */
  startup?(enabled?: boolean): Promise<StartupState>;
  workspace(): Promise<Workspace>;
  printQueue?(
    view: "pending" | "history" | "test",
    cursor: string,
  ): Promise<PrintPage>;
  printLabelPage?(id:string,token:string,offset:string): Promise<LabelPage>;
  reprintLabels?(id:string,token:string,selection:string): Promise<{jobId:string}>;
  printReview?(
    id: string,
    token: string,
    operation: PrintResolution,
  ): Promise<unknown>;
  printerEdit?(
    id: string,
    field: "name" | "purpose",
    value: string,
  ): Promise<unknown>;
  pair(code: string, name: string): Promise<unknown>;
  unpair(): Promise<unknown>;
  discover(): Promise<unknown>;
  addPrinter(name: string, purpose: string): Promise<unknown>;
  printerAction(id: string, operation: "test" | "remove"): Promise<unknown>;
  disconnectErp(id: string): Promise<unknown>;
  tallyDiscover(): Promise<{ xml: string }>;
  tallyConnect(company: string, companyGuid: string): Promise<unknown>;
};
export function tallyCompanies(xml: string) {
  if (xml.length > 2_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw Error("Unsafe Tally response");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (
    doc.querySelector("parsererror") ||
    !doc.querySelector("ENVELOPE BODY DATA COLLECTION")
  )
    throw Error("Tally did not return a company collection");
  return Array.from(doc.querySelectorAll("COLLECTION > COMPANY"))
    .map((node) => ({
      name:
        node.getAttribute("NAME") ||
        node.querySelector("NAME")?.textContent ||
        "",
      guid: node.querySelector("GUID")?.textContent || "",
      year: (() => {
        const value = node.querySelector("STARTINGFROM")?.textContent || "";
        const year = Number(value.match(/^(\d{4})/)?.[1]);
        return year > 1900 && year < 2200
          ? `${year}–${String(year + 1).slice(-2)}`
          : undefined;
      })(),
    }))
    .filter((row) => row.name && row.guid);
}
