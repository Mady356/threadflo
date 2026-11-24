import { NextResponse } from "next/server";
import { productionActor } from "@/lib/server/production-workspace";
import {
  listProductionOrders,
  getProductionOrder,
  productionPendingOrders,
  saveProductionOrder,
  convertCustomerWork,
  convertSalesOrder,
  planProductionLines,
} from "@/lib/server/production-orders";
import { captureBody } from "@/lib/server/capture-http";
import { authErrorResponse } from "@/lib/server/auth";
import { linkedProductionOrders } from "@/lib/server/production-orders";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    const a = await productionActor(request),
      params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      id = params.get("id") || "";
    if (id)
      return NextResponse.json(
        { orders: [await getProductionOrder(a, entity, id)], pending: [] },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    if (params.has("sourceOrder"))
      return NextResponse.json(
        await linkedProductionOrders(
          a,
          entity,
          params.get("sourceOrder") || "",
          Number(params.get("offset") || 0),
        ),
        { headers: { "Cache-Control": "private, no-store" } },
      );
    const [orders, pending] = await Promise.all([
      listProductionOrders(a, entity),
      productionPendingOrders(a, entity),
    ]);
    return NextResponse.json(
      { orders, pending },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    return authErrorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    const a = await productionActor(request),
      body = await captureBody(request);
    const result = body.planLines
      ? await planProductionLines(a, body)
      : body.sourceOrderId
        ? await convertSalesOrder(
            a,
            body.entity,
            body.sourceOrderId,
            body.sourceRevision,
            body.operationId,
            body.workType,
          )
        : body.sourceVisitId
          ? await convertCustomerWork(
              a,
              body.entity,
              body.sourceVisitId,
              body.operationId,
            )
          : await saveProductionOrder(
              a,
              body.entity,
              body.operationId,
              body.order,
            );
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return authErrorResponse(e);
  }
}
