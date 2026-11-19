import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { salesActor, UUID } from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { captureBody } from "@/lib/server/capture-http";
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
      offset = Number(body.offset || 0);
    if (
      !UUID.test(body.entity || "") ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      String(body.q || "").length > 150
    )
      throw new AuthError("Choose a branch and check the search.", 400);
    let doc;
    if (writing) {
      if (!UUID.test(body.id || ""))
        throw new AuthError("Invalid customer identity.", 400);
      try {
        doc = customerFields(body.doc || {});
      } catch (error) {
        throw new AuthError((error as Error).message, 400);
      }
    }
    const args = {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: body.entity,
        p_actor: actor.userId,
      },
      result = writing
        ? await salesDatabase().rpc("customer_master_create", {
            ...args,
            p_customer: body.id,
            p_doc: doc,
          })
        : await salesDatabase().rpc("customer_master_directory", {
            ...args,
            p_search: body.q || "",
            p_offset: offset,
          });
    if (result.error) {
      const message = result.error.message;
      throw new AuthError(
        /scope_denied/.test(message)
          ? "Customer records are not permitted in this branch."
          : /phone_in_use/.test(message)
            ? "That phone belongs to an existing customer. Search for that customer instead."
            : /payload_changed|identity_in_use/.test(message)
              ? "This save identity already belongs to another request. Reload customers before continuing."
              : "Customer request not confirmed. Retry the original save; migration 101 is required.",
        /scope_denied/.test(message)
          ? 403
          : /phone_in_use|payload_changed|identity_in_use/.test(message)
            ? 409
            : 503,
      );
    }
    return NextResponse.json(
      writing
        ? result.data
        : {
            customers: result.data.customers.slice(0, 30),
            next: result.data.customers.length > 30 ? offset + 30 : null,
          },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export const GET = handle;
export const POST = handle;
