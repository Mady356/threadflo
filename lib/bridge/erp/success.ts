/**
 * Success ERP connector — deliberately a stub.
 *
 * We do not yet have Success ERP's integration specification, so this
 * connector only performs a reachability check for the chosen connection
 * method and reports every data operation as unsupported. When the spec
 * arrives, all Success-specific behaviour is added here and nowhere else:
 * the rest of Threadflo already talks to it through ThreadfloERPConnector.
 */

import type { AgentInstructionResult } from "../types";
import { BaseConnector, NO_CAPABILITIES, type ConnectorPlan, type ErpCapabilities, type ErpOperation, type InterpretedResult } from "./connector";

export const SUCCESS_MODES = [
  { value: "bridge_local_http", label: "Local API", help: "Success ERP's API on your network" },
  { value: "bridge_odbc", label: "Database / ODBC", help: "Read the Success database through an ODBC data source" },
  { value: "bridge_files", label: "Import / export files", help: "Exchange files through a shared folder" },
  { value: "vendor_api", label: "Vendor API", help: "Success ERP's hosted API (needs vendor credentials)" },
  { value: "custom", label: "Custom", help: "Set up with the Threadflo team" },
] as const;

export class SuccessConnector extends BaseConnector {
  readonly provider = "success";
  readonly capabilities: ErpCapabilities = { ...NO_CAPABILITIES, requiresBridge: this.settings.mode !== "vendor_api" };

  healthCheck(): ConnectorPlan<{ company?: string }> {
    const c = this.settings.config;
    const base = { operation: "health_check" as const, category: "erp" as const, direction: "check" as const, idempotent: true, title: "Check Success ERP" };
    switch (this.settings.mode) {
      case "bridge_local_http": {
        const port = Number(c.port) || 80;
        return { ...base, instruction: { transport: "local_http", host: String(c.server || "127.0.0.1"), port, method: "GET", path: String(c.healthPath || "/"), timeoutMs: 8000 } };
      }
      case "bridge_odbc":
        return { ...base, instruction: { transport: "odbc_query", dsn: String(c.dsn || c.database || ""), query: "SELECT 1", timeoutMs: 8000 } };
      case "bridge_files":
        return { ...base, instruction: { transport: "folder_list", folder: "import" } };
      default:
        return { ...base, instruction: { transport: "unsupported", reason: "Success ERP's vendor API details are not available yet." } };
    }
  }

  interpret(operation: ErpOperation, result: AgentInstructionResult): InterpretedResult {
    if (operation !== "health_check" && operation !== "connect") {
      return { ok: false, summary: "Not supported yet", code: "not_supported" };
    }
    const failed = this.transportFailure(result);
    if (failed) return { ...failed, code: failed.code === "connect_refused" ? "success_unreachable" : failed.code };
    if (this.settings.mode === "bridge_local_http") {
      return { ok: true, summary: "Success ERP server responded", data: { status: result.status } };
    }
    if (this.settings.mode === "bridge_files") {
      return { ok: true, summary: "Exchange folder is available", data: { files: result.files?.length ?? 0 } };
    }
    return { ok: true, summary: "Database reachable" };
  }
}
