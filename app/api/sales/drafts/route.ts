import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { captureBody } from "@/lib/server/capture-http";
async function access(entity: string) {
  const actor = await salesActor();
  if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity))
    throw new AuthError("Branch not authorised.", 403);
  return actor;
}
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      actor = await access(entity),
      offset = Number(params.get("offset") || 0),
      status = params.get("discarded") === "1" ? "discarded" : "active";
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new AuthError("Invalid page.", 400);
    if (params.get("exists") === "1") {
      const exclude = params.get("exclude") || "";
      if (!UUID.test(exclude))
        throw new AuthError("Invalid current draft.", 400);
      const result = await salesDatabase()
        .from("sales_visits")
        .select("id")
        .eq("business_id", actor.businessId)
        .eq("business_group_id", actor.businessGroupId)
        .eq("company_entity_id", entity)
        .eq("created_by", actor.userId)
        .eq("status", "active")
        .neq("id", exclude)
        .limit(1);
      if (result.error) throw new AuthError("Draft sales unavailable.", 503);
      return NextResponse.json(
        { hasDrafts: Boolean(result.data?.length) },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const result = await salesDatabase()
      .from("sales_visits")
      .select("id,revision,status,document,updated_at,created_at")
      .eq("business_id", actor.businessId)
      .eq("business_group_id", actor.businessGroupId)
      .eq("company_entity_id", entity)
      .eq("created_by", actor.userId)
      .eq("status", status)
      .order("updated_at", { ascending: false })
      .order("id")
      .range(offset, offset + 25);
    if (result.error) throw new AuthError("Draft sales unavailable.", 503);
    return NextResponse.json(
      {
        drafts: result.data?.slice(0, 25) || [],
        next: (result.data?.length || 0) > 25 ? offset + 25 : null,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const body = await captureBody(request),
      actor = await access(body.entity);
    if (
      !UUID.test(body.id || "") ||
      !UUID.test(body.operation || "") ||
      !Number.isSafeInteger(body.revision) ||
      body.revision < 0 ||
      !["rename", "discard", "restore"].includes(body.action) ||
      typeof body.name !== "string" ||
      body.name.length > 120
    )
      throw new AuthError("Invalid draft action.", 400);
    const result = await salesDatabase().rpc("manage_sales_draft", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: body.entity,
      p_actor: actor.userId,
      p_id: body.id,
      p_revision: body.revision,
      p_operation: body.operation,
      p_action: body.action,
      p_name: body.name,
    });
    if (result.error)
      throw new AuthError(
        result.error.code === "40001"
          ? "Draft changed. Reload before editing."
          : "Draft action not confirmed. Retry the original request; migration 095 is required.",
        result.error.code === "40001" ? 409 : 503,
      );
    return NextResponse.json(
      { draft: result.data },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
