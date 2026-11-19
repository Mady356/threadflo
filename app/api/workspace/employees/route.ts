import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { masterAccess } from "@/lib/server/master-access";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
const columns =
  "id,company_entity_id,code,name,role_label,phone,status,revision";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      { actor, db } = await masterAccess(request, entity),
      offset = Number(params.get("offset") || 0),
      q = (params.get("q") || "").trim();
    if (!Number.isSafeInteger(offset) || offset < 0 || q.length > 160)
      throw new AuthError("Invalid directory request.", 400);
    let query = db
      .from("employee_records")
      .select(columns)
      .eq("business_group_id", actor.businessGroupId)
      .eq("company_entity_id", entity);
    if (q)
      query = query.or(
        ["name", "role_label", "code"]
          .map((field) => `${field}.ilike.%${q.replace(/[%,_().\\]/g, "")}%`)
          .join(","),
      );
    const result = await query
      .order("name")
      .order("id")
      .range(offset, offset + 30);
    if (result.error)
      throw new AuthError(
        "Employee directory unavailable. Apply migration 094 before using this feature.",
        503,
      );
    return NextResponse.json(
      {
        employees: result.data.slice(0, 30),
        next: result.data.length > 30 ? offset + 30 : null,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const body = await (await boundedBody(request, 8192)).json(),
      { actor, db } = await masterAccess(request, body.entity, true);
    const id = body.id,
      name = typeof body.name === "string" ? body.name.trim() : "",
      role = typeof body.role === "string" ? body.role.trim() : "",
      phone = typeof body.phone === "string" ? body.phone.trim() : "",
      revision = body.revision;
    if (
      !UUID.test(id || "") ||
      !name ||
      name.length > 160 ||
      role.length > 120 ||
      phone.length > 40 ||
      !["active", "inactive"].includes(body.status) ||
      !Number.isSafeInteger(revision) ||
      revision < 0
    )
      throw new AuthError("Check the employee details.", 400);
    const changes = { name, role_label: role, phone, status: body.status },
      scope = () =>
        db
          .from("employee_records")
          .select(columns)
          .eq("id", id)
          .eq("business_group_id", actor.businessGroupId)
          .eq("company_entity_id", body.entity)
          .maybeSingle();
    const result =
      revision === 0
        ? await db
            .from("employee_records")
            .upsert(
              {
                id,
                business_group_id: actor.businessGroupId,
                company_entity_id: body.entity,
                code: "EMP-" + id.replaceAll("-", "").slice(-12).toUpperCase(),
                ...changes,
                created_by: actor.userId,
              },
              { onConflict: "id", ignoreDuplicates: true },
            )
        : await db
            .from("employee_records")
            .update({
              ...changes,
              revision: revision + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", id)
            .eq("business_group_id", actor.businessGroupId)
            .eq("company_entity_id", body.entity)
            .eq("revision", revision);
    if (result.error)
      throw new AuthError(
        "Employee save not confirmed. Retry the original request.",
        503,
      );
    const current = await scope();
    if (current.error)
      throw new AuthError(
        "Employee save status unavailable. Retry the original request.",
        503,
      );
    if (!current.data)
      throw new AuthError("Employee unavailable in this branch.", 404);
    if (
      Object.entries(changes).some(
        ([key, value]) =>
          (current.data as Record<string, unknown>)[key] !== value,
      )
    )
      throw new AuthError(
        "Employee changed elsewhere. Reload before editing.",
        409,
      );
    return NextResponse.json(
      { employee: current.data },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
