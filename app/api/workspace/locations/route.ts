import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { masterAccess } from "@/lib/server/master-access";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
const columns =
  "id,name,company_entity_id,location_type,location_note,detail_revision";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      entity = params.get("entity") || "",
      { db } = await masterAccess(request, entity, false, true),
      offset = Number(params.get("offset") || 0),
      id = params.get("id");
    if (!Number.isSafeInteger(offset) || offset < 0 || (id && !UUID.test(id)))
      throw new AuthError("Invalid godown request.", 400);
    let query = db
      .from("inventory_locations")
      .select(columns)
      .eq("company_entity_id", entity);
    if (id) query = query.eq("id", id);
    const result = await query
      .order("name")
      .order("id")
      .range(offset, offset + 50);
    if (result.error)
      throw new AuthError(
        "Godown details unavailable. Check migration 094.",
        503,
      );
    return NextResponse.json(
      {
        locations: result.data.slice(0, 50),
        next: result.data.length > 50 ? offset + 50 : null,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
async function write(request: Request) {
  try {
    const body = await (await boundedBody(request, 4096)).json(),
      { actor, db } = await masterAccess(request, body.entity, true),
      name = typeof body.name === "string" ? body.name.trim() : "",
      note = typeof body.note === "string" ? body.note.trim() : "";
    if (
      !UUID.test(body.id || "") ||
      !name ||
      name.length > 120 ||
      note.length > 500
    )
      throw new AuthError("Check the godown name and note.", 400);
    const editing = request.method === "PATCH",
      revision = body.revision;
    if (editing && (!Number.isSafeInteger(revision) || revision < 1))
      throw new AuthError("Reload the godown before editing.", 400);
    const result = editing
      ? await db
          .from("inventory_locations")
          .update({ name, location_note: note, detail_revision: revision + 1 })
          .eq("id", body.id)
          .eq("company_entity_id", body.entity)
          .eq("detail_revision", revision)
      : await db
          .from("inventory_locations")
          .upsert(
            {
              id: body.id,
              business_group_id: actor.businessGroupId,
              company_entity_id: body.entity,
              name,
              location_note: note,
              location_type: "godown",
            },
            { onConflict: "id", ignoreDuplicates: true },
          );
    if (result.error)
      throw new AuthError(
        "Godown save not confirmed. Retry the same request.",
        503,
      );
    const current = await db
      .from("inventory_locations")
      .select(columns)
      .eq("id", body.id)
      .eq("company_entity_id", body.entity)
      .maybeSingle();
    if (current.error)
      throw new AuthError(
        "Godown save status unavailable. Retry the same request.",
        503,
      );
    if (!current.data) throw new AuthError("Godown unavailable.", 404);
    if (current.data.name !== name || current.data.location_note !== note)
      throw new AuthError(
        "Godown details changed elsewhere. Reload before editing.",
        409,
      );
    return NextResponse.json(current.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
export const POST = write;
export const PATCH = write;
