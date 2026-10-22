import { bridgeRoute } from "@/lib/bridge/routes";
import { purchaseExport } from "@/lib/bridge/purchase-export";

export const POST = bridgeRoute(async (ctx, body) =>
  purchaseExport(ctx, {
    purchaseId: body.purchaseId,
    connectionId: body.connectionId,
    checkJobId: body.checkJobId,
    confirm: body.confirm,
  }),
);
