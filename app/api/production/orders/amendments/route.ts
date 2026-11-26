import { NextResponse } from "next/server";
import { authErrorResponse } from "@/lib/server/auth";
import { captureBody } from "@/lib/server/capture-http";
import { hashPayload } from "@/lib/server/operational/authz";
import { productionActor } from "@/lib/server/production-workspace";
import {
  commitProductionAmendment,
  productionAmendmentContext,
} from "@/lib/server/production-amendments";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  try {
    const actor = await productionActor(request),
      params = new URL(request.url).searchParams;
    return NextResponse.json(
      await productionAmendmentContext(
        actor,
        params.get("entity") || "",
        params.get("order") || "",
      ),
      { headers },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await productionActor(request),
      body = await captureBody(request);
    const result = await commitProductionAmendment(actor, body);
    return NextResponse.json(
      {
        ...result,
        version: 1,
        entity: body.entity,
        orderId: body.orderId,
        operationId: body.operationId,
        requestHash: hashPayload(body),
      },
      { headers },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
