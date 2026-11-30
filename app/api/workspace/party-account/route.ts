import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { enrichPurchaseRecords } from "@/lib/server/purchase-records-summary";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { assertOperationRole, requireOperationalActor } from "@/lib/server/operational/authz";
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
    let accountEntries = entries;
    if (kind === "supplier" && params.get("purchaseDetails") === "1" && !salesLocalDB()) {
      const purchases = entries.filter((row: {kind: string}) => row.kind === "purchase");
      if (purchases.length) {
        const db = createSupabaseAdminClient();
        try {
          assertOperationRole(actor.role, "purchase_inward");
          await assertCaptureAccess(db, actor, entity, "invoice");
          const records = await enrichPurchaseRecords(db, actor, entity,
            purchases.map((row: {invoice_id:string}) => ({purchase_id:row.invoice_id})));
          const summaries = new Map(records.map(record => [record.purchase_id,record.summary]));
          accountEntries = entries.map((row: {kind:string;invoice_id:string}) =>
            row.kind === "purchase" ? {...row,purchaseSummary:summaries.get(row.invoice_id)} : row);
        } catch (error) {
          // An account reader can still see their authorized ledger without Purchase details.
          if (!(error instanceof AuthError && error.status === 403)) throw error;
        }
      }
    }
    return NextResponse.json(
      {
        ...result.data,
        originalBills:result.data.originalBills?.slice(0,30),originalBillsNext:result.data.originalBills?.length>30?offset+30:null,
        refundPayables: result.data.refundPayables?.slice(0, 30),
        refundNext:
          result.data.refundPayables?.length > 30 ? offset + 30 : null,
        amountCorrections: result.data.amountCorrections?.slice(0, 30),
        advances: result.data.advances?.slice(0, 30),
        entries: accountEntries,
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
