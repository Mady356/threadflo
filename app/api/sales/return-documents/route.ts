import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { salesActor, requireVisit, UUID } from "@/lib/server/sales-workspace";
import { salesReturnDocuments } from "@/lib/server/sales-return-documents";
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      q = new URL(request.url).searchParams,
      visit = q.get("visit") || "",
      offset = Number(q.get("offset") || 0);
    if (!UUID.test(visit) || !Number.isSafeInteger(offset) || offset < 0)
      throw new AuthError("Check the original return-history request.", 400);
    const source = await requireVisit(actor, visit);
    return NextResponse.json(
      await salesReturnDocuments(actor, source, offset),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : NextResponse.json(
          {
            error:
              "Original return history is unavailable. Nothing has been changed.",
          },
          { status: 503, headers: { "Cache-Control": "private, no-store" } },
        );
  }
}
