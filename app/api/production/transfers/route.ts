import { NextResponse } from "next/server";
import { productionActor } from "@/lib/server/production-workspace";
import {
  listTransfers,
  recordTransfer,
} from "@/lib/server/production-transfers";
import { captureBody } from "@/lib/server/capture-http";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    return NextResponse.json(
      await listTransfers(
        await productionActor(request),
        params.get("entity") || "",
        params.get("id") || "",
        Number(params.get("offset") || 0),
      ),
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
    return NextResponse.json(
      await recordTransfer(
        await productionActor(request),
        await captureBody(request),
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
