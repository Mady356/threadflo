import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  assertOperationRole,
  requireOperationalActor,
} from "@/lib/server/operational/authz";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { boundedBody } from "@/lib/server/vision-storage";
import { supplierItemKey } from "@/lib/threadflo/purchase-entry";
const uuid = /^[0-9a-f-]{36}$/i;
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed", 403);
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, "purchase_inward");
    const body = await (await boundedBody(request, 64000)).json();
    if (
      !uuid.test(String(body.entity)) ||
      !Array.isArray(body.codes) ||
      body.codes.length > 150
    )
      throw new AuthError("Invalid matching request", 400);
    const db = createSupabaseAdminClient();
    const [
      { data: entity, error: entityError },
      { data: grants, error: grantError },
    ] = await Promise.all([
      db
        .from("company_entities")
        .select("id")
        .eq("business_group_id", actor.businessGroupId)
        .eq("id", body.entity)
        .maybeSingle(),
      db
        .from("entity_access")
        .select("permissions")
        .eq("user_id", actor.userId)
        .eq("company_entity_id", body.entity),
    ]);
    if (entityError || grantError)
      throw new AuthError("Could not verify branch permissions", 503);
    if (
      !entity ||
      grants?.some(
        (g) =>
          g.permissions?.view === false ||
          g.permissions?.purchase_entry === false,
      ) ||
      (!["owner", "admin", "manager"].includes(actor.role) &&
        !grants?.some((g) => g.permissions?.view === true))
    )
      throw new AuthError(
        "Purchase matching is unavailable in this branch",
        403,
      );
    let resolvedSupplier: {
      id: string;
      name: string;
      gstin: string | null;
      location: string | null;
    } | null = null;
    if (
      !body.supplier &&
      /^[0-9A-Z]{15}$/.test(
        String(body.gstin || "")
          .trim()
          .toUpperCase(),
      )
    ) {
      const { data: exact, error: exactError } = await db
        .from("external_parties")
        .select("id,name,gstin,location")
        .eq("business_group_id", actor.businessGroupId)
        .ilike("gstin", String(body.gstin).trim())
        .in("party_type", ["supplier", "manufacturer"])
        .limit(2);
      if (exactError) throw new AuthError("Supplier lookup unavailable", 503);
      if (exact && exact.length > 1)
        throw new AuthError(
          "More than one supplier has this GSTIN. Resolve the duplicate supplier before posting.",
          409,
        );
      resolvedSupplier = exact?.[0] || null;
      if (resolvedSupplier) body.supplier = resolvedSupplier.id;
    }
    if (!body.supplier)
      return NextResponse.json(
        { matches: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (!uuid.test(String(body.supplier)))
      throw new AuthError("Invalid supplier", 400);
    const { data: supplier, error: supplierError } = await db
      .from("external_parties")
      .select("id")
      .eq("business_group_id", actor.businessGroupId)
      .eq("id", body.supplier)
      .maybeSingle();
    if (supplierError || !supplier)
      throw new AuthError("Supplier unavailable", 403);
    const codes = Array.from(
      new Set(body.codes.map(supplierItemKey).filter(Boolean)),
    ) as string[];
    if (codes.some((c) => c.length > 160))
      throw new AuthError("Supplier code is too long", 400);
    if (!codes.length) return NextResponse.json({ matches: [] });
    const { data: mappings, error } = await db.rpc("purchase_code_matches", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_supplier: body.supplier,
      p_codes: codes,
    });
    if (error)
      throw new AuthError(
        "Item-code lookup unavailable. Apply migration 037 and retry; nothing has been posted.",
        503,
      );
    const seen = new Set<string>();
    if(mappings?.length){const archived=await db.from('products').select('id').in('id',mappings.map((m:{product_id:string})=>m.product_id)).eq('status','archived');if(archived.error)throw new AuthError('Catalogue state unavailable.',503);if(archived.data?.length)throw new AuthError('A supplier code belongs to an archived product. Ask a manager to review that catalogue entry before making a new purchase.',409);}
    for (const m of mappings || []) {
      if (seen.has(m.supplier_item_code))
        throw new AuthError(
          "Multiple saved items use this supplier code. Resolve the duplicate before posting.",
          409,
        );
      seen.add(m.supplier_item_code);
    }
    return NextResponse.json(
      { matches: mappings || [], supplier: resolvedSupplier },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          { error: "Matching unavailable. Retry before posting." },
          { status: 503 },
        );
  }
}
