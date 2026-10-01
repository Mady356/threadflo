import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { listPage } from "@/lib/list-page";
import { instrumentRoute } from "@/lib/server/performance";
import { productionAccess, productionActor, productionProductSearch } from "@/lib/server/production-workspace";

async function handleGET(request: Request) {
  try {
    const actor = await productionActor(request), url = new URL(request.url), page = listPage(url.searchParams);
    const entity = url.searchParams.get("entity") || "";
    const access = await productionAccess(actor, entity);
    return NextResponse.json(await productionProductSearch(actor, entity, {
      query: page.search, offset: page.offset, limit: page.size,
    }, access), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AuthError ? error.message : "Product search unavailable" }, {
      status: error instanceof AuthError ? error.status : 503,
    });
  }
}
export const GET = instrumentRoute("production-product-search", handleGET);
