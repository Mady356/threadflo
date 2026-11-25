import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  allowedEntities,
  salesActor,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesStoreCreditHistory } from "@/lib/server/sales-store-credit";

export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      q = new URL(request.url).searchParams,
      entity = q.get("entity") || "",
      customer = q.get("customer") || "",
      visit = q.get("visit"),
      offset = Number(q.get("offset") || 0);
    if (
      !UUID.test(entity) ||
      !UUID.test(customer) ||
      (visit !== null && !UUID.test(visit)) ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new AuthError(
        "Choose the original customer, store and credit-history page.",
        400,
      );
    if (!(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Store not authorised.", 403);
    return NextResponse.json(
      await salesStoreCreditHistory(actor, entity, customer, visit, offset),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : NextResponse.json(
          {
            error: "Store credit history is unavailable. Nothing has changed.",
          },
          { status: 503, headers: { "Cache-Control": "private, no-store" } },
        );
  }
}
