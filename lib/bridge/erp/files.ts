/**
 * File exchange connector — works with any ERP that can import or export files.
 *
 * Outbound vouchers are written as JSON into the approved export folder on the
 * Bridge computer; the ERP (or its operator) imports them from there. Reading
 * import files back into Threadflo is not part of Phase 1, so inventory/master
 * reads stay unsupported rather than half-working.
 */

import type { AgentInstructionResult } from "../types";
import { BaseConnector, type ConnectorPlan, type ErpCapabilities, type ErpOperation, type ErpReturn, type ErpVoucher, type InterpretedResult } from "./connector";

const safeName = (s: string) => s.replace(/[^\w.-]+/g, "_").slice(0, 80);

export class FileExchangeConnector extends BaseConnector {
  readonly capabilities: ErpCapabilities = {
    supportsSales: true,
    supportsPurchases: true,
    supportsReturns: true,
    supportsInventory: false,
    supportsMasters: false,
    supportsPayments: false,
    supportsWebhooks: false,
    requiresBridge: true,
  };

  constructor(readonly provider: string, settings: ConstructorParameters<typeof BaseConnector>[0]) {
    super(settings);
  }

  healthCheck(): ConnectorPlan<{ company?: string }> {
    return { operation: "health_check", category: "export", direction: "check", idempotent: true, title: "Check exchange folders", instruction: { transport: "folder_list", folder: "export" } };
  }

  private write(kind: string, voucher: ErpVoucher, operation: ErpOperation, title: string): ConnectorPlan<{ remoteId?: string }> {
    const fileName = `threadflo-${kind}-${safeName(voucher.number)}.json`;
    const content = JSON.stringify({ schema: "threadflo.voucher.v1", kind, ...voucher }, null, 2);
    // Writing the same file twice overwrites it, so a retry cannot duplicate.
    return { operation, category: "export", direction: "push", idempotent: true, title, instruction: { transport: "folder_write", folder: "export", fileName, content } };
  }

  createSale(sale: ErpVoucher) { return this.write("sale", sale, "create_sale", `Sales ${sale.number} → export folder`); }
  createPurchase(p: ErpVoucher) { return this.write("purchase", p, "create_purchase", `Purchase ${p.number} → export folder`); }
  createReturn(r: ErpReturn) { return this.write(r.kind, r, "create_return", `Return ${r.number} → export folder`); }

  interpret(operation: ErpOperation, result: AgentInstructionResult): InterpretedResult {
    const failed = this.transportFailure(result);
    if (failed) return failed;
    if (operation === "health_check" || operation === "connect") return { ok: true, summary: "Export folder is ready" };
    return { ok: true, summary: "File written to the export folder", data: { file: result.detail } };
  }
}
