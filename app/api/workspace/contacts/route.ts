import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { masterAccess } from "@/lib/server/master-access";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
import { gstinState } from "@/lib/tax/gst";
import { gstStates } from "@/lib/tax/states";
import { getSupplierMasterCode } from "@/lib/business-product-codes";
const fields =
  "id,name,party_type,phone,gstin,location,notes,metadata,supplier_code,updated_at";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      { actor, db } = await masterAccess(request, params.get("entity") || ""),
      id = params.get("id") || "";
    if (!UUID.test(id)) throw new AuthError("Invalid contact.", 400);
    const result = await db
      .from("external_parties")
      .select(fields)
      .eq("id", id)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle();
    if (result.error) throw new AuthError("Contact unavailable.", 503);
    if (!result.data) throw new AuthError("Contact not found.", 404);
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const body = await (await boundedBody(request, 8192)).json(),
      { actor, db } = await masterAccess(request, body.entity, true),
      name = typeof body.name === "string" ? body.name.trim() : "",
      phone = typeof body.phone === "string" ? body.phone.trim() : "",
      gstin =
        typeof body.gstin === "string" ? body.gstin.trim().toUpperCase() : "",
      state = typeof body.state === "string" ? body.state : "",
      note = typeof body.note === "string" ? body.note.trim() : "",
      location = typeof body.location === "string" ? body.location.trim() : "";
    if (
      !UUID.test(body.id || "") ||
      !name ||
      name.length > 150 ||
      phone.length > 40 ||
      (phone && !/^[+\d ()-]{7,40}$/.test(phone)) ||
      note.length > 2000 ||
      location.length > 500 ||
      ![
        "supplier",
        "manufacturer",
        "karigar",
        "jobber",
        "tailor",
        "dyer",
        "finisher",
        "embroiderer",
        "external_workshop",
        "customer",
      ].includes(body.type) ||
      !["Retail", "Wholesale"].includes(body.customerType) ||
      !["Individual", "Workshop"].includes(body.workerType) ||
      !Array.isArray(body.workTypes) ||
      body.workTypes.length > 12 ||
      body.workTypes.some(
        (type: unknown) => typeof type !== "string" || type.length > 120,
      )
    )
      throw new AuthError("Check contact details. Phone is optional.", 400);
    if (
      (state && !gstStates[state]) ||
      (gstin && (!gstinState(gstin) || (state && gstinState(gstin) !== state)))
    )
      throw new AuthError("Check the GSTIN and supplier state.", 400);
    const before = await db
      .from("external_parties")
      .select(fields)
      .eq("id", body.id)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle();
    if (before.error)
      throw new AuthError("Contact save status unavailable.", 503);
    const metadata = {
      customerType: body.customerType,
      contactNote: note,
      stateCode: state,
      gstRegistration: gstin ? "Registered" : "Unregistered",
      workerType: body.workerType,
      workTypes: body.workTypes,
    };
    const patch = {
      name,
      phone: phone || null,
      gstin: gstin || null,
      location: location || null,
      notes: note,
      metadata: { ...(before.data?.metadata || {}), ...metadata },
    };
    if (body.expected) {
      if (!before.data) throw new AuthError("Contact unavailable.", 404);
      if (before.data.party_type !== body.type)
        throw new AuthError(
          "Contact type cannot be changed by editing its details.",
          409,
        );
      const same =
        before.data.name === name &&
        (before.data.phone || "") === phone &&
        (before.data.gstin || "") === gstin &&
        (before.data.location || "") === location &&
        before.data.notes === note &&
        Object.entries(metadata).every(
          ([key, value]) =>
            JSON.stringify(before.data?.metadata?.[key]) ===
            JSON.stringify(value),
        );
      if (before.data.updated_at !== body.expected && !same)
        throw new AuthError(
          "Contact changed elsewhere. Reload before editing.",
          409,
        );
      if (!same) {
        const result = await db
          .from("external_parties")
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq("id", body.id)
          .eq("business_group_id", actor.businessGroupId)
          .eq("updated_at", body.expected)
          .select(fields)
          .maybeSingle();
        if (result.error)
          throw new AuthError(
            "Contact save not confirmed. Retry original request.",
            503,
          );
        if (!result.data)
          throw new AuthError(
            "Contact changed elsewhere. Reload before editing.",
            409,
          );
        return NextResponse.json(result.data);
      }
    } else if (!before.data) {
      const result = await db
        .from("external_parties")
        .upsert(
          {
            id: body.id,
            business_group_id: actor.businessGroupId,
            party_type: body.type,
            ...patch,
            supplier_code: ["supplier", "manufacturer"].includes(body.type)
              ? getSupplierMasterCode({ name, party_type: body.type })
              : null,
          },
          { onConflict: "id", ignoreDuplicates: true },
        );
      if (result.error)
        throw new AuthError(
          "Contact save not confirmed. Retry original request.",
          503,
        );
    }
    const saved = await db
      .from("external_parties")
      .select(fields)
      .eq("id", body.id)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle();
    if (saved.error || !saved.data)
      throw new AuthError(
        "Contact save status unavailable. Retry original request.",
        503,
      );
    const actual = saved.data;
    if (
      actual.name !== name ||
      (actual.phone || "") !== phone ||
      actual.party_type !== body.type ||
      (actual.gstin || "") !== gstin ||
      (actual.location || "") !== location ||
      (actual.notes || "") !== note ||
      Object.entries(metadata).some(
        ([key, value]) =>
          JSON.stringify(actual.metadata?.[key]) !== JSON.stringify(value),
      )
    )
      throw new AuthError(
        "Contact identity was used with different details.",
        409,
      );
    return NextResponse.json(actual, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
