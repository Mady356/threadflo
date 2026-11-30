import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { BridgeError } from "./service";
import { getBridgeStore } from "./store";
import { cloudBinding, cloudRecordStatuses } from "./zoho/status";
import { connectionScope } from "./connection-scope";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function owner(ctx: BridgeContext) {
  if (!ctx.canManage || !["owner", "admin"].includes(ctx.role || ""))
    throw new BridgeError(
      "An owner or admin must review supplier payments.",
      403,
    );
}
export async function supplierPaymentState(
  ctx: BridgeContext,
  purchaseId: unknown,
  db = createSupabaseAdminClient(),
) {
  owner(ctx);
  const id = String(purchaseId || "");
  if (!uuid.test(id)) throw new BridgeError("Choose a posted purchase.");
  const g = await db
    .from("business_groups")
    .select("id")
    .eq("auth_business_id", ctx.businessId)
    .single();
  if (g.error) throw new BridgeError("Business scope unavailable.", 503);
  const p = await db
    .from("purchase_entries")
    .select(
      "id,company_entity_id,supplier_id,invoice_number,invoice_date,total,status",
    )
    .eq("id", id)
    .eq("business_group_id", g.data.id)
    .single();
  if (p.error || p.data?.status !== "confirmed")
    throw new BridgeError("Posted purchase not found in this business.", 404);
  const [payments, returns, adjustments, advances] = await Promise.all([
    db
      .from("purchase_payments")
      .select("id,amount,mode,accounting_date")
      .eq("business_id", ctx.businessId)
      .eq("purchase_id", id)
      .order("created_at"),
    db
      .from("purchase_returns")
      .select("id,total_amount")
      .eq("purchase_entry_id", id)
      .eq("status", "posted"),
    db.from('purchase_amount_adjustments').select('id,total_delta').eq('purchase_id',id).eq('business_id',ctx.businessId),
    db.from("bridge_advance_applications").select("id,amount_minor,status,error").eq("business_id",ctx.businessId).eq("target_id",id).eq("side","supplier"),
  ]);
  if (payments.error || returns.error || adjustments.error || advances.error)
    throw new BridgeError(
      "Supplier payment history is unavailable. Check migration 074 before recording anything.",
      503,
    );
  const s = getBridgeStore(),
    connections = await s.select<ErpConnectionRow>("erp_connections", {
      business_id: ctx.businessId,
      provider: "tally",
      disconnected_at: null,
    });
  const bindings = await s.select<{
    connection_id: string;
    connection_scope: string;
    company_entity_id: string;
    enabled: boolean;
  }>("bridge_automation", {
    business_id: ctx.businessId,
    company_entity_id: p.data.company_entity_id,
  });
  const candidates = connections.filter((c) =>
    bindings.some(
      (a) =>
        a.connection_id === c.id && a.connection_scope === connectionScope(c),
    ),
  );
  const cloud =
    candidates.length === 0
      ? await cloudBinding(ctx, p.data.company_entity_id, db)
      : null;
  if (candidates.length !== 1 && !cloud)
    throw new BridgeError(
      "Review the accounting connection for this purchase’s store.",
      409,
    );
  const c = candidates[0],
    ids = [
      ...(payments.data || []).map((p) => p.id),
      ...(returns.data || []).map((r) => r.id),
    ];
  const outbox =
    ids.length && c
      ? await s.select<{
          record_id: string;
          kind: string;
          status: string;
          error: string | null;
          sync_job_id: string | null;
        }>(
          "bridge_financial_outbox",
          {
            business_id: ctx.businessId,
            connection_id: c.id,
            connection_scope: connectionScope(c),
            record_id: ids,
          },
          { limit: 200 },
        )
      : [];
  const jobIds = outbox.flatMap((o) => (o.sync_job_id ? [o.sync_job_id] : [])),
    jobs =
      jobIds.length && c
        ? await s.select<SyncJobRow>("sync_jobs", {
            business_id: ctx.businessId,
            connection_id: c.id,
            id: jobIds,
          })
        : [];
  const cloudRows = cloud ? await cloudRecordStatuses(ctx, cloud, ids, db) : [];
  const paid = (payments.data || []).reduce((n, p) => n + Number(p.amount), 0),
    credit = (returns.data || []).reduce(
      (n, p) => n + Number(p.total_amount),
      0,
    );
  const appliedAdvance=(advances.data||[]).filter(a=>a.status==="verified").reduce((n,a)=>n+Number(a.amount_minor)/100,0),reservedAdvance=(advances.data||[]).filter(a=>a.status!=="verified").reduce((n,a)=>n+Number(a.amount_minor)/100,0);
  return {
    appliedAdvance,reservedAdvance,advanceApplications:advances.data,
    provider: cloud ? "Zoho Books" : "Tally",
    purchaseId: id,
    invoice: p.data.invoice_number,
    invoiceDate: p.data.invoice_date,
    total: Number(p.data.total),
    paid,
    credit,
    balance: Math.round((Number(p.data.total) - paid - credit - appliedAdvance - reservedAdvance + (adjustments.data||[]).reduce((sum,row)=>sum+Number(row.total_delta),0)) * 100) / 100,
    payments: (payments.data || []).map((p) => {
      const o = outbox.find((o) => o.record_id === p.id),
        j = jobs.find((j) => j.id === o?.sync_job_id);
      return {
        ...p,
        status:
          cloudRows.find((x) => x.record_id === p.id)?.status ||
          j?.status ||
          o?.status ||
          "not_queued",
        error:
          cloudRows.find((x) => x.record_id === p.id)?.error ||
          j?.error_message ||
          o?.error ||
          null,
      };
    }),
    returns: (returns.data || []).map((r) => {
      const o = outbox.find((o) => o.record_id === r.id),
        j = jobs.find((j) => j.id === o?.sync_job_id);
      return {
        ...r,
        status:
          cloudRows.find((x) => x.record_id === r.id)?.status ||
          j?.status ||
          o?.status ||
          "not_queued",
        error:
          cloudRows.find((x) => x.record_id === r.id)?.error ||
          j?.error_message ||
          o?.error ||
          null,
      };
    }),
  };
}
export async function recordSupplierPayment(
  ctx: BridgeContext,
  input: Record<string, unknown>,
  db = createSupabaseAdminClient(),
) {
  owner(ctx);
  if (
    !uuid.test(String(input.eventId || "")) ||
    typeof input.amount !== "number" ||
    !Number.isFinite(input.amount) ||
    input.amount <= 0 ||
    Math.abs(Math.round(input.amount * 100) - input.amount * 100) > 0.000001 ||
    !["Cash", "UPI", "Card", "Bank transfer"].includes(String(input.mode)) ||
    typeof input.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.date)
  )
    throw new BridgeError(
      "Choose a payment date, method, positive amount and saved operation identity.",
      400,
      "payment_rejected",
    );
  await supplierPaymentState(ctx, input.purchaseId, db);
  const { data, error } = await db.rpc("bridge_record_supplier_payment", {
    p_business: ctx.businessId,
    p_actor: ctx.userId,
    p_purchase: input.purchaseId,
    p_event: input.eventId,
    p_amount: input.amount,
    p_mode: input.mode,
    p_date: input.date,
  });
  if (error) {
    const messages: Record<string, string> = {
      payment_replay_conflict:
        "This operation was already used with different payment details. Check the saved payment.",
      payment_exceeds_balance:
        "The amount exceeds the remaining supplier balance.",
      invalid_payment:
        "Check the amount, method and date; the date must be between the invoice date and today.",
      not_authorised: "An owner or admin must record this payment.",
    };
    const key = Object.keys(messages).find((k) => error.message?.includes(k));
    throw new BridgeError(
      key
        ? messages[key]
        : "Payment status could not be confirmed. Refresh saved payments before trying again.",
      409,
      key ? "payment_rejected" : "payment_unconfirmed",
    );
  }
  return {
    result: data,
    state: await supplierPaymentState(ctx, input.purchaseId, db),
  };
}
