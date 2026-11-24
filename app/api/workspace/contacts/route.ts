import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { masterAccess } from "@/lib/server/master-access";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
import {
  contactGstStatus,
  validateContactGst,
} from "@/lib/threadflo/contact-gst";
import { getSupplierMasterCode } from "@/lib/business-product-codes";
import { canAccessFunction } from "@/lib/function-access";
import type { AppRole } from "@/lib/auth-types";
const fields =
  "id,name,party_type,phone,gstin,location,notes,metadata,supplier_code,updated_at";
type ContactDB = Awaited<ReturnType<typeof masterAccess>>["db"];
function canReadContact(role: AppRole, type: string) {
  if (["owner", "admin", "manager"].includes(role)) return true;
  return ["supplier", "manufacturer"].includes(type)
    ? canAccessFunction(role, "purchase_entry") ||
        canAccessFunction(role, "view_analytics")
    : type === "customer"
      ? canAccessFunction(role, "sales_entry") ||
        canAccessFunction(role, "view_analytics")
      : canAccessFunction(role, "job_issue") ||
        canAccessFunction(role, "job_receive") ||
        canAccessFunction(role, "view_analytics");
}
async function duplicateContacts(
  db: ContactDB,
  group: string,
  name: string,
  phone: string,
  gstin: string,
) {
  const result = await db.rpc("more_contact_candidates", {
    p_group: group,
    p_name: name,
    p_phone: phone,
    p_gstin: gstin,
  });
  if (result.error)
    throw new AuthError(
      "Duplicate check unavailable. Apply the More contact audit migration before creating a contact.",
      503,
    );
  return result.data as {
    id: string;
    name: string;
    phone: string | null;
    supplier_code: string | null;
  }[];
}
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      { actor, db } = await masterAccess(
        request,
        params.get("entity") || "",
        false,
        true,
      ),
      id = params.get("id") || "";
    if (params.get("duplicates") === "1") {
      if (!["owner", "admin", "manager"].includes(actor.role))
        throw new AuthError("Contact maintenance is not permitted.", 403);
      const name = (params.get("name") || "").trim(),
        phone = (params.get("phone") || "").trim(),
        gstin = (params.get("gstin") || "").trim().toUpperCase();
      if (!name || name.length > 150 || phone.length > 40 || gstin.length > 15)
        throw new AuthError("Check contact details.", 400);
      const candidates = await duplicateContacts(
        db,
        actor.businessGroupId,
        name,
        phone,
        gstin,
      );
      // Presentation details come from the same authorized contacts. The
      // original candidate identities and the atomic save guard stay intact.
      const detailIds = candidates.slice(0, 20).map((row) => row.id);
      const details = detailIds.length
        ? await db
            .from("external_parties")
            .select("id,metadata")
            .eq("business_group_id", actor.businessGroupId)
            .in("id", detailIds)
        : { data: [], error: null };
      if (details.error)
        throw new AuthError("Duplicate contact details unavailable.", 503);
      const metadata = new Map(
        (details.data || []).map((row) => [row.id, row.metadata]),
      );
      return NextResponse.json(
        {
          candidates: candidates.map((row) => ({
            ...row,
            ...(metadata.has(row.id) ? { metadata: metadata.get(row.id) } : {}),
          })),
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const kind = params.get("kind");
    if (kind) {
      if (
        !["suppliers", "karigars"].includes(kind) ||
        !canReadContact(
          actor.role,
          kind === "suppliers" ? "supplier" : "karigar",
        )
      )
        throw new AuthError("Contact directory is not permitted.", 403);
      const q = (params.get("q") || "").trim(),
        offset = Number(params.get("offset") || 0);
      if (
        q.length > 160 ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > 100000
      )
        throw new AuthError("Check directory filters.", 400);
      let query = db
        .from("external_parties")
        .select(fields)
        .eq("business_group_id", actor.businessGroupId)
        .in(
          "party_type",
          kind === "suppliers"
            ? ["supplier", "manufacturer"]
            : [
                "karigar",
                "jobber",
                "tailor",
                "dyer",
                "finisher",
                "embroiderer",
                "external_workshop",
              ],
        );
      if (q)
        query = query.or(
          ["name", "phone", "supplier_code", "metadata->>supplier_code"]
            .map((field) => `${field}.ilike.%${q.replace(/[%,_().\\]/g, "")}%`)
            .join(","),
        );
      const result = await query
        .order("name")
        .order("id")
        .range(offset, offset + 30);
      if (result.error)
        throw new AuthError("Contact directory unavailable.", 503);
      return NextResponse.json(
        {
          rows: result.data.slice(0, 30),
          next: result.data.length > 30 ? offset + 30 : null,
          canWrite: ["owner", "admin", "manager"].includes(actor.role),
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (!UUID.test(id)) throw new AuthError("Invalid contact.", 400);
    const result = await db
      .from("external_parties")
      .select(fields)
      .eq("id", id)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle();
    if (result.error) throw new AuthError("Contact unavailable.", 503);
    if (!result.data) throw new AuthError("Contact not found.", 404);
    if (!canReadContact(actor.role, result.data.party_type))
      throw new AuthError("Contact is not permitted.", 403);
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
      submittedGstin = typeof body.gstin === "string" ? body.gstin : "",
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
    const before = await db
      .from("external_parties")
      .select(fields)
      .eq("id", body.id)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle();
    if (before.error)
      throw new AuthError("Contact save status unavailable.", 503);
    const gstStatus = body.gstStatus ?? contactGstStatus(before.data?.metadata);
    // Unknown historical text stays byte-for-byte unchanged. The atomic RPC
    // checks it against the original row after replay/CAS, so an old retained
    // request can still recover after a later writer changes GST details.
    const gstin =
      gstStatus === "Not set"
        ? submittedGstin
        : submittedGstin.trim().toUpperCase();
    const gstIssue = validateContactGst(
      gstStatus,
      gstin,
      state,
      gstStatus === "Not set" && body.expected
        ? gstin
        : before.data?.gstin || "",
    );
    if (gstIssue) throw new AuthError(gstIssue, 400);
    if (!body.expected && !before.data) {
      const candidates = await duplicateContacts(
        db,
        actor.businessGroupId,
        name,
        phone,
        gstin,
      );
      const reviewed = Array.isArray(body.duplicateIds)
        ? body.duplicateIds
        : [];
      if (candidates.some((candidate) => !reviewed.includes(candidate.id)))
        return NextResponse.json(
          {
            error:
              "Review similar contacts before creating a different contact.",
            candidates,
          },
          { status: 409, headers: { "Cache-Control": "private, no-store" } },
        );
    }
    const metadata = {
      customerType: body.customerType,
      contactNote: note,
      stateCode: state,
      gstRegistration: gstStatus,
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
    // The durable operation receipt makes a lost response distinguishable from
    // a new edit, even when another writer has subsequently updated the party.
    const payload = { ...patch, metadata };
    const digest = createHash("sha256")
      .update(
        JSON.stringify({
          id: body.id,
          expected: body.expected || "",
          type: body.type,
          patch: payload,
        }),
      )
      .digest("hex")
      .slice(0, 32);
    const operationId =
      body.operationId ||
      `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20)}`;
    if (
      !UUID.test(operationId) ||
      !Array.isArray(body.duplicateIds || []) ||
      (body.duplicateIds || []).some(
        (id: unknown) => typeof id !== "string" || !UUID.test(id),
      )
    )
      throw new AuthError("Invalid save identity.", 400);
    const result = await db.rpc("save_more_contact", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: body.entity,
      p_actor: actor.userId,
      p_operation: operationId,
      p_id: body.id,
      p_expected: body.expected || "",
      p_type: body.type,
      p_patch: payload,
      p_supplier_code: ["supplier", "manufacturer"].includes(body.type)
        ? getSupplierMasterCode({ name, party_type: body.type })
        : null,
      p_reviewed: body.duplicateIds || [],
    });
    if (result.error) {
      if (/contact_invalid_gst/.test(result.error.message))
        throw new AuthError(
          "Unreviewed GST text cannot be changed. Choose an explicit GST status to update it.",
          400,
        );
      if (/contact_duplicates/.test(result.error.message))
        return NextResponse.json(
          {
            error:
              "Review similar contacts before creating a different contact.",
            candidates: await duplicateContacts(
              db,
              actor.businessGroupId,
              name,
              phone,
              gstin,
            ),
          },
          { status: 409, headers: { "Cache-Control": "private, no-store" } },
        );
      if (/contact_(revision|operation)_changed/.test(result.error.message))
        throw new AuthError(
          "Contact changed elsewhere or the original request differs. Reload before editing.",
          409,
        );
      if (/contact_scope_denied/.test(result.error.message))
        throw new AuthError("Contact maintenance is not permitted.", 403);
      if (/contact_not_found/.test(result.error.message))
        throw new AuthError("Contact unavailable.", 404);
      throw new AuthError(
        "Contact save not confirmed. Retry the original request; the More contact audit migration is required.",
        503,
      );
    }
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
