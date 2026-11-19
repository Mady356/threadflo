import { NextResponse } from "next/server";
import {
  passportActor,
  passportDatabase,
  passportLocalDB,
} from "@/lib/server/passport-database";
import { catalogueBranch } from "@/lib/server/item-master-catalogue";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
export async function GET(request: Request) {
  try {
    const actor = await passportActor(request),
      params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      code = (params.get("code") || "").trim(),
      offset = Number(params.get("offset") || 0);
    await catalogueBranch(actor, entity);
    if (
      code.length > 160 ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 100000
    )
      throw new AuthError("Check code and page.", 400);
    const local = passportLocalDB(),
      result = local
        ? {
            data: (
              await local.query("select find_item_code($1,$2,$3,$4,$5) r", [
                actor.businessId,
                actor.businessGroupId,
                entity,
                code,
                offset,
              ])
            ).rows[0].r,
            error: null,
          }
        : await passportDatabase().rpc("find_item_code", {
            p_business: actor.businessId,
            p_group: actor.businessGroupId,
            p_entity: entity,
            p_code: code,
            p_offset: offset,
          });
    if (result.error)
      throw new AuthError("Code lookup unavailable. Check migration 099.", 503);
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
