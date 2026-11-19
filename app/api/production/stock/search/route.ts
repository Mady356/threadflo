import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { listPage } from "@/lib/list-page";
import { instrumentRoute } from "@/lib/server/performance";
import { productionAccess, productionActor, productionStockSearch } from "@/lib/server/production-workspace";

async function handleGET(request: Request) {
  try {
    const actor = await productionActor(request), url = new URL(request.url), page = listPage(url.searchParams);
    const entity = url.searchParams.get("entity") || "";
    const access = await productionAccess(actor, entity);
    return NextResponse.json(await productionStockSearch(actor, entity, {
      query: page.search, location: url.searchParams.get("location") || undefined,
      product: url.searchParams.get("product") || undefined, mode: url.searchParams.get("mode") || "available",
      offset: page.offset, limit: page.size,
      currentEntityOnly: url.searchParams.get('scope') === 'store',
    }, access), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AuthError ? error.message : "Stock search unavailable" }, {
      status: error instanceof AuthError ? error.status : 503,
    });
  }
}
export const GET = instrumentRoute("production-stock-search", handleGET);
