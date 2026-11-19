import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { captureBody } from "@/lib/server/capture-http";
import { optionalCustomerPhone } from "@/lib/threadflo/customer-details";
import { customerFields } from "@/lib/threadflo/customer-master";
async function handle(request: Request) {
  try {
    const writing = request.method === "POST";
    if (
      writing &&
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const body = writing
        ? await captureBody(request)
        : Object.fromEntries(new URL(request.url).searchParams),
      actor = await salesActor(writing),
      offset = Number(body.offset || 0),
      action = writing ? body.action : "read";
    if (
      !UUID.test(body.entity || "") ||
      !UUID.test(body.customer || "") ||
      !(await allowedEntities(actor)).includes(body.entity)
    )
      throw new AuthError("Customer branch not authorised.", 403);
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !["read", "edit", "note"].includes(action) ||
      (writing &&
        (!UUID.test(body.operation || "") ||
          !Number.isSafeInteger(body.revision)))
    )
      throw new AuthError("Invalid customer request.", 400);
    const doc = writing ? body.doc || {} : {};
    if (action === "edit") {
      if (
        typeof doc.name !== "string" ||
        typeof doc.contactNote !== "string" ||
        !["Retail", "Wholesale"].includes(doc.type)
      )
        throw new AuthError("Check customer details.", 400);
      try {
        doc.phone = optionalCustomerPhone(doc.phone);
        const validated = customerFields(doc);
        Object.assign(doc, {
          ...validated,
          // Preserve migration-096 operation hashes for retained old requests.
          name: doc.name,
          contactNote: doc.contactNote,
          // Older clients omit these fields. Do not erase saved master data.
          ...(!Object.hasOwn(doc, "address") ? { address: undefined } : {}),
          ...(!Object.hasOwn(doc, "gstin") ? { gstin: undefined } : {}),
          ...(!Object.hasOwn(doc, "state") ? { state: undefined } : {}),
        });
        for (const key of ["address", "gstin", "state"])
          if (doc[key] === undefined) delete doc[key];
      } catch (error) {
        throw new AuthError((error as Error).message, 400);
      }
    }
    if (
      action === "note" &&
      (typeof doc.note !== "string" ||
        !doc.note.trim() ||
        doc.note.length > 2000)
    )
      throw new AuthError(
        "Enter what the customer shared, up to 2,000 characters.",
        400,
      );
    const result = await salesDatabase().rpc("customer_profile_command", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: body.entity,
      p_actor: actor.userId,
      p_customer: body.customer,
      p_action: action,
      p_operation: writing ? body.operation : null,
      p_revision: writing ? body.revision : null,
      p_doc: doc,
      p_offset: offset,
    });
    if (result.error)
      throw new AuthError(
        result.error.message.includes("customer_changed")
          ? "Customer details changed. Reload before editing."
          : result.error.message.includes("phone_in_use")
            ? "That phone belongs to another customer."
            : result.error.message.includes("scope_denied")
              ? "Customer profile not permitted."
              : "Customer profile unavailable. Retry the original request; migration 096 is required.",
        /changed|phone_in_use/.test(result.error.message)
          ? 409
          : result.error.message.includes("unavailable")
            ? 404
            : result.error.message.includes("scope_denied")
              ? 403
              : 503,
      );
    return NextResponse.json(result.data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
export const GET = handle;
export const POST = handle;
