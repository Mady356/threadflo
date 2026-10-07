import { ErpCapabilityError, NO_CAPABILITIES, type ConnectorConfig, type ErpCapabilities, type ThreadfloERPConnector } from "./connector";
import { FileExchangeConnector } from "./files";
import { SuccessConnector } from "./success";
import { TallyConnector } from "./tally";

/**
 * The only place that knows which class backs which provider. Adding an ERP
 * means adding a connector and one line here.
 */
export function createConnector(provider: string, settings: ConnectorConfig): ThreadfloERPConnector | null {
  if (provider === "tally") return new TallyConnector(settings);
  if (provider === "success") return new SuccessConnector(settings);
  if (settings.mode === "bridge_files") return new FileExchangeConnector(provider, settings);
  // zoho_books (managed by lib/integrations/accounting) and custom/vendor modes
  // without a connector have no Bridge execution path.
  return null;
}

export function capabilitiesFor(provider: string, settings: ConnectorConfig): ErpCapabilities {
  const connector = createConnector(provider, settings);
  if (connector) return connector.capabilities;
  if (provider === "zoho_books") {
    return { ...NO_CAPABILITIES, supportsSales: true, supportsPurchases: true, supportsReturns: true, supportsMasters: true, supportsWebhooks: true, requiresBridge: false };
  }
  return { ...NO_CAPABILITIES, requiresBridge: settings.mode !== "vendor_api" };
}

export { ErpCapabilityError };
