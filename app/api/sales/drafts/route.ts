import { isConflictCode } from "@/lib/server/conflict-code";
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
    const params=new URL(request.url).searchParams,entity=params.get("entity")||"",actor=await access(entity),
      offset=Number(params.get("offset")||0),exclude=params.get("exclude")||"",q=(params.get("q")||"").trim(),
      retained=(params.get("retained")||"").split(",").filter(Boolean);
    if(!Number.isSafeInteger(offset)||offset<0||offset>100000||q.length>100||(exclude&&!UUID.test(exclude))||retained.length>50||retained.some(id=>!UUID.test(id)))
      throw new AuthError("Invalid draft worklist.",400);
    const result=await salesDatabase().rpc("sales_v2_draft_worklist",{
      p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_actor:actor.userId,p_query:q,p_offset:offset,
      p_discarded:params.get("discarded")==="1",p_exclude:exclude||null,p_counts_only:params.get("exists")==="1",p_retained:retained,
    });
    if(result.error)throw new AuthError("Draft sales unavailable. Install the reviewed Sales worklist update; retained drafts are unchanged.",503);
    return NextResponse.json(result.data,{headers:{"Cache-Control":"private, no-store"}});
  }catch(error){return authErrorResponse(error);}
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
        isConflictCode(result.error.code)
          ? "Draft changed. Reload before editing."
          : "Draft action not confirmed. Retry the original request; migration 095 is required.",
        isConflictCode(result.error.code) ? 409 : 503,
      );
    return NextResponse.json(
      { draft: result.data },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
