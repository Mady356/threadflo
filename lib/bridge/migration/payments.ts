import { sourceMigrationEnabled } from "./access";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { isDeepStrictEqual } from "node:util";
import type { ErpConnectionRow, BridgeContext, SyncJobRow } from "../types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getBridgeStore } from "../store";
import { connectorFor, enqueuePlan } from "../service";
import { tallyRequests, tallyVoucherRemoteId } from "../erp/tally";
import { shopPlan } from "../erp/tally-shop";
import { verifyTallyWrite } from "../erp/tally-readback";
import { tallyBillPosition, voucherFacts } from "../shop-reconciliation";
import type { ConnectorPlan, ErpSettlement } from "../erp/connector";
import { migrationRpc } from "./service";
import { scalarText } from "../erp/xml";
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import {
  zohoApi,
  type ZohoApi,
} from "@/lib/integrations/accounting/providers/zoho-books/session";
import { executeCloudPlan } from "../zoho/transport";
import { mapped, type ZohoMappings } from "../zoho/plans";
import { validateMapping } from "../zoho/catalog";
import {
  CloudReview,
  type CloudPlan,
  type CloudOperationStore,
} from "../zoho/types";
import { assertAccountingAllowed } from "@/lib/server/environment";
import {
  tallyCorrectionPlan,
  zohoCorrectionPlan,
  applyZohoSourceCredit,
  type CorrectionPlan,
} from "./corrections";
type DB = ReturnType<typeof createSupabaseAdminClient>;
export type HistoricalEvent = {
  id: string;
  business_id: string;
  company_id: string;
  review_id: string;
  actor_id: string;
  kind:
    | "receipt"
    | "supplier_payment"
    | "sales_return"
    | "purchase_return"
    | "sales_adjustment"
    | "purchase_adjustment";
  accounting_date: string;
  mode: string;
  amount_minor: number | string;
  status: string;
  claim_token: string;
  snapshot: {
    companyKey: string;
    connectionId: string;
    connectionScope: string;
    partySourceId: string;
    partyName: string;
    correction?: CorrectionPlan;
    allocations: {
      lineId: string;
      amountMinor: number;
      billReference: string;
      documentId: string;
      sourceId: string;
      nativeType: string;
      documentHash: string;
      source: { payload: Record<string, any> };
      partySourceId: string;
      partyName: string;
    }[];
  };
};
function amount(value: number | string) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0)
    throw Error("Invalid saved payment amount");
  return n / 100;
}
export function historicalTallySettlement(
  e: HistoricalEvent,
  paymentLedger: string,
): ErpSettlement {
  return {
    localId: e.id,
    number: `${e.kind === "receipt" ? "RC" : "PAY"}-${e.id}`,
    kind: e.kind === "receipt" ? "Receipt" : "Payment",
    date: e.accounting_date,
    partyLedger: e.snapshot.partyName,
    paymentLedger,
    billReference: e.snapshot.allocations[0].billReference,
    amount: amount(e.amount_minor),
    allocations: e.snapshot.allocations.map((a) => ({
      billReference: a.billReference,
      amount: amount(a.amountMinor),
    })),
  };
}
export function historicalZohoPlan(
  e: HistoricalEvent,
  mappings: ZohoMappings,
): CloudPlan {
  const sales = e.kind === "receipt",
    allocationKey = sales ? "invoices" : "bills",
    partyKey = sales ? "customer_id" : "vendor_id";
  const account = mapped(mappings, "account", `payment:${e.mode}`),
    reference = `THREADFLO-HIST-${e.id}`;
  const allocations = e.snapshot.allocations.map((a) => ({
    id: a.sourceId,
    amount: amount(a.amountMinor),
  }));
  if (
    allocations.some((a) => !/^\d+$/.test(a.id)) ||
    new Set(allocations.map((a) => a.id)).size !== allocations.length ||
    !/^\d+$/.test(e.snapshot.partySourceId)
  )
    throw Error("Exact original Zoho bills and party are required");
  return {
    key: `historical:${e.id}`,
    path: sales ? "/customerpayments" : "/vendorpayments",
    listKey: sales ? "customerpayments" : "vendorpayments",
    objectKey: sales ? "payment" : "vendorpayment",
    idKey: "payment_id",
    body: {
      [partyKey]: e.snapshot.partySourceId,
      date: e.accounting_date,
      payment_mode: e.mode,
      amount: amount(e.amount_minor),
      reference_number: reference,
      [sales ? "account_id" : "paid_through_account_id"]: account,
      [allocationKey]: allocations.map((a) => ({
        [sales ? "invoice_id" : "bill_id"]: a.id,
        amount_applied: a.amount,
      })),
    },
    expected: {
      reference,
      date: e.accounting_date,
      total: amount(e.amount_minor),
      partyKey,
      partyId: e.snapshot.partySourceId,
      accountId: account,
      allocationKey,
      allocations,
    },
  };
}
export async function verifyZohoOriginals(
  api: ZohoApi,
  e: HistoricalEvent,
  expectedDue?: Map<string, number>,
) {
  const sales = e.kind === "receipt",
    path = sales ? "invoices" : "bills",
    key = sales ? "invoice" : "bill",
    idKey = sales ? "invoice_id" : "bill_id",
    party = sales ? "customer_id" : "vendor_id";
  for (const a of e.snapshot.allocations) {
    if (!/^\d+$/.test(a.sourceId)) throw Error("Invalid original source ID");
    const body = await api.get(`/${path}/${a.sourceId}`),
      remote = body[key],
      saved = a.source.payload;
    if (
      !remote ||
      String(remote[idKey]) !== a.sourceId ||
      remote[party] !== e.snapshot.partySourceId ||
      ["draft", "void", "cancelled"].includes(remote.status) ||
      remote.currency_code !== "INR" ||
      Math.round(Number(remote.balance) * 100) < a.amountMinor ||
      !Number.isFinite(Number(remote.balance))
    )
      throw Error(
        "The original Zoho bill, party, currency or outstanding changed; reconcile first",
      );
    if (
      expectedDue &&
      Math.round(Number(remote.balance) * 100) !== expectedDue.get(a.lineId)
    )
      throw Error(
        "The original Zoho outstanding differs from the verified local bill; reconcile first",
      );
    for (const field of [
      "date",
      "total",
      "line_items",
      "tax_total",
      "is_inclusive_tax",
    ])
      if (!isDeepStrictEqual(remote[field], saved[field]))
        throw Error(
          "The original Zoho invoice facts changed; no payment was posted",
        );
  }
}
async function currentDues(db: DB, e: HistoricalEvent) {
  const r = await db
    .from("bridge_opening_bill_balances")
    .select("line_id,verified_due_minor")
    .eq("business_id", e.business_id)
    .eq("company_id", e.company_id)
    .in(
      "line_id",
      e.snapshot.allocations.map((a) => a.lineId),
    );
  if (r.error || r.data.length !== e.snapshot.allocations.length)
    throw Error("The original bill balances are unavailable");
  return new Map<string, number>(
    r.data.map((b) => [b.line_id, Number(b.verified_due_minor)]),
  );
}
async function updateEvent(
  db: DB,
  e: HistoricalEvent,
  patch: Record<string, unknown>,
) {
  const r = await db
    .from("bridge_historical_events")
    .update({ ...patch, claim_token: null, lease_until: null })
    .eq("business_id", e.business_id)
    .eq("id", e.id)
    .eq("claim_token", e.claim_token)
    .select("id");
  if (r.error || r.data?.length !== 1)
    throw Error(
      "Historical payment lease changed; inspect the retained evidence",
    );
}
async function verifyEvent(
  db: DB,
  e: HistoricalEvent,
  remoteId: string,
  evidence: Record<string, unknown>,
) {
  await migrationRpc(db, "bridge_historical_verified", {
    p_business: e.business_id,
    p_event: e.id,
    p_claim: e.claim_token,
    p_remote: remoteId,
    p_evidence: {
      ...evidence,
      exactReadback: true,
      companyKey: e.snapshot.companyKey,
      eventId: e.id,
    },
  });
}
async function binding(
  db: DB,
  e: HistoricalEvent,
  c: { id: string },
  cloud: boolean,
) {
  const [r, settings] = await Promise.all([
    db
      .from("bridge_opening_reviews")
      .select("company_entity_id,status")
      .eq("business_id", e.business_id)
      .eq("id", e.review_id)
      .single(),
    db
      .from(cloud ? "bridge_cloud_settings" : "bridge_automation")
      .select("*")
      .eq("business_id", e.business_id)
      .eq("connection_id", c.id)
      .eq("enabled", true)
      .maybeSingle(),
  ]);
  if (
    r.error ||
    r.data?.status !== "active" ||
    settings.error ||
    !settings.data ||
    r.data.company_entity_id !== settings.data.company_entity_id ||
    (cloud
      ? settings.data.organization_id !== e.snapshot.companyKey
      : settings.data.connection_scope !== e.snapshot.connectionScope)
  )
    throw Error(
      "Enable accounting for the exact approved opening branch and company first",
    );
}
/** Existing agent queue, single-attempt writes and exact readback; no original invoice export prerequisite. */
export async function pumpHistoricalTally(
  ctx: BridgeContext,
  c: ErpConnectionRow,
  db = createSupabaseAdminClient(),
) {
  if (!await sourceMigrationEnabled(ctx.businessId, db)) return;
  const company = await db
    .from("bridge_migration_companies")
    .select("id")
    .eq("business_id", ctx.businessId)
    .eq("connection_id", c.id)
    .eq("provider", "tally")
    .eq("native_company_id", String(c.config.companyGuid || ""))
    .maybeSingle();
  if (company.error) {
    if (["42P01", "PGRST205"].includes(company.error.code)) return;
    throw Error("Migration payment queue unavailable");
  }
  if (!company.data) return;
  const claimed = await migrationRpc(db, "bridge_historical_claim", {
    p_business: ctx.businessId,
    p_company: company.data.id,
  });
  const e = claimed?.[0] as HistoricalEvent | undefined;
  if (!e) return;
  const s = getBridgeStore();
  try {
    await binding(db, e, c, false);
    const connector = await connectorFor(c);
    if (!connector) throw Error("Tally connector unavailable");
    const correction = e.snapshot.correction;
    const mappings = correction
      ? []
      : await s.select<{ remote_value: string }>("erp_mappings", {
          business_id: ctx.businessId,
          connection_id: c.id,
          kind: "payment_ledger",
          local_key: e.mode,
        });
    if (
      !correction &&
      (mappings.length !== 1 || !mappings[0].remote_value?.trim())
    )
      throw Error("Review the exact payment ledger first");
    const writePlan = correction
      ? await tallyCorrectionPlan(c, e.id, e.accounting_date, correction, db)
      : connector.createSettlement(
          historicalTallySettlement(e, mappings[0].remote_value),
        );
    const voucherKind = correction
        ? correction.side === "receivable"
          ? "Credit Note"
          : "Debit Note"
        : e.kind === "receipt"
          ? "Receipt"
          : "Payment",
      key = `historical:${c.id}:${e.id}`;
    const [write] = await s.select<SyncJobRow>("sync_jobs", {
      business_id: ctx.businessId,
      idempotency_key: key,
      connection_id: c.id,
      connection_scope: e.snapshot.connectionScope,
    });
    const read = async (plan: ConnectorPlan, suffix: string) => {
      const job = await enqueuePlan(ctx.businessId, c, plan, {
        requestedBy: e.actor_id,
        entityType: "historical_check",
        entityId: e.id,
        idempotencyKey: `historical-check:${e.id}:${suffix}:${Math.floor(Date.now() / 120000)}`,
        maxAttempts: 1,
      });
      if (job.status === "failed")
        throw Error(job.error_message || "The original bill read failed");
      if (job.status !== "completed") return null;
      if (
        !job.is_idempotent ||
        !isDeepStrictEqual(job.request, plan.instruction)
      )
        throw Error("Historical readback does not match the pinned request");
      return (job.result as { data?: Record<string, any> })?.data || null;
    };
    const identity = await read(
      connector.getVoucher(e.id, voucherKind),
      write ? "after" : "before",
    );
    if (!identity) {
      await updateEvent(db, e, {});
      return;
    }
    if (
      !Array.isArray(identity.matches) ||
      identity.matchCount !== identity.matches.length
    )
      throw Error("Tally lookup is incomplete");
    if (identity.matches.length === 1) {
      const evidence = verifyTallyWrite(
        String((writePlan.instruction as { body?: string }).body || ""),
        identity.matches[0],
      );
      await verifyEvent(db, e, evidence.remoteId, evidence);
      return;
    }
    if (identity.matches.length > 1)
      throw Error("Multiple Tally vouchers share this payment identity");
    if (write) {
      if (["queued", "running", "paused"].includes(write.status)) {
        await updateEvent(db, e, { status: "queued", sync_job_id: write.id });
        return;
      }
      await updateEvent(db, e, {
        status: "uncertain",
        sync_job_id: write.id,
        error:
          "The original write has no verified readback. No second payment was sent.",
      });
      return;
    }
    const dues = await currentDues(db, e);
    let waiting = false;
    for (const a of e.snapshot.allocations) {
      const guid = scalarText(a.source.payload.GUID) || "";
      const plan: ConnectorPlan = {
        ...connector.getVoucher(e.id, voucherKind),
        instruction: {
          ...connector.getVoucher(e.id, voucherKind).instruction,
          body: tallyRequests.voucherByNativeId(String(c.config.company), guid),
        } as any,
      };
      const original = await read(plan, `original:${a.lineId}`);
      const bills = await read(
        shopPlan(c, {
          dataset: "bills",
          mode: "page",
          from: 0,
          to: 0,
          parent: e.snapshot.partyName,
          parentId: e.snapshot.partySourceId,
          asOf: accountingToday(),
        }),
        `bills:${a.lineId}`,
      );
      if (!original || !bills) {
        waiting = true;
        continue;
      }
      if (
        original.matches?.length !== 1 ||
        original.matches[0].guid !== guid ||
        !original.matches[0].native ||
        original.matches[0].alterId !== scalarText(a.source.payload.ALTERID) ||
        !isDeepStrictEqual(
          voucherFacts(original.matches[0].native),
          voucherFacts(a.source.payload),
        )
      )
        throw Error(
          "The original Tally bill facts changed; reconcile before collecting",
        );
      const matched = Array.isArray(bills.records)
        ? bills.records.filter((r: any) => r.name === a.billReference)
        : [];
      const position =
        matched.length === 1
          ? tallyBillPosition(a.source.payload, matched[0].data.CLOSINGBALANCE)
          : null;
      if (
        !correction &&
        (!position ||
          position.dueMinor < a.amountMinor ||
          position.dueMinor !== dues.get(a.lineId))
      )
        throw Error(
          "The original Tally bill outstanding changed; reconcile first",
        );
    }
    if (waiting) {
      await updateEvent(db, e, {});
      return;
    }
    const began = await migrationRpc(db, "bridge_historical_begin_write", {
      p_business: e.business_id,
      p_event: e.id,
      p_claim: e.claim_token,
      p_key: key,
      p_hash: (await import("./history")).evidenceHash(writePlan.instruction),
    });
    if (!began) {
      await updateEvent(db, e, {
        status: "uncertain",
        error:
          "A previous dispatch may have started; verify its original result before retrying.",
      });
      return;
    }
    const job = await enqueuePlan(ctx.businessId, c, writePlan, {
      requestedBy: e.actor_id,
      entityType: "automatic_historical",
      entityId: e.id,
      idempotencyKey: key,
      maxAttempts: 1,
    });
    await updateEvent(db, e, { status: "queued", sync_job_id: job.id });
  } catch (error) {
    await updateEvent(db, e, {
      status: "blocked",
      error: (error instanceof Error
        ? error.message
        : "Historical payment needs review"
      ).slice(0, 500),
    });
  }
}

