import { bridgeRoute } from "@/lib/bridge/routes";
import { purchaseExport } from "@/lib/bridge/purchase-export";
import { purchaseExportStatus } from "@/lib/bridge/purchase-status";
import { NextResponse } from "next/server";

export const GET = bridgeRoute(async (ctx, _body, _params, request) =>
  NextResponse.json(
    await purchaseExportStatus(
      ctx,
      new URL(request.url).searchParams.get("purchaseId"),
    ),
    { headers: { "Cache-Control": "no-store" } },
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
