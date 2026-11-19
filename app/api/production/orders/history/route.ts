import { NextResponse } from "next/server";
import {
  productionActor,
  productionAccess,
  productionLimitedRows,
  productionLocalDB,
} from "@/lib/server/production-workspace";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { UUID } from "@/lib/server/sales-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
export async function GET(request: Request) {
  try {
    const actor = await productionActor(request),
      params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      id = params.get("id") || "",
      offset = Number(params.get("offset") || 0);
    await productionAccess(actor, entity);
    if (!UUID.test(id)) throw new AuthError("Invalid production plan.", 400);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
      throw new AuthError("Invalid page.", 400);
    const [order] = await productionLimitedRows(
      "production_orders",
      { id, business_id: actor.businessId, company_entity_id: entity },
      { limit: 1 },
    );
    if (!order) throw new AuthError("Production plan unavailable.", 404);
    const local = productionLocalDB();
    const rows = local
      ? (
          await local.query(
            "select id,workspace from production_jobs where business_group_id=$1 and company_entity_id=$2 and workspace->'orderGroups' @> $3::jsonb and workspace->>'status'<>'draft' order by created_at desc,id limit 26 offset $4",
            [
              actor.businessGroupId,
              entity,
              JSON.stringify([{ orderId: id }]),
              offset,
            ],
          )
        ).rows
      : await createSupabaseAdminClient()
          .from("production_jobs")
          .select("id,workspace")
          .eq("business_group_id", actor.businessGroupId)
          .eq("company_entity_id", entity)
          .contains("workspace->orderGroups", [{ orderId: id }])
          .neq("workspace->>status", "draft")
          .order("created_at", { ascending: false })
          .order("id")
          .range(offset, offset + 25)
          .then(({ data, error }) => {
            if (error) throw new AuthError("Linked work unavailable.", 503);
            return data || [];
          });
    return NextResponse.json(
      {
        next: rows.length > 25 ? offset + 25 : null,
        jobs: rows.slice(0, 25).map((row) => ({
          id: row.id,
          reference: row.workspace.reference,
          status: row.workspace.status,
        })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
