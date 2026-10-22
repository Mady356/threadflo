import { bridgeRoute } from "@/lib/bridge/routes";
import { purchaseExport } from "@/lib/bridge/purchase-export";
import { purchaseExportStatus } from "@/lib/bridge/purchase-status";

export const GET = bridgeRoute(async (ctx, _body, _params, request) =>
  purchaseExportStatus(
    ctx,
    new URL(request.url).searchParams.get("purchaseId"),
  ),
);

export const POST = bridgeRoute(async (ctx, body) =>
  purchaseExport(ctx, {
    purchaseId: body.purchaseId,
    connectionId: body.connectionId,
    checkJobId: body.checkJobId,
    confirm: body.confirm,
  }),
);
