"use client";
import { DesktopWorkspace } from "./DesktopWorkspace";
import type { DesktopAdapter } from "./adapter";
async function unavailable(): Promise<never> {
  throw Error(
    "Use the installed desktop application for native printer and ERP setup.",
  );
}
const adapter: DesktopAdapter = {
  preview: true,
  status: async () => ({
    paired: true,
    online: false,
    version: "0.2.0-preview",
    printers: [],
  }),
  workspace: async () => {
    const response = await fetch("/api/bridge/preview", { cache: "no-store" });
    if (!response.ok) throw Error("Internal preview access unavailable.");
    return response.json();
  },
  pair: unavailable,
  unpair: unavailable,
  discover: unavailable,
  addPrinter: unavailable,
  printerAction: unavailable,
  disconnectErp: unavailable,
  tallyDiscover: unavailable,
  tallyConnect: unavailable,
};
export function PreviewWorkspace({
  initialTab = "printers",
}: {
  initialTab?: "printers" | "erp";
}) {
  return <DesktopWorkspace adapter={adapter} initialTab={initialTab} />;
}
