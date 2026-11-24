import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { salesActor, UUID } from "@/lib/server/sales-workspace";
import { salesDatabase, salesLocalDB } from "@/lib/server/sales-database";
import { linkedCustomerAccountEntries } from "@/lib/server/sales-customer-account";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams,
      kind = params.get("kind"),
      entity = params.get("entity") || "",
      party = params.get("party") || "",
      focusInvoice = params.get("source") || "",
      summaryOnly = params.get("summary") === "1",
      offset = Number(params.get("offset") || 0),
      actor = salesLocalDB()
        ? await salesActor()
        : await requireOperationalActor();
    if (
      !["customer", "supplier"].includes(kind || "") ||
      !UUID.test(entity) ||
      !UUID.test(party) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 100000 ||
      (focusInvoice !== "" && !UUID.test(focusInvoice))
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
    const entries = result.data.entries.slice(0, 30),
      linked =
        kind === "customer" && !summaryOnly
          ? await linkedCustomerAccountEntries(
              actor,
              entity,
              party,
              entries,
              focusInvoice,
              result.data.amountCorrections?.slice(0, 30) || [],
            )
          : {};
    return NextResponse.json(
      {
        ...result.data,
        refundPayables: result.data.refundPayables?.slice(0, 30),
        refundNext:
          result.data.refundPayables?.length > 30 ? offset + 30 : null,
        amountCorrections: result.data.amountCorrections?.slice(0, 30),
        advances: result.data.advances?.slice(0, 30),
        entries,
        next: result.data.entries.length > 30 ? offset + 30 : null,
        ...linked,
        ...(kind === "customer" && summaryOnly
          ? {
              entries: [],
              next: null,
              refundPayables: [],
              refundNext: null,
              amountCorrections: [],
              adjustmentNext: null,
              advances: [],
              advanceNext: null,
            }
          : {}),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