export async function runHistoricalCloud(
  limit = 5,
  businessId?: string,
  db = createSupabaseAdminClient(),
) {
  const companies = await db.rpc("bridge_active_migration_cloud_companies", {
    p_business: businessId || null,
    p_kind: "events",
    p_limit: Math.min(20, limit),
  });
  if (companies.error) {
    if (["42P01", "PGRST205", "PGRST202"].includes(companies.error.code))
      return;
    throw Error("Historical Zoho queue unavailable");
  }
  if (!companies.data?.length) return;
  assertAccountingAllowed({ reason: "Historical Zoho bill payments" });
  for (const company of companies.data) {
    const rows = await migrationRpc(db, "bridge_historical_claim", {
      p_business: company.business_id,
      p_company: company.id,
    });
    const e = rows?.[0] as HistoricalEvent | undefined;
    if (!e) continue;
    try {
      const c = await getAccountingConnection(e.business_id);
      if (
        !c ||
        c.id !== company.connection_id ||
        c.status !== "connected" ||
        c.provider_organization_id !== e.snapshot.companyKey
      )
        throw Error("The approved Zoho company changed");
      await binding(db, e, c, true);
      const api = zohoApi(c),
        r = await db
          .from("accounting_field_mappings")
          .select("mapping_kind,local_key,remote_id")
          .eq("business_id", e.business_id)
          .eq("connection_id", c.id);
      if (r.error) throw Error("Payment account mapping unavailable");
      const correction = e.snapshot.correction;
      const plan = correction
        ? zohoCorrectionPlan(
            e.id,
            e.accounting_date,
            correction,
            r.data as ZohoMappings,
            e.snapshot.allocations[0].sourceId,
          )
        : historicalZohoPlan(e, r.data as ZohoMappings);
      const dues = await currentDues(db, e);
      if (!correction)
        await validateMapping(
          api,
          "account",
          `payment:${e.mode}`,
          plan.expected.accountId!,
        );
      const store: CloudOperationStore = {
        read: async (key) => {
          const saved = await db
            .from("bridge_historical_operations")
            .select("request_hash,status,remote_id")
            .eq("business_id", e.business_id)
            .eq("event_id", e.id)
            .eq("operation_key", key)
            .maybeSingle();
          if (saved.error) throw Error("Payment write evidence unavailable");
          return saved.data;
        },
        begin: (key, hash) =>
          migrationRpc(db, "bridge_historical_begin_write", {
            p_business: e.business_id,
            p_event: e.id,
            p_claim: e.claim_token,
            p_key: key,
            p_hash: hash,
          }),
        complete: async (key, id, evidence) => {
          const saved = await db
            .from("bridge_historical_operations")
            .update({ status: "completed", remote_id: id, evidence })
            .eq("business_id", e.business_id)
            .eq("event_id", e.id)
            .eq("operation_key", key)
            .select("event_id");
          if (saved.error || saved.data?.length !== 1)
            throw new CloudReview(
              "Readback is verified but durable evidence could not be saved",
              true,
            );
        },
      };
      // Recovery must read the already-created payment first; its original balance may now be lower.
      if (!(await store.read(plan.key))) {
        if (correction) {
          const sales = correction.side === "receivable",
            a = e.snapshot.allocations[0],
            original = (
              await api.get(`/${sales ? "invoices" : "bills"}/${a.sourceId}`)
            )[sales ? "invoice" : "bill"];
          if (
            !original ||
            original[sales ? "customer_id" : "vendor_id"] !==
              e.snapshot.partySourceId ||
            original.currency_code !== "INR" ||
            ["draft", "void", "cancelled"].includes(original.status) ||
            !isDeepStrictEqual(
              original.line_items,
              a.source.payload.line_items,
            ) ||
            original.total !== a.source.payload.total ||
            Math.round(Number(original.balance) * 100) !== dues.get(a.lineId)
          )
            throw Error(
              "The original Zoho invoice or credit allocation basis changed; reconcile first",
            );
        } else await verifyZohoOriginals(api, e, dues);
      }
      const remote = await executeCloudPlan(api, store, plan);
      if (correction)
        await applyZohoSourceCredit(
          api,
          store,
          e.id,
          correction,
          e.snapshot.allocations[0].sourceId,
          remote,
        );
      await verifyEvent(db, e, remote, { plan: plan.expected });
    } catch (error) {
      await updateEvent(db, e, {
        status:
          error instanceof CloudReview && error.uncertain
            ? "uncertain"
            : "blocked",
        error: (error instanceof Error
          ? error.message
          : "Historical payment needs review"
        ).slice(0, 500),
      });
    }
  }
}
