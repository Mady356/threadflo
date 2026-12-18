import { validTaxDate } from "@/lib/tax/classification";
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { instrumentRoute } from "@/lib/server/performance";
import { allowedEntities, salesActor, UUID } from "@/lib/server/sales-workspace";
import { salesCatalogueLookup, salesCataloguePage } from "@/lib/server/sales-catalogue";

const text = (url: URL, name: string, max = 120) => (url.searchParams.get(name) || "").trim().slice(0, max);

async function handleGET(request: Request) {
  try {
    const actor = await salesActor();
    const url = new URL(request.url);
    const entity = text(url, "entity", 36), location = text(url, "location", 36);
    if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Location not authorised", 403);
    if (!UUID.test(location)) throw new AuthError("Choose an authorised selling location", 400);
    const headers = { "Cache-Control": "private, no-store" };

    const master = text(url, "master", 64), family = text(url, "family", 64), code = text(url, "code", 200);
    const ids = url.searchParams.has("ids") ? text(url, "ids", 4000).split(",").filter(Boolean) : null;
    if (family && !UUID.test(family)) throw new AuthError("Invalid design", 400);
    if (master || family || code || ids) {
      const taxDate = text(url, "taxDate", 20);
      if (taxDate && !validTaxDate(taxDate)) throw new AuthError("Use a valid tax date.", 400);
      if (ids && (ids.length > 40 || ids.some((id) => id.length > 64)))
        throw new AuthError("Choose up to 40 products", 400);
      return NextResponse.json(
        await salesCatalogueLookup(actor, { entity, location, master: master || undefined, family: family || undefined, code: code || undefined, ids: ids || undefined, taxDate: taxDate || undefined }),
        { headers },
      );
    }

    const liked = url.searchParams.has("liked") ? text(url, "liked", 8000).split(",").filter(Boolean).slice(0, 200) : null;
    const rawPrice = url.searchParams.get("maxPrice");
    const maxPrice = rawPrice && Number.isFinite(Number(rawPrice)) && Number(rawPrice) >= 0 ? Number(rawPrice) : null;
    const cursor = Number(url.searchParams.get("cursor") || 0);
    const offset = Number.isSafeInteger(cursor) && cursor >= 0 && cursor <= 100000 ? cursor : 0;
    const multiple=(key:string)=>{const values=url.searchParams.getAll(key);if(values.length>50||values.some(v=>v.length>120))throw new AuthError('Too many filter values',400);return [...new Set(values.map(v=>v.trim()).filter(Boolean))];};
    const locations=multiple('locations');if(locations.some(id=>!UUID.test(id)))throw new AuthError('Browsing location not authorised',403);
    const minPrice=text(url,'minPrice');if(minPrice&&(!Number.isFinite(Number(minPrice))||Number(minPrice)<0))throw new AuthError('Enter a valid minimum price',400);
    if(rawPrice&&maxPrice===null)throw new AuthError('Enter a valid maximum price',400);
    const sort=text(url,'sort')||'name';if(!['name','price-asc','price-desc'].includes(sort))throw new AuthError('Invalid sort',400);
    const availability=multiple('availability');if(availability.some(v=>!['here','elsewhere','unavailable'].includes(v)))throw new AuthError('Invalid availability',400);
    const result = await salesCataloguePage(actor, {
      entity,
      location,
      offset,
      // facets=0: the caller already holds this branch's facets (search typing).
      facets: url.searchParams.get("facets") !== "0",
      filters: { query: text(url, "q"), category: text(url, "category"), occasion: text(url, "occasion"), liked, maxPrice,categories:multiple('categories'),colours:multiple('colours'),sizes:multiple('sizes'),fabrics:multiple('fabrics'),locations,availability,minPrice,sort:sort as 'name'|'price-asc'|'price-desc',channel:text(url,'channel')==='Wholesale'?'Wholesale':'Retail' },
    });
    return NextResponse.json(result, { headers });
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : NextResponse.json({ error: "Could not load the catalogue" }, { status: 503 });
  }
}

export const GET = instrumentRoute("sales-catalogue", handleGET);
