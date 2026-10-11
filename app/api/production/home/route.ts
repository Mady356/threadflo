import { NextResponse } from "next/server";
import { instrumentRoute } from "@/lib/server/performance";
import { AuthError } from "@/lib/server/auth";
import { productionAccess, productionActor, productionHomePage } from "@/lib/server/production-workspace";

function errorResponse(error: unknown) {
  return NextResponse.json(
    { error: error instanceof AuthError ? error.message : "Production home is unavailable" },
    { status: error instanceof AuthError ? error.status : 503, headers: { "Cache-Control": "no-store" } },
  );
}

async function handleGET(request: Request) {
  try {
    const actor = await productionActor(request);
    const url = new URL(request.url);
    const entity = url.searchParams.get("entity") || "";
    const filter = ["Active", "Overdue", "Completed", "All"].includes(url.searchParams.get("filter") || "")
      ? String(url.searchParams.get("filter")) : "Active";
    const query = (url.searchParams.get("q") || "").trim().slice(0, 120);
    const rawCursor = Number(url.searchParams.get("cursor") || 0);
    const offset = Number.isSafeInteger(rawCursor) && rawCursor >= 0 ? rawCursor : 0;
    const access = await productionAccess(actor, entity);
    const data = await productionHomePage(actor, entity, { filter, query, offset, limit: 20 }, access);
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export const GET = instrumentRoute("production-home", handleGET);
