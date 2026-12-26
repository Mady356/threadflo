import { gatedOutbox, OPEN_GATE, type AutomationGate } from "./review-gate";
import { isDeepStrictEqual } from "node:util";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getBridgeStore } from "./store";
import { connectionScope } from "./connection-scope";
import { BridgeError, connectorFor, enqueuePlan } from "./service";
import { saleVoucher, type ApprovedIdentity } from "./sale-voucher";
import { postedPurchaseVoucher } from "./purchase-export";
import { returnVoucher, purchaseAmountVoucher } from "./financial-vouchers";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";
import type {
  ErpSettlement,
  ErpReturn,
  ErpAdjustment,
  TallyVoucherType,
} from "./erp/connector";

type Outbox = {
  id: string;
  kind:
    | "receipt"
    | "refund"
    | "supplier_payment"
    | "sales_return"
    | "purchase_return"
    | "purchase_adjustment";
  record_id: string;
  snapshot: {
    record?: Record<string, any>;
    resolution?: Record<string, any>;
    date: string;
    mode?: string;
  };
  check_job_id: string | null;
};
const single = async (query: any) => {
  const r = await query.single();
  if (r.error || !r.data)
    throw Error("The canonical financial record could not be verified.");
  return r.data;
};
const wait = () => {
  throw new BridgeError(
    "Waiting for the original invoice export.",
    409,
    "financial_wait",
  );
};
export async function financialPlan(
  ctx: BridgeContext,
  c: ErpConnectionRow,
  row: Outbox,
  db = createSupabaseAdminClient(),
) {
  const s = getBridgeStore(),
    scope = connectionScope(c),
    [binding] = await s.select<{
      company_entity_id: string;
      enabled: boolean;
      approved_by: string;
    }>("bridge_automation", {
      business_id: ctx.businessId,
      connection_id: c.id,
      connection_scope: scope,
    });
  if (!binding?.enabled || binding.approved_by !== ctx.userId)
    throw new BridgeError(
      "Automatic accounting is paused.",
      409,
      "automation_paused",
    );
  const group = await single(
    db
      .from("business_groups")
      .select("id")
      .eq("auth_business_id", ctx.businessId),
  );
  const identities = await s.select<ApprovedIdentity>(
    "bridge_current_source_records",
    {
      business_id: ctx.businessId,
      connection_id: c.id,
      connection_scope: scope,
      decision: "linked",
    },
    { limit: 10000 },
  );
  const mappings = await s.select<{
    kind: string;
    local_key: string;
    remote_value: string;
  }>("erp_mappings", { business_id: ctx.businessId, connection_id: c.id });
  const ledger = (mode: string) => {
    const m = mappings.filter(
      (x) =>
        x.kind === "payment_ledger" &&
        x.local_key === mode &&
        x.remote_value.trim(),
    );
    if (m.length !== 1)
      throw Error(`Choose an exact payment ledger for ${mode} in Bridge.`);
    return m[0].remote_value;
  };
  let voucher: ErpReturn | ErpSettlement | ErpAdjustment,
    type: TallyVoucherType,
    originalKey: string,
    refundVisit: string | undefined,
    refundEvent: string | undefined;
  if (["receipt", "refund", "sales_return"].includes(row.kind)) {
    const saved =
      row.kind === "sales_return"
        ? row.snapshot.resolution!
        : row.snapshot.record!;
    const visit = await single(
      db
        .from("sales_visits")
        .select("*")
        .eq("business_id", ctx.businessId)
        .eq("id", saved.visit_id),
    );
    if (
      visit.company_entity_id !== binding.company_entity_id ||
      visit.status !== "confirmed"
    )
      throw Error("The sale is outside this approved store.");
    const sale = await single(
      db
        .from("sale_entries")
        .select("invoice_number")
        .eq("id", visit.sale_id)
        .eq("business_group_id", group.id),
    );
    const original = saleVoucher(visit, sale.invoice_number, identities);
    originalKey = `auto-sale:${c.id}:${visit.id}`;
    if (row.kind === "sales_return") {
      const r = await single(
        db
          .from("sales_return_resolutions")
          .select("*")
          .eq("visit_id", visit.id)
          .eq("return_id", row.record_id),
      );
      for (const key of [
        "return_id",
        "visit_id",
        "line_id",
        "event_id",
        "quantity",
        "amount",
        "outcome",
      ])
        if (r[key] !== saved[key])
          throw Error("The saved return changed after capture.");
      const returned = await single(
        db
          .from("sales_returns")
          .select("*")
          .eq("id", row.record_id)
          .eq("sale_id", visit.sale_id)
          .eq("business_group_id", group.id),
      );
      if (
        returned.status !== "posted" ||
        Number(returned.quantity) !== Number(r.quantity) ||
        Number(returned.refund_amount) !== Number(r.amount)
      )
        throw Error("The canonical return credit needs review.");
      if (visit.document.document.taxSnapshot && (!r.tax_snapshot || JSON.stringify(r.tax_snapshot) !== JSON.stringify(saved.tax_snapshot)))
        throw Error("The original credit note tax snapshot could not be verified.");
      const i = visit.document.document.lines.findIndex(
        (l: { id: string }) => l.id === r.line_id,
      );
      if (i < 0 || returned.product_id !== visit.document.document.lines[i].pid)
        throw Error("The original return line is unavailable.");
      voucher = returnVoucher(
        original,
        original.lines[i],
        Number(r.quantity),
        Number(r.amount),
        row.record_id,
        row.snapshot.date,
        true,
        r.tax_snapshot || undefined,
      );
      type = "Credit Note";
    } else {
      const receipt = await single(
        db
          .from("sales_receipts")
          .select("*")
          .eq("id", row.record_id)
          .eq("visit_id", visit.id),
      );
      for (const key of ["id", "visit_id", "event_id", "amount", "mode"])
        if (receipt[key] !== saved[key])
          throw Error("The saved payment changed after capture.");
      if (receipt.status !== "staff_recorded")
        throw Error(
          "An imported or amended receipt must not be exported again.",
        );
      if (row.kind === "refund") {
        if (!row.snapshot.mode)
          throw Error("Review the refund payment method before export.");
        refundVisit = visit.id;
        // Legacy inline refunds point at the return event itself. Deferred
        // payouts (migration 103) point at their own refund_payment event whose
        // payload names the payable; the payable id is the original return event.
        const payout = await single(
          db
            .from("sales_visit_events")
            .select("id,visit_id,business_id,kind,payload")
            .eq("id", receipt.event_id)
            .eq("visit_id", visit.id)
            .eq("business_id", ctx.businessId),
        );
        if (payout.kind === "refund_payment") {
          if (
            typeof payout.payload?.refundPayable !== "string" ||
            payout.payload.refundMethod !== row.snapshot.mode
          )
            throw Error("The refund payout needs review before export.");
          const payable = await single(
            db
              .from("sales_refund_payables")
              .select("id,business_id,business_group_id,company_entity_id,visit_id")
              .eq("id", payout.payload.refundPayable)
              .eq("business_id", ctx.businessId)
              .eq("business_group_id", group.id)
              .eq("company_entity_id", binding.company_entity_id)
              .eq("visit_id", visit.id),
          );
          const source = await single(
            db
              .from("sales_visit_events")
              .select("id,kind")
              .eq("id", payable.id)
              .eq("visit_id", visit.id)
              .eq("business_id", ctx.businessId),
          );
          // Amount-correction payables have no posted credit note to verify here.
          if (source.kind !== "return")
            throw Error("The refund’s source needs review before its payment.");
          refundEvent = payable.id;
        } else if (payout.kind === "return") refundEvent = receipt.event_id;
        else throw Error("The refund payout needs review before export.");
      }
      type = row.kind === "receipt" ? "Receipt" : "Payment";
      voucher = {
        localId: row.record_id,
        number: `${type === "Receipt" ? "RC" : "RF"}-${row.record_id}`,
        kind: type,
        date: row.snapshot.date,
        partyLedger: original.party.name,
        paymentLedger: ledger(
          receipt.mode === "Refund"
            ? row.snapshot.mode || "Cash"
            : receipt.mode,
        ),
        billReference: original.number,
        amount: Number(receipt.amount),
      };
    }
  } else {
    const saved = row.snapshot.record!;
    let record: any;
    if (row.kind === "supplier_payment")
      record = await single(
        db
          .from("purchase_payments")
          .select("*")
          .eq("business_id", ctx.businessId)
          .eq("id", row.record_id),
      );
    else if(row.kind === 'purchase_adjustment')
      record=await single(db.from('purchase_amount_adjustments').select('*').eq('business_id',ctx.businessId).eq('id',row.record_id).eq('purchase_id',saved.purchase_id));
    else
      record = await single(
        db
          .from("purchase_returns")
          .select("*")
          .eq("id", row.record_id)
          .eq("purchase_entry_id", saved.purchase_entry_id),
      );
    const keys =
      row.kind === "supplier_payment"
        ? [
            "id",
            "purchase_id",
            "supplier_id",
            "company_entity_id",
            "amount",
            "mode",
            "accounting_date",
          ]
        : row.kind === 'purchase_adjustment' ? ['id','purchase_id','target','total_delta','tax_snapshot','accounting_date','reason','source_document'] : [
            "id",
            "purchase_entry_id",
            "supplier_id",
            "product_id",
            "quantity",
            "total_amount",
            "status",
            "tax_snapshot",
          ];
    for (const key of keys)
      if (!isDeepStrictEqual(record[key], saved[key]))
        throw Error("The saved supplier transaction changed after capture.");
    const p = await single(
      db
        .from("purchase_entries")
        .select("*")
        .eq("id", record.purchase_id || record.purchase_entry_id)
        .eq("business_group_id", group.id),
    );
    if (
      p.company_entity_id !== binding.company_entity_id ||
      p.supplier_id !== (record.supplier_id || record.source_document?.h?.party)
    )
      throw Error("The purchase is outside this approved store or supplier.");
    const rows = await db
      .from("purchase_line_items")
      .select("product_id,quantity,unit,rate,gst_rate,line_total")
      .eq("purchase_entry_id", p.id);
    if (rows.error) throw Error("Purchase lines unavailable.");
    const original = postedPurchaseVoucher(p, rows.data || [], identities);
    originalKey = `purchase:${p.id}:${c.id}`;
    if (row.kind === "supplier_payment") {
      type = "Payment";
      voucher = {
        localId: record.id,
        number: `PAY-${record.id}`,
        kind: "Payment",
        date: record.accounting_date,
        partyLedger: original.party.name,
        paymentLedger: ledger(record.mode),
        billReference: original.number,
        amount: Number(record.amount),
      };
    } else if(row.kind === 'purchase_adjustment') {
      voucher=purchaseAmountVoucher(original,record);
      type=voucher.delta<0?'Debit Note':'Credit Note';
    } else {
      if (record.status !== "posted")
        throw Error("Only posted purchase returns can be exported.");
      const indices = (p.raw_ocr_payload.voucher_document.lines || [])
        .map((r: any, i: number) => (r.pid === record.product_id && (!record.metadata?.sourceDocumentLineId || r.id===record.metadata.sourceDocumentLineId) ? i : -1))
        .filter((i: number) => i >= 0);
      if (indices.length !== 1)
        throw Error(
          "Multiple purchase lines need an explicit return allocation.",
        );
      voucher = returnVoucher(
        original,
        original.lines[indices[0]],
        Number(record.quantity),
        Number(record.total_amount),
        record.id,
        row.snapshot.date,
        false,
        record.tax_snapshot || undefined,
      );
      type = "Debit Note";
    }
  }
  const [originalJob] = await s.select<SyncJobRow>("sync_jobs", {
    business_id: ctx.businessId,
    connection_id: c.id,
    idempotency_key: originalKey,
    connection_scope: scope,
  });
  if (!originalJob)
    throw Error(
      "Export and verify the original invoice before this transaction.",
    );
  if (["queued", "running", "paused"].includes(originalJob.status)) wait();
  if (originalJob.status !== "completed")
    throw Error("Reconcile the original invoice before this transaction.");
  if ("lines" in voucher || "delta" in voucher) {
    const sales = "lines" in voucher && type === "Credit Note",
      required = [
        [sales ? "sales_ledger" : "purchase_ledger", "default"],
        ...(voucher.cgst
          ? [["gst_ledger", sales ? "output_cgst" : "input_cgst"]]
          : []),
        ...(voucher.sgst
          ? [["gst_ledger", sales ? "output_sgst" : "input_sgst"]]
          : []),
        ...(voucher.igst
          ? [["gst_ledger", sales ? "output_igst" : "input_igst"]]
          : []),
        ...(voucher.roundOff ? [["gst_ledger", "round_off"]] : []),
      ];
    if (
      required.some(
        ([kind, key]) =>
          !mappings.some(
            (m) =>
              m.kind === kind && m.local_key === key && m.remote_value.trim(),
          ),
      )
    )
      throw Error("Review the return accounting and GST ledgers in Bridge.");
  }
  if (refundEvent) {
    const resolutions = await db
      .from("sales_return_resolutions")
      .select("return_id")
      .eq("visit_id", refundVisit!)
      .eq("event_id", refundEvent);
    if (resolutions.error || !resolutions.data?.length)
      throw Error("Verify the refund’s posted credit notes first.");
    for (const r of resolutions.data) {
      const [out] = await s.select<{
        status: string;
        sync_job_id: string | null;
      }>("bridge_financial_outbox", {
        business_id: ctx.businessId,
        connection_id: c.id,
        connection_scope: scope,
        kind: "sales_return",
        record_id: r.return_id,
      });
      if (!out || out.status === "blocked")
        throw Error(
          "The refund’s credit note needs review before its payment.",
        );
      const [job] = out.sync_job_id
        ? await s.select<SyncJobRow>("sync_jobs", {
            business_id: ctx.businessId,
            id: out.sync_job_id,
            connection_scope: scope,
          })
        : [];
      if (job?.status === "failed")
        throw Error("Reconcile the refund’s credit note before its payment.");
      if (job?.status !== "completed") wait();
    }
  }
  const connector = await connectorFor(c);
  if (!connector) throw Error("Tally connector unavailable.");
  return {
    type,
    voucher,
    check: connector.getVoucher(row.record_id, type),
    write:
      "delta" in voucher ? connector.createAdjustment(voucher) : "lines" in voucher
        ? connector.createReturn(voucher)
        : connector.createSettlement(voucher),
  };
}

