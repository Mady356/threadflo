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
export type Workspace = {
  printers: PrinterView[];
  jobs: JobView[];
  connections: ErpConnectionView[];
};
export type DesktopAdapter = {
  tallyReview?(id:string,operation:string,payload:string):Promise<unknown>;
  preview?: boolean;
  previewLabel?: string;
  status(): Promise<NativeStatus>;
  workspace(): Promise<Workspace>;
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
    }))
    .filter((row) => row.name && row.guid);
}
