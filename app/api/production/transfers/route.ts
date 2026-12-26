import { NextResponse } from "next/server";
import { productionActor } from "@/lib/server/production-workspace";
import {
  listTransfers,
  recordTransfer,
  transferOperation,
  transferMovements,
} from "@/lib/server/production-transfers";
import { hashPayload } from "@/lib/server/operational/authz";
import { captureBody } from "@/lib/server/capture-http";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { costsFor } from "@/lib/buying-prices";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const actor = await productionActor(request);
    if (params.has("movements"))
      return NextResponse.json(
        await transferMovements(
          actor,
          params.get("entity") || "",
          params.get("id") || "",
          Number(params.get("offset") || 0),
        ),
        { headers: { "Cache-Control": "private, no-store" } },
      );
    if (params.has("operation"))
      return NextResponse.json(
        await transferOperation(
          actor,
          params.get("entity") || "",
          params.get("id") || "",
          params.get("operation") || "",
          params.get("hash") || "",
        ),
        { headers: { "Cache-Control": "private, no-store" } },
      );
    return NextResponse.json(
      costsFor(actor.role, await listTransfers(
        actor,
        params.get("entity") || "",
        params.get("id") || "",
        Number(params.get("offset") || 0),
        params.get("q") || "",
        params.get("state") || "active",
      )),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const actor = await productionActor(request),
      body = await captureBody(request),
      requestHash = hashPayload(body);
    return NextResponse.json(
      {
        ...(await recordTransfer(actor, body)),
        version: 1,
        entity: body.entity,
        operation: body.operation,
        requestHash,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