/** Repeated polls share one read and one financial identity. Uncertain writes never resend. */
export async function pumpFinancial(
  ctx: BridgeContext,
  c: ErpConnectionRow,
  db = createSupabaseAdminClient(),
  gate: AutomationGate = OPEN_GATE,
) {
  const s = getBridgeStore(),
    scope = connectionScope(c);
  const rows = await gatedOutbox<Outbox>(
    s,
    "bridge_financial_outbox",
    {
      business_id: ctx.businessId,
      connection_id: c.id,
      connection_scope: scope,
    },
    gate,
    { limit: 5, pending: ["pending"], inFlight: ["checking"] },
  );
  for (const row of rows) {
    const guard = {
      business_id: ctx.businessId,
      id: row.id,
      status: ["pending", "checking"],
    };
    try {
      const key = ["sales_return", "purchase_return"].includes(row.kind)
        ? `${row.kind}:${row.record_id}:${c.id}`
        : `financial:${row.kind}:${row.record_id}:${c.id}`;
      const [existing] = await s.select<SyncJobRow>("sync_jobs", {
        business_id: ctx.businessId,
        idempotency_key: key,
      });
      if (existing) {
        if (existing.connection_scope !== scope)
          throw Error(
            "The financial identity belongs to another company scope.",
          );
        await s.update("bridge_financial_outbox", guard, {
          status: "queued",
          sync_job_id: existing.id,
          error: null,
        });
        continue;
      }
      const plan = await financialPlan(ctx, c, row, db);
      let check: SyncJobRow | undefined;
      [check] = row.check_job_id
        ? await s.select<SyncJobRow>("sync_jobs", {
            business_id: ctx.businessId,
            id: row.check_job_id,
            connection_id: c.id,
            connection_scope: scope,
            entity_type: "financial_export_check",
            entity_id: row.id,
          })
        : [];
      if (
        check?.status === "completed" &&
        (!check.completed_at ||
          Date.now() - Date.parse(check.completed_at) > 120000)
      )
        check = undefined;
      if (!check) {
        check = await enqueuePlan(ctx.businessId, c, plan.check, {
          requestedBy: ctx.userId,
          entityType: "financial_export_check",
          entityId: row.id,
          maxAttempts: 1,
          idempotencyKey: `financial-check:${c.id}:${row.id}:${Math.floor(Date.now() / 90000)}`,
        });
        await s.update("bridge_financial_outbox", guard, {
          status: "checking",
          check_job_id: check.id,
          error: null,
        });
        continue;
      }
      if (["queued", "running"].includes(check.status)) continue;
      if (check.status !== "completed")
        throw Error(
          check.error_message || "The Tally identity check needs review.",
        );
      if (
        check.operation !== "get_voucher" ||
        !check.is_idempotent ||
        !isDeepStrictEqual(check.request, plan.check.instruction)
      )
        throw Error(
          "The financial identity check does not match this transaction.",
        );
      const data = (
        check.result as { data?: { matches?: unknown[]; matchCount?: number } }
      )?.data;
      if (
        !data ||
        !Array.isArray(data.matches) ||
        data.matchCount !== data.matches.length
      )
        throw Error("The Tally identity response is incomplete.");
      if (data.matchCount !== 0)
        throw Error(
          "A voucher already has this identity. Review it; no new voucher was sent.",
        );
      const job = await enqueuePlan(ctx.businessId, c, plan.write, {
        requestedBy: ctx.userId,
        entityType: "automatic_financial",
        entityId: row.id,
        idempotencyKey: key,
        maxAttempts: 1,
      });
      await s.update("bridge_financial_outbox", guard, {
        status: "queued",
        sync_job_id: job.id,
        error: null,
      });
    } catch (e) {
      if (
        ["automation_paused", "financial_wait"].includes(
          (e as { code?: string }).code || "",
        )
      )
        continue;
      await s.update("bridge_financial_outbox", guard, {
        status: "blocked",
        error: (e instanceof Error
          ? e.message
          : "Financial export needs review."
        ).slice(0, 500),
      });
    }
  }
}
