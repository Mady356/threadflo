import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { listPage } from "@/lib/list-page";
import { instrumentRoute } from "@/lib/server/performance";
import { productionAccess, productionActor, productionProductSearch } from "@/lib/server/production-workspace";
import { noteSearch, noteSearchFailure } from "@/lib/observability/hooks";

async function handleGET(request: Request) {
  try {
    const actor = await productionActor(request), url = new URL(request.url), page = listPage(url.searchParams);
    const entity = url.searchParams.get("entity") || "";
    const access = await productionAccess(actor, entity);
    const result = await productionProductSearch(actor, entity, {
      query: page.search, offset: page.offset, limit: page.size,
    }, access);
    await noteSearch(actor, { resultCount: result.products.length, queryLength: page.search.length, offset: page.offset });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    try {
      const actor = await productionActor(request);
      await noteSearchFailure(actor, error);
    } catch { /* The search response stays the same when diagnostics are unavailable. */ }
    return NextResponse.json({ error: error instanceof AuthError ? error.message : "Product search unavailable" }, {
      status: error instanceof AuthError ? error.status : 503,
    });
  }
}
export const GET = instrumentRoute("production-product-search", handleGET);
