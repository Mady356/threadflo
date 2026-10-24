import { NextResponse } from "next/server";
import { bridgeRoute } from "@/lib/bridge/routes";
import {
  supplierPaymentState,
  recordSupplierPayment,
} from "@/lib/bridge/supplier-payments";
export const GET = bridgeRoute(async (ctx, _body, _params, request) =>
  NextResponse.json(
    await supplierPaymentState(
      ctx,
      new URL(request.url).searchParams.get("purchaseId"),
    ),
    { headers: { "Cache-Control": "private, no-store" } },
  ),
);
export const POST = bridgeRoute(async (ctx, body) =>
  NextResponse.json(await recordSupplierPayment(ctx, body), {
    headers: { "Cache-Control": "no-store" },
  }),
);
