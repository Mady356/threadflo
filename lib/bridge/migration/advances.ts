import { sourceMigrationEnabled } from "./access";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { isDeepStrictEqual } from "node:util";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getBridgeStore } from "../store";
import { connectorFor, enqueuePlan } from "../service";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "../types";
import { migrationRpc } from "./service";
import {
  buildAdvanceAllocationXml,
  executeZohoAdvance,
  type AdvanceApplication,
} from "./advance-transport";
import { verifyTallyWrite } from "../erp/tally-readback";
import { tallyBillPosition } from "../shop-reconciliation";
import { tallyRequests } from "../erp/tally";
import { scalarText } from "../erp/xml";
import { isDeepStrictEqual as sameFacts } from "node:util";
import { voucherFacts } from "../shop-reconciliation";
import { shopPlan } from "../erp/tally-shop";
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import { zohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { CloudReview, type CloudJob } from "../zoho/types";
import { cloudPlans } from "../zoho/source";
import { verifyRemote } from "../zoho/transport";
import { assertAccountingAllowed } from "@/lib/server/environment";
type DB = ReturnType<typeof createSupabaseAdminClient>;
type Application = {
  id: string;
  business_id: string;
  company_id: string;
  actor_id: string;
  line_id: string;
  target_id: string;
  side: "customer" | "supplier";
  amount_minor: number;
  claim_token: string;
  write_started: boolean;
  baseline_minor: number | null;
  snapshot: Record<string, any>;
};
const request = (
  a: Application,
  targetReference: string,
): AdvanceApplication => ({
  id: a.id,
  side: a.side,
  amountMinor: Number(a.amount_minor),
  date: a.snapshot.accountingDate,
  party: a.snapshot.partyName,
  sourceReference: a.snapshot.sourceReference,
  targetReference,
});
async function claim(db: DB, business: string, company: string) {
  const rows = await migrationRpc(db, "bridge_advance_claim", {
    p_business: business,
    p_company: company,
  });
  return rows?.[0] as Application | undefined;
}
async function release(
  db: DB,
  a: Application,
  patch: Record<string, unknown> = {},
) {
  const r = await db
    .from("bridge_advance_applications")
    .update({ ...patch, claim_token: null, lease_until: null })
    .eq("business_id", a.business_id)
    .eq("id", a.id)
    .eq("claim_token", a.claim_token)
    .select("id");
  if (r.error || r.data?.length !== 1)
    throw Error("Advance application lease changed; inspect retained evidence");
}
async function availableOriginalAdvance(db: DB, a: Application) {
  const r = await db
    .from("bridge_advance_balances")
    .select("remaining_minor,reserved_minor")
    .eq("business_id", a.business_id)
    .eq("company_id", a.company_id)
    .eq("line_id", a.line_id)
    .single();
  if (r.error)
    throw Error("The verified original advance balance is unavailable");
  return Number(r.data.remaining_minor) + Number(r.data.reserved_minor);
}
async function verified(
  db: DB,
  a: Application,
  evidence: Record<string, unknown>,
) {
  return migrationRpc(db, "bridge_advance_verified", {
    p_business: a.business_id,
    p_operation: a.id,
    p_claim: a.claim_token,
    p_evidence: {
      ...evidence,
      applicationId: a.id,
      companyKey: a.snapshot.companyKey,
      exactReadback: true,
    },
  });
}
async function approvedBinding(db: DB, a: Application, cloud: boolean) {
  const s = await db
    .from(cloud ? "bridge_cloud_settings" : "bridge_automation")
    .select("*")
    .eq("business_id", a.business_id)
    .eq("connection_id", a.snapshot.connectionId)
    .eq("enabled", true)
    .maybeSingle();
  const entity = a.snapshot.target.company_entity_id;
  if (
    s.error ||
    !s.data ||
    s.data.company_entity_id !== entity ||
    (cloud
      ? s.data.organization_id !== a.snapshot.companyKey
      : s.data.connection_scope !== a.snapshot.connectionScope)
  )
    throw Error(
      "Automatic accounting must be approved for this exact company and branch",
    );
}
/** A new journal allocates old money; it never replays the old receipt. */
export async function pumpOpeningAdvances(
  ctx: BridgeContext,
  c: ErpConnectionRow,
  db = createSupabaseAdminClient(),
) {
  if (!await sourceMigrationEnabled(ctx.businessId, db)) return;
  const companies = await db
    .from("bridge_migration_companies")
    .select("id")
    .eq("business_id", ctx.businessId)
    .eq("connection_id", c.id)
    .eq("provider", "tally")
    .eq("native_company_id", String(c.config.companyGuid || ""))
    .maybeSingle();
  if (companies.error) {
    if (["42P01", "PGRST205", "PGRST202"].includes(companies.error.code))
      return;
    throw Error("Opening advance queue unavailable");
  }
  if (!companies.data) return;
  const a = await claim(db, ctx.businessId, companies.data.id);
  if (!a) return;
  try {
    await approvedBinding(db, a, false);
    const connector = await connectorFor(c);
    if (!connector) throw Error("Tally connector unavailable");
    const sales = a.side === "customer",
      originalKey = sales
        ? `auto-sale:${c.id}:${a.target_id}`
        : `purchase:${a.target_id}:${c.id}`;
    const s = getBridgeStore(),
      [original] = await s.select<SyncJobRow>("sync_jobs", {
        business_id: a.business_id,
        connection_id: c.id,
        connection_scope: a.snapshot.connectionScope,
        idempotency_key: originalKey,
      });
    if (!original || original.status !== "completed") {
      await release(db, a, {
        error:
          "Waiting for the actual new invoice export; its history will not be fabricated.",
      });
      return;
    }
    const reference = sales
      ? a.snapshot.target.document?.document?.h?.issued_invoice_number
      : a.snapshot.target.invoice_number;
    if (!reference) throw Error("New invoice reference unavailable");
    const payload = buildAdvanceAllocationXml(
        request(a, reference),
        String(c.config.company),
      ),
      journalRead = connector.getVoucher(a.id, "Journal");
    const read = async (plan: typeof journalRead, suffix: string) => {
      const job = await enqueuePlan(a.business_id, c, plan, {
        requestedBy: a.actor_id,
        entityType: "opening_advance_check",
        entityId: a.id,
        idempotencyKey: `advance-check:${a.id}:${suffix}:${Math.floor(Date.now() / 120000)}`,
        maxAttempts: 1,
      });
      if (job.status === "failed") throw Error("Advance/bill readback failed");
      if (job.status !== "completed") return null;
      if (
        !isDeepStrictEqual(job.request, plan.instruction) ||
        !job.is_idempotent
      )
        throw Error("Advance lookup scope changed");
      return (job.result as any)?.data;
    };
    const key = `advance:${c.id}:${a.id}`;
    const [write] = await s.select<SyncJobRow>("sync_jobs", {
      business_id: a.business_id,
      connection_id: c.id,
      connection_scope: a.snapshot.connectionScope,
      idempotency_key: key,
    });
    const current = await read(
      journalRead,
      write || a.write_started ? "after" : "before",
    );
    if (!current) {
      await release(db, a);
      return;
    }
    if (
      !Array.isArray(current.matches) ||
      current.matchCount !== current.matches.length ||
      current.matches.length > 1
    )
      throw Error("Advance journal lookup is ambiguous");
    if (current.matches.length === 1) {
      await verified(db, a, verifyTallyWrite(payload, current.matches[0]));
      return;
    }
    if (write || a.write_started) {
      await release(db, a, {
        status:
          write && ["queued", "running"].includes(write.status)
            ? "queued"
            : "uncertain",
        error:
          "The original journal must be verified; no second allocation was sent.",
      });
      return;
    }
    const target = await read(
      connector.getVoucher(a.target_id, sales ? "Sales" : "Purchase"),
      "target",
    );
    const billsPlan = shopPlan(c, {
      dataset: "bills",
      mode: "page",
      from: 0,
      to: 0,
      asOf: accountingToday(),
      parent: a.snapshot.partyName,
      parentId: a.snapshot.partySourceId,
    });
    const bills = await read(billsPlan, "bills");
    const sourceGuid = scalarText(a.snapshot.sourceDocument.payload.GUID) || "";
    const originalAdvance = await read(
      {
        ...connector.getVoucher(a.line_id, sales ? "Receipt" : "Payment"),
        instruction: {
          ...connector.getVoucher(a.line_id, sales ? "Receipt" : "Payment")
            .instruction,
          body: tallyRequests.voucherByNativeId(
            String(c.config.company),
            sourceGuid,
          ),
        } as any,
      },
      "source-receipt",
    );
    if (!target || !bills || !originalAdvance) {
      await release(db, a);
      return;
    }
    if (
      originalAdvance.matches?.length !== 1 ||
      originalAdvance.matches[0].guid !== sourceGuid ||
      originalAdvance.matches[0].alterId !==
        scalarText(a.snapshot.sourceDocument.payload.ALTERID) ||
      !sameFacts(
        voucherFacts(originalAdvance.matches[0].native || {}),
        voucherFacts(a.snapshot.sourceDocument.payload),
      )
    )
      throw Error(
        "The original Tally advance facts changed; reconcile before applying it",
      );
    if (target.matches?.length !== 1)
      throw Error("The new Tally invoice could not be verified");
    verifyTallyWrite(
      String((original.request as any).body || ""),
      target.matches[0],
    );
    const sourceAvailable = await availableOriginalAdvance(db, a);
    for (const ref of [a.snapshot.sourceReference, reference]) {
      const rows = bills.records?.filter((r: any) => r.name === ref),
        source =
          ref === a.snapshot.sourceReference
            ? a.snapshot.sourceDocument.payload
            : target.matches[0].native;
      const position =
        rows?.length === 1
          ? tallyBillPosition(source, rows[0].data.CLOSINGBALANCE)
          : null;
      if (
        !position ||
        position.dueMinor < Number(a.amount_minor) ||
        (ref === a.snapshot.sourceReference &&
          position.dueMinor !== sourceAvailable)
      )
        throw Error("Original advance or new bill balance changed");
    }
    const began = await migrationRpc(db, "bridge_advance_begin", {
      p_business: a.business_id,
      p_operation: a.id,
      p_claim: a.claim_token,
    });
    if (!began)
      throw new CloudReview(
        "An advance allocation may already have started",
        true,
      );
    const job = await enqueuePlan(
      a.business_id,
      c,
      {
        operation: "create_settlement",
        category: "erp",
        direction: "push",
        idempotent: false,
        title: "Allocate existing advance to new invoice",
        instruction: {
          ...connector.createSettlement({
            localId: a.id,
            number: `ADV-${a.id}`,
            date: request(a, reference).date,
            kind: "Receipt",
            partyLedger: a.snapshot.partyName,
            paymentLedger: "unused",
            billReference: reference,
            amount: Number(a.amount_minor) / 100,
          }).instruction,
          body: payload,
        } as any,
      },
      {
        requestedBy: a.actor_id,
        entityType: "automatic_historical",
        entityId: a.id,
        idempotencyKey: key,
        maxAttempts: 1,
      },
    );
    await release(db, a, {
      status: "queued",
      sync_job_id: job.id,
      error: null,
    });
  } catch (error) {
    await release(db, a, {
      status:
        error instanceof CloudReview && error.uncertain
          ? "uncertain"
          : "blocked",
      error: (error instanceof Error
        ? error.message
        : "Advance needs review"
      ).slice(0, 500),
    });
  }
}

export async function runOpeningCloudAdvances(
  limit = 5,
  businessId?: string,
  db = createSupabaseAdminClient(),
) {
  const companies = await db.rpc("bridge_active_migration_cloud_companies", {
    p_business: businessId || null,
    p_kind: "advances",
    p_limit: Math.min(20, limit),
  });
  if (companies.error) {
    if (["42P01", "PGRST205", "PGRST202"].includes(companies.error.code))
      return;
    throw Error("Opening advance queue unavailable");
  }
  if (!companies.data?.length) return;
  assertAccountingAllowed({ reason: "Allocate original Zoho advances" });
  for (const company of companies.data) {
    const a = await claim(db, company.business_id, company.id);
    if (!a) continue;
    try {
      await approvedBinding(db, a, true);
      const c = await getAccountingConnection(a.business_id);
      if (
        !c ||
        c.id !== a.snapshot.connectionId ||
        c.provider_organization_id !== a.snapshot.companyKey ||
        c.status !== "connected"
      )
        throw Error("Zoho company changed");
      const api = zohoApi(c),
        sales = a.side === "customer";
      const sourceJob = await db
        .from("bridge_cloud_outbox")
        .select("*")
        .eq("business_id", a.business_id)
        .eq("connection_id", c.id)
        .eq("organization_id", a.snapshot.companyKey)
        .eq("record_id", a.target_id)
        .eq("kind", sales ? "sale" : "purchase")
        .eq("status", "completed")
        .single();
      if (sourceJob.error) {
        await release(db, a, {
          error:
            "Waiting for the actual new invoice export; no original sync was fabricated.",
        });
        continue;
      }
      const plans = await cloudPlans(sourceJob.data as CloudJob, db, api),
        plan = plans.find((p) => p.path === (sales ? "/invoices" : "/bills"));
      if (!plan?.localId)
        throw Error("The new invoice source could not be verified");
      const link = await db
        .from("accounting_entity_links")
        .select("remote_entity_id,remote_reference")
        .eq("business_id", a.business_id)
        .eq("connection_id", c.id)
        .eq("local_entity_type", plan.localType!)
        .eq("local_entity_id", plan.localId)
        .single();
      if (link.error || !/^\d+$/.test(link.data.remote_entity_id))
        throw Error("The original new invoice has no verified Zoho identity");
      const target = (
        await api.get(`${plan.path}/${link.data.remote_entity_id}`)
      )[plan.objectKey];
      verifyRemote(
        {
          ...plan,
          expected: {
            ...plan.expected,
            reference: link.data.remote_reference || plan.expected.reference,
          },
        },
        target,
      );
      if (["draft", "void", "cancelled"].includes(target.status))
        throw Error("The target invoice is not posted");
      if (!a.write_started) {
        const sourceAvailable = await availableOriginalAdvance(db, a);
        const payment = (
          await api.get(
            `/${sales ? "customerpayments" : "vendorpayments"}/${a.snapshot.sourceId}`,
          )
        )[sales ? "payment" : "vendorpayment"];
        const originalPayment = a.snapshot.sourceDocument.payload;
        if (
          payment &&
          (["draft", "void", "cancelled"].includes(payment.status) ||
            payment.currency_code !== "INR" ||
            [
              "date",
              "amount",
              sales ? "account_id" : "paid_through_account_id",
            ].some(
              (field) => !sameFacts(payment[field], originalPayment[field]),
            ))
        )
          throw Error(
            "The original Zoho advance date, amount, currency or account changed; review before applying it",
          );
        if (
          !payment ||
          String(payment.payment_id) !== a.snapshot.sourceId ||
          payment[sales ? "customer_id" : "vendor_id"] !==
            a.snapshot.partySourceId ||
          !Number.isFinite(Number(payment.unused_amount)) ||
          Math.round(Number(payment.unused_amount) * 100) !== sourceAvailable ||
          Math.round(Number(target.balance) * 100) < Number(a.amount_minor)
        )
          throw Error(
            "The original advance, party or new bill balance changed",
          );
      }
      const application = {
        ...request(a, target.invoice_number || target.bill_number),
        party: a.snapshot.partySourceId,
        paymentId: a.snapshot.sourceId,
        targetId: link.data.remote_entity_id,
      };
      await executeZohoAdvance(
        api,
        {
          read: async () => {
            const r = await db
              .from("bridge_advance_applications")
              .select("baseline_minor,write_started")
              .eq("business_id", a.business_id)
              .eq("id", a.id)
              .single();
            if (r.error) throw Error("Advance evidence unavailable");
            return {
              baselineMinor:
                r.data.baseline_minor == null
                  ? null
                  : Number(r.data.baseline_minor),
              submitting: r.data.write_started,
            };
          },
          baseline: async (minor) => {
            const r = await db
              .from("bridge_advance_applications")
              .update({ baseline_minor: minor })
              .eq("business_id", a.business_id)
              .eq("id", a.id)
              .eq("claim_token", a.claim_token)
              .is("baseline_minor", null);
            if (r.error) throw Error("Advance baseline could not be retained");
          },
          begin: () =>
            migrationRpc(db, "bridge_advance_begin", {
              p_business: a.business_id,
              p_operation: a.id,
              p_claim: a.claim_token,
            }),
          complete: async (evidence) => {
            await verified(db, a, evidence);
          },
        },
        application,
      );
    } catch (error) {
      await release(db, a, {
        status:
          error instanceof CloudReview && error.uncertain
            ? "uncertain"
            : "blocked",
        error: (error instanceof Error
          ? error.message
          : "Advance needs review"
        ).slice(0, 500),
      });
    }
  }
}
