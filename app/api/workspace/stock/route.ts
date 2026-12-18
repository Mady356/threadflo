import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { catalogueBranch } from "@/lib/server/item-master-catalogue";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "@/lib/server/sales-workspace";
import { decodeCursor, encodeCursor } from "@/lib/server/keyset-cursor";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      actor = await requireOperationalActor();
    await catalogueBranch(actor, entity);
    const view = params.get("view") || "location",
      location = params.get("location") || "",
      product = params.get("product") || "",
      query = (params.get("q") || "").trim(),
      offset = Number(params.get("offset") || 0);
    if (
      !["location", "movements", "journey", "barcodes"].includes(view) ||
      query.length > 160 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 100000 ||
      (location && !UUID.test(location)) ||
      (product && !UUID.test(product)) ||
      (view === "location" && !location) ||
      (["journey", "barcodes"].includes(view) && !product)
    )
      throw new AuthError("Check the stock filters.", 400);
    if (view === "barcodes") {
      const db = createSupabaseAdminClient(),
        identity = await db
          .from("products")
          .select("id")
          .eq("id", product)
          .eq("business_group_id", actor.businessGroupId)
          .eq("current_entity_id", entity)
          .maybeSingle();
      if (identity.error)
        throw new AuthError("Barcode identities unavailable.", 503);
      if (!identity.data)
        throw new AuthError("Item not available in this branch.", 404);
      const result = await db
        .from("inventory_units")
        .select("id,barcode,quantity,status,location_id")
        .eq("product_id", product)
        .eq("company_entity_id", entity)
        .not("barcode", "is", null)
        .neq("barcode", "")
        .order("id")
        .range(offset, offset + 40);
      if (result.error)
        throw new AuthError("Issued barcodes unavailable.", 503);
      return NextResponse.json(
        {
          rows: result.data.slice(0, 40),
          next: result.data.length > 40 ? offset + 40 : null,
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    // Keyset paging when the client sends a cursor or asks for one (keyset=1);
    // the offset read models stay for older clients.
    const keyset = (params.get("keyset") === "1" || params.has("after")) && view !== "journey";
    const after = keyset ? decodeCursor(params.get("after"), view === "location" ? ["id", "title"] : ["id", "at"]) : null;
    const name =
      view === "location"
        ? keyset ? "more_location_stock_after" : "more_location_stock"
        : view === "journey"
          ? "more_stock_journey"
          : keyset ? "more_movement_history_after" : "more_movement_history";
    const args = {
      p_group: actor.businessGroupId,
      p_entity: entity,
      ...(view === "location"
        ? { p_location: location, p_query: query, ...(keyset ? { p_after_title: after?.title ?? null, p_after_id: after?.id ?? null } : { p_offset: offset }) }
        : view === "journey"
          ? { p_product: product }
          : {
              p_location: location || null,
              p_product: product || null,
              p_query: query,
              ...(keyset ? { p_after_at: after?.at ?? null, p_after_id: after?.id ?? null } : { p_offset: offset }),
            }),
    };
    const result = await createSupabaseAdminClient().rpc(name, args);
    if (result.error)
      throw new AuthError(
        /more_scope_denied/.test(result.error.message)
          ? "Stock is not available in this branch."
          : "Stock history unavailable. Apply the More read models migration.",
        /more_scope_denied/.test(result.error.message) ? 403 : 503,
      );
    const data = result.data;
    if (keyset) {
      data.after = encodeCursor(data.cursor);
      delete data.cursor;
      data.next = data.after ? offset + 40 : null;
    }
    if (
      view === "movements" &&
      !["owner", "admin", "manager"].includes(actor.role)
    )
      data.rows = data.rows.map((row: Record<string, unknown>) => ({
        ...row,
        actor_id: null,
      }));
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
