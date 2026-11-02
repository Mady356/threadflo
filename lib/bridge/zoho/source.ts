import { isDeepStrictEqual } from "node:util";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { saleVoucher, type ApprovedIdentity } from "../sale-voucher";
import { postedPurchaseVoucher } from "../purchase-export";
import { returnVoucher } from "../financial-vouchers";
import { CloudReview, CloudWait, type CloudJob, type CloudPlan } from "./types";
import { validateMapping } from "./catalog";
import {
  documentPlan,
  settlementPlan,
  refundPlan,
  mapped,
  type ZohoMappings,
} from "./plans";
import { verifyRemote } from "./transport";
type DB = ReturnType<typeof createSupabaseAdminClient>;
async function one(db: DB, table: string, filters: Record<string, string>) {
  let q = db.from(table).select("*");
  for (const [k, v] of Object.entries(filters)) q = q.eq(k, v);
  const { data, error } = await q.single();
  if (error || !data)
    throw new CloudReview(
      `The canonical ${table} record could not be verified`,
    );
  return data as Record<string, any>;
}
async function rows(db: DB, table: string, filters: Record<string, string>) {
  let q = db.from(table).select("*");
  for (const [k, v] of Object.entries(filters)) q = q.eq(k, v);
  const { data, error } = await q.limit(1000);
  if (error || data?.length === 1000)
    throw new CloudReview(
      "The transaction exceeds the safe accounting read limit",
    );
  return (data || []) as Record<string, any>[];
}
const uuid = /^[0-9a-f-]{36}$/i;
/** Build from committed canonical records; never accept client-supplied money. */
export async function cloudPlans(
  job: CloudJob,
  db: DB,
  api: ZohoApi,
): Promise<CloudPlan[]> {
  const group = await one(db, "business_groups", {
    auth_business_id: job.business_id,
  });
  if (group.is_demo)
    throw new CloudReview("Demo businesses cannot post external accounting");
  const mappings = (await rows(db, "accounting_field_mappings", {
    connection_id: job.connection_id,
    business_id: job.business_id,
  })) as ZohoMappings;
  const validateVoucher = async (v: any, sales: boolean) => {
    const account = sales ? "sales" : "purchases";
    await validateMapping(
      api,
      "account",
      account,
      mapped(mappings, "account", account),
    );
    for (const rate of new Set<number>(
      v.lines.map((l: any) => Number(l.gstPercent)),
    )) {
      const key = `gst_${rate}_${v.igst ? "inter" : "intra"}`;
      await validateMapping(api, "tax", key, mapped(mappings, "tax", key));
    }
  };
  const validatePayment = async (mode: string) =>
    validateMapping(
      api,
      "account",
      `payment:${mode}`,
      mapped(mappings, "account", `payment:${mode}`),
    );
  const identities: ApprovedIdentity[] = [];
  const identity = async (
    kind: "customer" | "supplier" | "product",
    id: string,
  ) => {
    if (identities.some((x) => x.kind === kind && x.canonical_id === id))
      return;
    if (!uuid.test(id))
      throw new CloudReview(
        `Choose an identified ${kind} before accounting export`,
      );
    const localType = kind === "product" ? "item" : kind;
    const link = await one(db, "accounting_entity_links", {
      business_id: job.business_id,
      connection_id: job.connection_id,
      local_entity_type: localType,
      local_entity_id: id,
    });
    if (link.sync_status !== "synced" || !/^\d+$/.test(link.remote_entity_id))
      throw new CloudReview(`Review the ${kind} mapping`);
    const path = kind === "product" ? "items" : "contacts",
      body = await api.get(`/${path}/${link.remote_entity_id}`),
      remote = body[kind === "product" ? "item" : "contact"];
    if (
      !remote ||
      remote.status === "inactive" ||
      (kind !== "product" &&
        remote.contact_type !== (kind === "supplier" ? "vendor" : "customer"))
    )
      throw new CloudReview(
        `The approved Zoho ${kind} is unavailable or has a different type`,
      );
    const local = await one(
      db,
      kind === "product"
        ? "products"
        : kind === "customer"
          ? "customers"
          : "external_parties",
      { id, business_group_id: group.id },
    );
    const gst = local.gstin || local.metadata?.gstin;
    if (
      gst &&
      String(remote.gst_no || "").toUpperCase() !== String(gst).toUpperCase()
    )
      throw new CloudReview("The approved Zoho GST registration differs");
    identities.push({
      kind,
      canonical_id: id,
      decision: "linked",
      evidence: {
        name: link.remote_entity_id,
        ...(kind === "product" ? { unit: String(remote.unit || "") } : {}),
      },
    });
  };
  const sale = async (visitId: string) => {
    const v = await one(db, "sales_visits", {
      id: visitId,
      business_id: job.business_id,
      company_entity_id: job.company_entity_id,
    });
    if (v.status !== "confirmed" || !v.sale_id)
      throw new CloudReview(
        "Only confirmed sales in the approved branch can post",
      );
    const invoice = await one(db, "sale_entries", {
      id: v.sale_id,
      business_group_id: group.id,
    });
    const receipts = await rows(db, "sales_receipts", { visit_id: v.id });
    if (receipts.some((r) => r.mode === "Return credit"))
      throw new CloudReview(
        "Return-credit allocation needs explicit Zoho invoice reconciliation",
      );
    await identity("customer", v.customer_id);
    for (const l of v.document.document.lines) await identity("product", l.pid);
    const voucher = saleVoucher(v as any, invoice.invoice_number, identities);
    await validateVoucher(voucher, true);
    return {
      v,
      invoice,
      voucher,
      plan: documentPlan("sale", voucher, mappings, invoice.id),
    };
  };
  const purchase = async (id: string) => {
    const p = await one(db, "purchase_entries", {
      id,
      business_group_id: group.id,
      company_entity_id: job.company_entity_id,
    });
    await identity("supplier", p.supplier_id);
    const lines = await rows(db, "purchase_line_items", {
      purchase_entry_id: p.id,
    });
    for (const l of lines) await identity("product", l.product_id);
    const voucher = postedPurchaseVoucher(p as any, lines as any, identities);
    await validateVoucher(voucher, false);
    return {
      p,
      voucher,
      plan: documentPlan("purchase", voucher, mappings, p.id),
    };
  };
  const original = async (plan: CloudPlan) => {
    const link = await db
      .from("accounting_entity_links")
      .select("*")
      .eq("connection_id", job.connection_id)
      .eq("business_id", job.business_id)
      .eq("local_entity_type", plan.localType!)
      .eq("local_entity_id", plan.localId!)
      .maybeSingle();
    if (link.error)
      throw new CloudReview("The original Zoho invoice link is unavailable");
    if (!link.data?.remote_entity_id)
      throw new CloudWait(
        "Waiting for the original invoice to be verified in Zoho",
      );
    const result = await api.get(`${plan.path}/${link.data.remote_entity_id}`);
    verifyRemote(
      {
        ...plan,
        expected: {
          ...plan.expected,
          reference: link.data.remote_reference ?? plan.expected.reference,
        },
      },
      result[plan.objectKey] || {},
    );
    if (["draft", "void", "cancelled"].includes(result[plan.objectKey]?.status))
      throw new CloudReview("The original Zoho document is not posted");
    return String(link.data.remote_entity_id);
  };
  if (job.kind === "sale") {
    const { v, plan } = await sale(job.record_id);
    if (
      !isDeepStrictEqual(v.document, job.snapshot.document) ||
      Number(v.total) !== Number(job.snapshot.total) ||
      v.customer_id !== job.snapshot.customer_id
    )
      throw new CloudReview("The sale changed after its accounting capture");
    return [plan];
  }
  if (job.kind === "purchase") {
    const { p, plan } = await purchase(job.record_id);
    if (!isDeepStrictEqual(p.raw_ocr_payload?.voucher_document, job.snapshot))
      throw new CloudReview("The posted purchase changed after capture");
    return [plan];
  }
  const captured = job.snapshot.record || job.snapshot.resolution;
  if (!captured) throw new CloudReview("The financial capture is unavailable");
  if (["receipt", "refund", "sales_return"].includes(job.kind)) {
    const { v, invoice, voucher, plan } = await sale(captured.visit_id);
    const invoiceId = await original(plan);
    if (job.kind === "sales_return") {
      const r = await one(db, "sales_return_resolutions", {
        visit_id: v.id,
        return_id: job.record_id,
      });
      for (const k of [
        "return_id",
        "visit_id",
        "line_id",
        "event_id",
        "quantity",
        "amount",
        "outcome",
      ])
        if (r[k] !== captured[k])
          throw new CloudReview("The sales return changed after capture");
      const ret = await one(db, "sales_returns", {
        id: r.return_id,
        sale_id: invoice.id,
        business_group_id: group.id,
      });
      if (
        ret.status !== "posted" ||
        Number(ret.quantity) !== Number(r.quantity) ||
        Number(ret.refund_amount) !== Number(r.amount)
      )
        throw new CloudReview("The canonical return credit differs");
      const i = v.document.document.lines.findIndex(
        (l: any) => l.id === r.line_id,
      );
      if (i < 0 || ret.product_id !== v.document.document.lines[i].pid)
        throw new CloudReview(
          "The returned line differs from the original invoice",
        );
      const credit = documentPlan(
        "sales_return",
        returnVoucher(
          voucher,
          voucher.lines[i],
          Number(r.quantity),
          Number(r.amount),
          job.record_id,
          job.snapshot.date,
          true,
        ),
        mappings,
        job.record_id,
      );
      const originalInvoice = (await api.get(`/invoices/${invoiceId}`)).invoice;
      const issued = voucher.lines[i],
        issuedTax = plan.expected.lines![i].tax_id;
      const candidates = (originalInvoice?.line_items || []).filter(
        (l: any) =>
          l.item_id === issued.itemName &&
          Number(l.quantity) === issued.quantity &&
          Math.abs(Number(l.rate) - issued.rate) < 0.000001 &&
          String(l.tax_id || "") === issuedTax,
      );
      if (
        candidates.length !== 1 ||
        !/^\d+$/.test(String(candidates[0].line_item_id || ""))
      )
        throw new CloudReview(
          "The original Zoho invoice line needs an exact return allocation",
        );
      const allocation = {
        invoice_id: invoiceId,
        invoice_item_id: String(candidates[0].line_item_id),
      };
      Object.assign(
        (credit.body.line_items as Record<string, unknown>[])[0],
        allocation,
      );
      Object.assign(credit.expected.lines![0], allocation);
      return [credit];
    }
    const r = await one(db, "sales_receipts", {
      id: job.record_id,
      visit_id: v.id,
    });
    for (const k of ["id", "visit_id", "event_id", "amount", "mode"])
      if (r[k] !== captured[k])
        throw new CloudReview("The payment changed after capture");
    if (r.status !== "staff_recorded")
      throw new CloudReview(
        "An imported or amended payment must not be exported again",
      );
    if (job.kind === "receipt") await validatePayment(r.mode);
    if (job.kind === "receipt")
      return [
        settlementPlan(
          "receipt",
          {
            id: r.id,
            party: voucher.party.name,
            document: invoiceId,
            date: job.snapshot.date,
            mode: r.mode,
            amount: Number(r.amount),
          },
          mappings,
        ),
      ];
    if (!job.snapshot.mode)
      throw new CloudReview("Review the original refund method");
    await validatePayment(job.snapshot.mode);
    const credits = await rows(db, "sales_return_resolutions", {
      visit_id: v.id,
      event_id: r.event_id,
    });
    if (
      !credits.length ||
      Math.abs(
        credits.reduce((n, c) => n + Number(c.amount), 0) - Number(r.amount),
      ) > 0.01
    )
      throw new CloudReview(
        "The refund needs an exact allocation to its original return credits",
      );
    const plans: CloudPlan[] = [];
    for (const credit of credits) {
      const linked = await db
        .from("accounting_entity_links")
        .select("remote_entity_id")
        .eq("business_id", job.business_id)
        .eq("connection_id", job.connection_id)
        .eq("local_entity_type", "sales_return")
        .eq("local_entity_id", credit.return_id)
        .maybeSingle();
      if (linked.error)
        throw new CloudReview("Credit note link is unavailable");
      if (!linked.data)
        throw new CloudWait("Waiting for the original return credit note");
      const remote = (
        await api.get(`/creditnotes/${linked.data.remote_entity_id}`)
      ).creditnote;
      if (
        !remote ||
        remote.customer_id !== voucher.party.name ||
        Math.abs(Number(remote.total) - Number(credit.amount)) > 0.01
      )
        throw new CloudReview("The original refund credit note differs");
      plans.push(
        refundPlan(
          {
            id: r.id,
            creditId: linked.data.remote_entity_id,
            returnId: credit.return_id,
            date: job.snapshot.date,
            mode: job.snapshot.mode,
            amount: Number(credit.amount),
          },
          mappings,
        ),
      );
    }
    return plans;
  }
  const record = await one(
    db,
    job.kind === "supplier_payment" ? "purchase_payments" : "purchase_returns",
    {
      id: job.record_id,
      ...(job.kind === "supplier_payment"
        ? { business_id: job.business_id }
        : { purchase_entry_id: captured.purchase_entry_id }),
    },
  );
  for (const k of job.kind === "supplier_payment"
    ? [
        "id",
        "purchase_id",
        "supplier_id",
        "company_entity_id",
        "amount",
        "mode",
        "accounting_date",
      ]
    : [
        "id",
        "purchase_entry_id",
        "supplier_id",
        "product_id",
        "quantity",
        "total_amount",
        "status",
      ])
    if (record[k] !== captured[k])
      throw new CloudReview("The supplier transaction changed after capture");
  const { p, voucher, plan } = await purchase(
    record.purchase_id || record.purchase_entry_id,
  );
  const billId = await original(plan);
  if (record.supplier_id !== p.supplier_id)
    throw new CloudReview("The supplier differs from the original bill");
  if (job.kind === "supplier_payment") await validatePayment(record.mode);
  if (job.kind === "supplier_payment")
    return [
      settlementPlan(
        "supplier_payment",
        {
          id: record.id,
          party: voucher.party.name,
          document: billId,
          date: record.accounting_date,
          mode: record.mode,
          amount: Number(record.amount),
        },
        mappings,
      ),
    ];
  if (record.status !== "posted")
    throw new CloudReview("Only posted purchase returns can export");
  const indices = p.raw_ocr_payload.voucher_document.lines
    .map((l: any, i: number) => (l.pid === record.product_id ? i : -1))
    .filter((i: number) => i >= 0);
  if (indices.length !== 1)
    throw new CloudReview(
      "Review the return allocation across repeated purchase lines",
    );
  const credit = documentPlan(
    "purchase_return",
    returnVoucher(
      voucher,
      voucher.lines[indices[0]],
      Number(record.quantity),
      Number(record.total_amount),
      record.id,
      job.snapshot.date,
      false,
    ),
    mappings,
    record.id,
  );
  credit.query = { bill_id: billId };
  return [credit];
}
