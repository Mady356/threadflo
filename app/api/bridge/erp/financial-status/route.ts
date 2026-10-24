import { NextResponse } from "next/server";
import { bridgeRoute } from "@/lib/bridge/routes";
import { financialStatus } from "@/lib/bridge/financial-status";
export const GET = bridgeRoute(async (ctx, _body, _params, request) =>
  NextResponse.json(
    await financialStatus(
      ctx,
      new URL(request.url).searchParams.get("visitId"),
    ),
    { headers: { "Cache-Control": "private, no-store" } },
  ),
);
