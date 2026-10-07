import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError, postVoucher } from "@/lib/bridge/service";
import type { ErpVoucher } from "@/lib/bridge/erp/connector";

const KINDS = new Set(["sale", "purchase", "sales_return", "purchase_return"]);

/**
 * Threadflo -> accounting. Posts a voucher to the organisation's primary
 * system (or `connectionId`) through Bridge and returns the queued job. The
 * caller never needs to know which ERP is underneath.
 */
export const POST = bridgeRoute(async (ctx, body) => {
  if (!KINDS.has(String(body.kind))) throw new BridgeError("Unknown voucher kind.");
  const job = await postVoucher(ctx, body.kind as "sale", body.voucher as ErpVoucher, { connectionId: typeof body.connectionId === "string" ? body.connectionId : undefined });
  return { jobId: job.id, status: job.status };
});
