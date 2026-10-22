import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isDeepStrictEqual } from "node:util";
import {
  calculate,
  number,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import {
  invoiceInterstate,
  validatePurchaseAction,
} from "@/lib/threadflo/purchase-invoice";
import { BridgeError, connectorFor, enqueuePlan } from "./service";
import { getBridgeStore } from "./store";
import { connectionScope } from "./connection-scope";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";
import type { ErpVoucher } from "./erp/connector";
import type { ApprovedIdentity } from "./sale-voucher";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cents = (v: unknown) => Math.round(Number(v) * 100);
type Purchase = {
  id: string;
  company_entity_id: string;
  supplier_id: string;
  invoice_number: string;
  invoice_date: string;
  subtotal: number;
  tax_total: number;
  total: number;
  status: string;
  raw_ocr_payload: { voucher_document?: VoucherDocument } | null;
};
type Line = {
  product_id: string;
  quantity: number;
  unit: string;
  rate: number;
  gst_rate: number;
  line_total: number;
};

/** Saved canonical rows and their immutable posted document must agree. No UI
 * amounts, fuzzy identity matching, stock receipt, or operational reposting. */
export function postedPurchaseVoucher(
  p: Purchase,
  rows: Line[],
  identities: ApprovedIdentity[],
): ErpVoucher {
  const doc = p.raw_ocr_payload?.voucher_document;
  if (
    p.status !== "confirmed" ||
    !doc?.confirmed ||
    doc.form !== "pe" ||
    doc.h.purchase_stage !== "posted" ||
    doc.recordId !== p.id ||
    doc.h.company_entity_id !== p.company_entity_id ||
    doc.h.party !== p.supplier_id ||
    doc.h.date !== p.invoice_date ||
    doc.h.bill_no !== p.invoice_number
  )
    throw Error("The saved posted purchase needs review before Tally export.");
  validatePurchaseAction(doc, "post");
  const totals = calculate(doc, invoiceInterstate(doc));
  if (
    doc.h.reverse ||
    totals.tcs ||
    totals.tds ||
    totals.charges ||
    totals.overallDiscount ||
    !rows.length ||
    rows.length !== totals.lines.length ||
    cents(totals.net) !== cents(p.total) ||
    cents(totals.taxable) !== cents(p.subtotal) ||
    cents(totals.cgst + totals.sgst + totals.igst) !== cents(p.tax_total)
  )
    throw Error(
      "Purchase totals, charges or tax treatment need accounting review.",
    );
  const identity = (kind: string, id: string) => {
    const matched = identities.filter(
      (r) =>
        r.kind === kind && r.decision === "linked" && r.canonical_id === id,
    );
    if (matched.length !== 1)
      throw Error(`Exactly one approved ${kind} mapping is required.`);
    return matched[0].evidence;
  };
  const remaining = [...rows];
  const lines = totals.lines.map((line) => {
    const index = remaining.findIndex(
      (r) =>
        r.product_id === line.pid &&
        number(r.quantity) === number(line.qty) &&
        r.unit === line.unit &&
        cents(r.rate) === cents(line.rate) &&
        number(r.gst_rate) === number(line.gst) &&
        cents(r.line_total) === cents(line.amount),
    );
    if (index < 0 || number(line.disc) || number(line.qty) <= 0)
      throw Error(
        "Saved purchase lines changed. Review the canonical invoice before export.",
      );
    remaining.splice(index, 1);
    const product = identity("product", String(line.pid));
    if (!product.unit || product.unit !== line.unit)
      throw Error("Product units need an exact approved match.");
    return {
      itemName: product.name,
      quantity: number(line.qty),
      unit: product.unit,
      rate: line.taxable / number(line.qty),
      taxable: cents(line.taxable) / 100,
      gstPercent: number(line.gst),
      hsn: String(line.hsn || ""),
    };
  });
  const supplier = identity("supplier", p.supplier_id);
  return {
    localId: p.id,
    number: p.invoice_number,
    reference: p.invoice_number,
    date: p.invoice_date,
    party: { name: supplier.name, ledgerName: supplier.name },
    lines,
    cgst: cents(totals.cgst) / 100,
    sgst: cents(totals.sgst) / 100,
    igst: cents(totals.igst) / 100,
    roundOff: cents(totals.round) / 100,
    total: Number(p.total),
  };
}

/** Two phases: a fresh company-fenced read, then explicit export of that same
 * posted purchase. A persistent job identity prevents repeat clicks/resends. */
export async function purchaseExport(
  ctx: BridgeContext,
  input: {
    purchaseId: unknown;
    connectionId?: unknown;
    checkJobId?: unknown;
    confirm?: unknown;
  },
  db = createSupabaseAdminClient(),
  authority?: { automatic: true; snapshot: unknown },
) {
  if (!ctx.canManage || !["owner", "admin"].includes(ctx.role || ""))
    throw new BridgeError("An owner or admin must approve Tally exports.", 403);
  const id = String(input.purchaseId || "");
  if (!uuid.test(id)) throw new BridgeError("Choose a posted purchase.");
  const s = getBridgeStore();
  const group = await db
    .from("business_groups")
    .select("id")
    .eq("auth_business_id", ctx.businessId)
    .single();
  if (group.error)
    throw new BridgeError("Could not verify the purchase business.", 503);
  const purchase = await db
    .from("purchase_entries")
    .select("*")
    .eq("id", id)
    .eq("business_group_id", group.data.id)
    .single();
  if (purchase.error || !purchase.data)
    throw new BridgeError("Posted purchase not found in this business.", 404);
  const p = purchase.data as Purchase;
  const connections = await s.select<ErpConnectionRow>("erp_connections", {
    business_id: ctx.businessId,
    provider: "tally",
    disconnected_at: null,
  });
  const c = input.connectionId
    ? connections.find((c) => c.id === input.connectionId)
    : connections.length === 1
      ? connections[0]
      : undefined;
  if (!c || !c.device_id || !c.config.companyGuid)
    throw new BridgeError("Choose a verified Tally connection.", 409);
  const scope = connectionScope(c);
  const bindings = await db
    .from("bridge_automation")
    .select("company_entity_id,connection_scope,enabled,approved_by")
    .eq("business_id", ctx.businessId)
    .eq("connection_id", c.id)
    .single();
  const baseline = await db
    .from("bridge_reconciliation_baselines")
    .select("id")
    .eq("business_id", ctx.businessId)
    .eq("connection_id", c.id)
    .eq("connection_scope", scope)
    .maybeSingle();
  if (
    bindings.error ||
    bindings.data.company_entity_id !== p.company_entity_id ||
    bindings.data.connection_scope !== scope ||
    baseline.error ||
    !baseline.data
  )
    throw new BridgeError(
      "Complete Tally setup for this purchase's store first.",
      409,
    );
  const key = `purchase:${id}:${c.id}`;
  if (authority) {
    if (!bindings.data.enabled || bindings.data.approved_by !== ctx.userId)
      throw new BridgeError(
        "Automatic purchase export is paused.",
        409,
        "automation_paused",
      );
  }
  const [existing] = await s.select<SyncJobRow>("sync_jobs", {
    business_id: ctx.businessId,
    idempotency_key: key,
  });
  if (existing) {
    if (existing.connection_scope !== scope)
      throw new BridgeError(
        "The original export belongs to a different company scope. Review it before continuing.",
        409,
      );
    return {
      state: "export",
      jobId: existing.id,
      status: existing.status,
      error: existing.error_message,
      company: String(c.config.company),
    };
  }
  const [lines, identities] = await Promise.all([
    db
      .from("purchase_line_items")
      .select("product_id,quantity,unit,rate,gst_rate,line_total")
      .eq("purchase_entry_id", id),
    s.select<ApprovedIdentity>(
      "bridge_current_source_records",
      {
        business_id: ctx.businessId,
        connection_id: c.id,
        connection_scope: scope,
        decision: "linked",
      },
      { limit: 10000 },
    ),
  ]);
  if (lines.error)
    throw new BridgeError("Could not read canonical purchase lines.", 503);
  let voucher: ErpVoucher;
  try {
    voucher = postedPurchaseVoucher(p, lines.data || [], identities);
    // Late photo finalization may enrich the saved document. Only a change to
    // the accounting voucher blocks automatic export, never a harmless photo.
    if (
      authority &&
      !isDeepStrictEqual(
        voucher,
        postedPurchaseVoucher(
          {
            ...p,
            raw_ocr_payload: {
              voucher_document: authority.snapshot as VoucherDocument,
            },
          },
          lines.data || [],
          identities,
        ),
      )
    )
      throw Error(
        "The posted purchase changed after automatic export was queued. Review it before export.",
      );
  } catch (e) {
    throw new BridgeError(
      e instanceof Error ? e.message : "Purchase needs accounting review.",
      409,
    );
  }
  const mappings = await s.select<{
    kind: string;
    local_key: string;
    remote_value: string;
  }>("erp_mappings", { business_id: ctx.businessId, connection_id: c.id });
  const required = [
    ["purchase_ledger", "default"],
    ...(voucher.cgst ? [["gst_ledger", "input_cgst"]] : []),
    ...(voucher.sgst ? [["gst_ledger", "input_sgst"]] : []),
    ...(voucher.igst ? [["gst_ledger", "input_igst"]] : []),
  ];
  if (voucher.roundOff)
    throw new BridgeError(
      "Purchase rounding needs accounting review before export.",
      409,
    );
  if (
    required.some(
      ([kind, key]) =>
        !mappings.some(
          (m) =>
            m.kind === kind && m.local_key === key && m.remote_value.trim(),
        ),
    )
  )
    throw new BridgeError(
      "Choose the purchase account and input GST ledgers in Threadflo Bridge first.",
      409,
    );
  const connector = await connectorFor(c);
  if (!connector) throw new BridgeError("Tally connector unavailable.", 409);
  let check: SyncJobRow | undefined;
  if (input.checkJobId)
    [check] = await s.select<SyncJobRow>("sync_jobs", {
      business_id: ctx.businessId,
      id: String(input.checkJobId),
      connection_id: c.id,
      entity_type: "purchase_export_check",
      entity_id: id,
      connection_scope: scope,
    });
  if (!check) {
    if (input.confirm === true)
      throw new BridgeError("Check Tally before confirming export.", 409);
    const j = await enqueuePlan(ctx.businessId, c, connector.getPurchase(id), {
      requestedBy: ctx.userId,
      entityType: "purchase_export_check",
      entityId: id,
      maxAttempts: 1,
      idempotencyKey: authority
        ? `auto-purchase-check:${c.id}:${id}:${Math.floor(Date.now() / 90000)}`
        : undefined,
    });
    return {
      state: "check",
      checkJobId: j.id,
      status: j.status,
      company: String(c.config.company),
    };
  }
  if (check.status !== "completed")
    return {
      state: "check",
      checkJobId: check.id,
      status: check.status,
      error: check.error_message,
      company: String(c.config.company),
    };
  const expected = connector.getPurchase(id).instruction;
  const instruction = check.request as {
    body?: string;
    expectedCompanyGuid?: string;
  };
  if (
    check.operation !== "get_purchase" ||
    !check.is_idempotent ||
    check.direction !== "pull" ||
    !("body" in expected) ||
    instruction.body !== expected.body ||
    instruction.expectedCompanyGuid !== String(c.config.companyGuid)
  )
    throw new BridgeError(
      "Run a fresh purchase check using the verified Tally identity lookup.",
      409,
    );
  const matches = (
    check.result as { data?: { matchCount?: number; matches?: unknown[] } }
  )?.data;
  if (
    !matches ||
    !Array.isArray(matches.matches) ||
    matches.matchCount !== matches.matches.length
  )
    throw new BridgeError("Tally read-back could not be verified.", 409);
  if (matches.matchCount !== 0)
    return {
      state: "already_present",
      status: "review",
      company: String(c.config.company),
    };
  if (
    !check.completed_at ||
    Date.now() - Date.parse(check.completed_at) > 120000
  )
    throw new BridgeError(
      "The Tally check expired. Check again before export.",
      409,
    );
  const preview = {
    company: String(c.config.company),
    invoice: p.invoice_number,
    supplier: voucher.party.name,
    total: voucher.total,
    quantity: voucher.lines.reduce((n, l) => n + l.quantity, 0),
    checkJobId: check.id,
  };
  if (input.confirm !== true) return { state: "ready", ...preview };
  const job = await enqueuePlan(
    ctx.businessId,
    c,
    connector.createPurchase(voucher),
    {
      requestedBy: ctx.userId,
      entityType: authority ? "automatic_purchase" : "purchase",
      entityId: id,
      idempotencyKey: key,
      maxAttempts: authority ? 1 : undefined,
    },
  );
  return { state: "export", jobId: job.id, status: job.status, ...preview };
}
