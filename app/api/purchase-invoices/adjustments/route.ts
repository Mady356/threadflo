import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  requireOperationalActor,
  assertOperationRole,
} from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
import {
  purchaseAdjustment,
  type AmountAdjustment,
} from "@/lib/threadflo/purchase-adjustment";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import type { PurchaseFinancialState } from "@/lib/threadflo/purchase-financial-basis";
async function context(id: string, write = false) {
  const actor = await requireOperationalActor({ write });
  assertOperationRole(actor.role, "purchase_return");
  if (!UUID.test(id)) throw new AuthError("Choose an original purchase.", 400);
  const db = createSupabaseAdminClient(),
    purchase = await db
      .from("purchase_entries")
      .select(
        "id,company_entity_id,total,invoice_number,invoice_date,supplier_id",
      )
      .eq("id", id)
      .eq("business_group_id", actor.businessGroupId)
      .eq("status", "confirmed")
      .maybeSingle();
  if (purchase.error)
    throw new AuthError("Original purchase unavailable.", 503);
  if (!purchase.data) throw new AuthError("Original purchase not found.", 404);
  await assertCaptureAccess(
    db,
    actor,
    purchase.data.company_entity_id,
    "invoice",
  );
  const [receipt, state] = await Promise.all([
    db
      .from("purchase_invoice_receipts")
      .select("document")
      .eq("business_id", actor.businessId)
      .eq("purchase_id", id)
      .maybeSingle(),
    db.rpc("purchase_financial_state", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_actor: actor.userId,
      p_purchase: id,
    }),
  ]);
  if (receipt.error || state.error || !receipt.data)
    throw new AuthError(
      "Install the reviewed Purchase adjustment migration before recording a correction.",
      503,
    );
  return {
    actor,
    db,
    purchase: purchase.data,
    document: receipt.data.document as VoucherDocument,
    adjustments: (state.data?.adjustments || []) as Record<string, any>[],
    hasReturns: Boolean(state.data?.returns?.length),
    financialState: state.data as PurchaseFinancialState,
  };
}
export async function GET(request: Request) {
  try {
    const c = await context(
      new URL(request.url).searchParams.get("purchase") || "",
    );
    const states = await c.db.rpc("purchase_amount_accounting_states", {
      p_business: c.actor.businessId,
      p_group: c.actor.businessGroupId,
      p_actor: c.actor.userId,
      p_purchase: c.purchase.id,
    });
    return NextResponse.json(
      {
        document: c.document,
        total: Number(c.purchase.total),
        adjustments: c.adjustments.map((row) => ({
          ...row,
          accounting_status: states.error
            ? "status_unavailable"
            : states.data?.[row.id] || "needs_attention",
        })),
        hasReturns: c.hasReturns,
        financialState: c.financialState,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const body = await (await boundedBody(request, 32 * 1024)).json(),
      resolving = body.action === "resolve";
    if (
      !UUID.test(body.id || "") ||
      !UUID.test(body.purchaseId || "") ||
      (!resolving &&
        (!Number.isInteger(body.revision) ||
          body.revision < 0 ||
          typeof body.target !== "string" ||
          typeof body.value !== "number" ||
          typeof body.reason !== "string" ||
          !body.reason.trim() ||
          body.reason.length > 1000 ||
          typeof body.date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(body.date)))
    )
      throw new AuthError("Review the amount correction.", 400);
    const c = await context(body.purchaseId, true);
    if (!["owner", "admin", "manager"].includes(c.actor.role))
      throw new AuthError(
        "A manager must approve a financial correction.",
        403,
      );
    if (resolving) {
      const { data, error } = await c.db.rpc("purchase_financial_resolve", {
        p_business: c.actor.businessId,
        p_group: c.actor.businessGroupId,
        p_actor: c.actor.userId,
        p_purchase: body.purchaseId,
        p_event: body.id,
        p_kind: "amount",
        p_batch: null,
      });
      if (error)
        throw new AuthError(
          "Could not resolve and fence this correction. Keep the saved request.",
          503,
        );
      if (data?.status === "committed" && data.record)
        data.record = await withAccounting(c, data.record);
      return NextResponse.json(data, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const prior = c.adjustments.find((row) => row.id === body.id);
    if (prior) {
      if (JSON.stringify(prior.request) !== JSON.stringify(body)) {
        // JSONB key order is not request identity. Compare the actual canonical fields.
        if (
          [
            "id",
            "purchaseId",
            "revision",
            "target",
            "value",
            "reason",
            "date",
            "reviewedTotal",
            "basisVersion",
          ].some((key) => prior.request[key] !== body[key])
        )
          throw new AuthError(
            "This correction belongs to a different retained request.",
            409,
          );
      }
      return NextResponse.json(await withAccounting(c, prior), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (body.basisVersion !== c.financialState.version)
      throw new AuthError(
        "Returns or corrections changed since review. Check the saved request state, then review the units kept again.",
        409,
      );
    if (body.revision !== c.adjustments.length)
      throw new AuthError(
        "Another correction was recorded. Reload and review the current amount.",
        409,
      );
    const value = purchaseAdjustment(
      c.document,
      Number(c.purchase.total),
      c.adjustments as AmountAdjustment[],
      body.target,
      body.value,
      c.financialState,
    );
    if (body.reviewedTotal !== value.total)
      throw new AuthError(
        "The correction amount changed. Review it again.",
        409,
      );
    const { data, error } = await c.db.rpc("purchase_amount_correct", {
      p_business: c.actor.businessId,
      p_group: c.actor.businessGroupId,
      p_actor: c.actor.userId,
      p_purchase: body.purchaseId,
      p_event: body.id,
      p_revision: body.revision,
      p_source: c.document,
      p_request: body,
      p_value: value,
    });
    if (error)
      throw new AuthError(
        /permission|not_authorised/.test(error.message)
          ? "Your role cannot correct this purchase."
          : "The original purchase changed or this correction needs review. No stock was changed.",
        409,
      );
    return NextResponse.json(await withAccounting(c, data), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : authErrorResponse(
          new AuthError(
            error instanceof Error ? error.message : "Correction unavailable.",
            409,
          ),
        );
  }
}
async function withAccounting(
  c: Awaited<ReturnType<typeof context>>,
  record: Record<string, any>,
) {
  const states = await c.db.rpc("purchase_amount_accounting_states", {
    p_business: c.actor.businessId,
    p_group: c.actor.businessGroupId,
    p_actor: c.actor.userId,
    p_purchase: c.purchase.id,
  });
  return {
    ...record,
    accounting_status: states.error
      ? "status_unavailable"
      : states.data?.[record.id] || "needs_attention",
  };
}
