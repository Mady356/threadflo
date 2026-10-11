import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { instrumentRoute } from "@/lib/server/performance";
import { allowedEntities, salesActor, UUID } from "@/lib/server/sales-workspace";
import { salesHomePage } from "@/lib/server/sales-home";

async function handleGET(request: Request) {
  try {
    const actor = await salesActor();
    const url = new URL(request.url);
    const entity = url.searchParams.get("entity") || "";
    const entities = await allowedEntities(actor);
    if (!UUID.test(entity) || !entities.includes(entity))
      throw new AuthError("Location not authorised", 403);
    const rawFilter = url.searchParams.get("filter") || "In progress";
    const filter = ["All", "In progress", "Completed"].includes(rawFilter)
      ? (rawFilter as "All" | "In progress" | "Completed")
      : "In progress";
    const query = (url.searchParams.get("q") || "").trim().slice(0, 120);
    const cursor = Number(url.searchParams.get("cursor") || 0);
    const offset = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
    const result = await salesHomePage(actor, { entity, filter, query, offset, limit: 20 });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : NextResponse.json({ error: "Could not load sales" }, { status: 503 });
  }
}

export const GET = instrumentRoute("sales-home", handleGET);
