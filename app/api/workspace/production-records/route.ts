import { NextResponse } from "next/server";
import {
  productionActor,
  productionAccess,
  productionLimitedRows,
} from "@/lib/server/production-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { moreJobRecord } from "@/lib/server/more-job-record";
import { UUID } from "@/lib/server/sales-workspace";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      actor = await productionActor(request),
      entity = params.get("entity") || "";
    const access = await productionAccess(actor, entity);
    const id = params.get("id") || "",
      kind = params.get("kind") || "",
      tab = params.get("tab") || "orders",
      query = (params.get("q") || "").trim(),
      offset = Number(params.get("offset") || 0);
    if (
      !["orders", "issues", "transfers"].includes(tab) ||
      query.length > 160 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 100000
    )
      throw new AuthError("Check production filters.", 400);
    if (id) {
      if (UUID.test(id) && (kind === "issue" || kind === "receipt")) {
        const record = await moreJobRecord(
          actor,
          entity,
          kind,
          id,
          offset,
          access,
        );
        return NextResponse.json(record, {
          headers: { "Cache-Control": "private, no-store" },
        });
      }
      if (!UUID.test(id) || !["order", "transfer"].includes(kind))
        throw new AuthError("Invalid source record.", 400);
      const [record] = await productionLimitedRows(
        kind === "order" ? "production_orders" : "godown_transfers",
        {
          id,
          business_id: actor.businessId,
          business_group_id: actor.businessGroupId,
          company_entity_id: entity,
        },
        { limit: 1 },
      );
      if (!record || record.status === "draft")
        throw new AuthError("Source record unavailable.", 404);
      return NextResponse.json(
        { kind, document: record.document },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const result = await createSupabaseAdminClient().rpc(
      "more_production_register",
      {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_tab: tab,
        p_query: query,
        p_offset: offset,
      },
    );
    if (result.error)
      throw new AuthError(
        "Production records unavailable. Apply the More read models migration.",
        503,
      );
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
