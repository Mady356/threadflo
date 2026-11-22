import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { salesActor, UUID } from "@/lib/server/sales-workspace";
import { salesDatabase, salesLocalDB } from "@/lib/server/sales-database";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      kind = params.get("kind"),
      entity = params.get("entity") || "",
      party = params.get("party") || "",
      offset = Number(params.get("offset") || 0),
      actor = salesLocalDB()
        ? await salesActor()
        : await requireOperationalActor();
    if (
      !["customer", "supplier"].includes(kind || "") ||
      !UUID.test(entity) ||
      !UUID.test(party) ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new AuthError("Check the account request.", 400);
    const result = await salesDatabase().rpc("party_account_read", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_actor: actor.userId,
      p_party: party,
      p_kind: kind,
      p_offset: offset,
    });
    if (result.error)
      throw new AuthError(
        /scope_denied/.test(result.error.message)
          ? "Account not permitted in this branch."
          : /not_found/.test(result.error.message)
            ? "Account not found."
            : "Account unavailable. No balance can be confirmed; migration 102 is required.",
        /scope_denied/.test(result.error.message)
          ? 403
          : /not_found/.test(result.error.message)
            ? 404
            : 503,
      );
    return NextResponse.json(
      {
        ...result.data,
        originalBills:result.data.originalBills?.slice(0,30),originalBillsNext:result.data.originalBills?.length>30?offset+30:null,
        refundPayables: result.data.refundPayables?.slice(0, 30),
        refundNext: result.data.refundPayables?.length > 30 ? offset + 30 : null,
        entries: result.data.entries.slice(0, 30),
        next: result.data.entries.length > 30 ? offset + 30 : null,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
