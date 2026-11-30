import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { BridgeContext, ErpConnectionRow } from "../types";
import type { ConnectorPlan, ErpReturn } from "../erp/connector";
import { connectorFor } from "../service";
import { xmlEscape, tallyVoucherRemoteId } from "../erp/tally";
import { migrationRpc } from "./service";
import {
  allocateReturn,
  tallyReturnBasis,
  zohoReturnBasis,
  type ReturnBasis,
} from "./return-source";
import { mapped, type ZohoMappings } from "../zoho/plans";
import {
  CloudReview,
  type CloudPlan,
  type CloudOperationStore,
} from "../zoho/types";
import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { evidenceHash } from "./history";
type DB = ReturnType<typeof createSupabaseAdminClient>;
export type CorrectionPlan = {
  sourceHash: string;
  quantity: number;
  productId: string;
  partySourceId: string;
  partyName: string;
  billReference: string;
  side: "receivable" | "payable";
  basis: ReturnBasis;
  expectedAppliedMinor: number;
  credit: ReturnType<typeof allocateReturn>;
  accountingOnly: boolean;
};
export async function prepareHistoricalCorrection(
  ctx: BridgeContext,
  input: Record<string, any>,
  db = createSupabaseAdminClient(),
): Promise<CorrectionPlan> {
  if (!ctx.canManage || !ctx.userId) throw Error("Owner or admin required");
  const b = await db
    .from("bridge_opening_bill_balances")
    .select("*")
    .eq("business_id", ctx.businessId)
    .eq("line_id", input.lineId)
    .single();
  if (b.error) throw Error("Choose a verified original bill");
  const [doc, company, opening] = await Promise.all([
    db
      .from("bridge_history_documents")
      .select("*")
      .eq("business_id", ctx.businessId)
      .eq("company_id", b.data.company_id)
      .eq("id", b.data.document_id)
      .single(),
    db
      .from("bridge_migration_companies")
      .select("*")
      .eq("business_id", ctx.businessId)
      .eq("id", b.data.company_id)
      .single(),
    db
      .from("bridge_opening_lines")
      .select("review_id")
      .eq("business_id", ctx.businessId)
      .eq("id", input.lineId)
      .single(),
  ]);
  if (
    doc.error ||
    company.error ||
    opening.error ||
    doc.data.review_state !== "reference"
  )
    throw Error("The original source evidence requires reconciliation");
  const review = await db
    .from("bridge_opening_reviews")
    .select("company_entity_id,status")
    .eq("business_id", ctx.businessId)
    .eq("id", opening.data.review_id)
    .single();
  if (review.error || review.data.status !== "active")
    throw Error("Approve the current opening position first");
  if (input.kind !== "amount_credit" && input.condition !== "saleable")
    throw Error(
      "Review the actual returned goods condition first. Held, damaged or ownership-uncertain returns require a supported owner resolution; nothing was recorded.",
    );
  const index = Number(input.lineIndex);
  if (!Number.isSafeInteger(index) || index < 0)
    throw Error("Choose the original source line");
  let basis: ReturnBasis;
  if (company.data.provider === "tally") {
    const mappings = await db
      .from("erp_mappings")
      .select("kind,local_key,remote_value")
      .eq("business_id", ctx.businessId)
      .eq("connection_id", company.data.connection_id);
    if (mappings.error) throw Error("Source tax mappings unavailable");
    const prefix = b.data.side === "receivable" ? "output" : "input",
      ledger = (key: string) =>
        mappings.data.find(
          (r) => r.kind === "gst_ledger" && r.local_key === key,
        )?.remote_value;
    basis = tallyReturnBasis(doc.data.record.payload, index, {
      cgst: ledger(`${prefix}_cgst`),
      sgst: ledger(`${prefix}_sgst`),
      igst: ledger(`${prefix}_igst`),
      roundOff: ledger("round_off"),
    });
    const sources = await db
      .from("bridge_history_documents")
      .select("source_id")
      .eq("business_id", ctx.businessId)
      .eq("company_id", company.data.id)
      .eq("dataset", "items")
      .eq(
        basis.itemSourceId ? "source_id" : "name",
        basis.itemSourceId || basis.itemName,
      )
      .limit(2);
    if (sources.error || sources.data.length !== 1)
      throw Error(
        "Review the exact original stock-item identity before returning",
      );
    const mapping = await db
      .from("bridge_shop_links")
      .select("canonical_id")
      .eq("business_id", ctx.businessId)
      .eq("company_guid", company.data.native_company_id)
      .eq("dataset", "items")
      .eq("source_id", sources.data[0].source_id)
      .eq("canonical_kind", "product")
      .eq("canonical_id", input.productId)
      .maybeSingle();
    if (mapping.error || !mapping.data)
      throw Error(
        "Link the reviewed existing Item Master to this source item first",
      );
  } else {
    basis = zohoReturnBasis(doc.data.record.payload, index);
    const mapping = await db
      .from("accounting_entity_links")
      .select("local_entity_id")
      .eq("business_id", ctx.businessId)
      .eq("connection_id", company.data.connection_id)
      .eq("local_entity_type", "item")
      .eq("remote_entity_id", basis.itemSourceId!)
      .eq("local_entity_id", input.productId)
      .eq("sync_status", "synced")
      .maybeSingle();
    if (mapping.error || !mapping.data)
      throw Error(
        "Review the exact original Zoho item mapping before returning",
      );
  }
  if (
    input.pastReturnsVerified !== true ||
    Number(input.preCutoverReturned) !== 0
  )
    throw Error(
      "Verify pre-cutover returns. Nonzero earlier return/tax allocations need explicit source reconciliation before this supported path.",
    );
  const prior = await db
    .from("bridge_historical_corrections")
    .select("quantity,snapshot")
    .eq("business_id", ctx.businessId)
    .eq("company_id", company.data.id)
    .eq("document_id", doc.data.id)
    .eq("line_key", basis.lineKey)
    .limit(10000);
  if (prior.error || prior.data.length === 10000)
    throw Error(
      "Original return history is unavailable or exceeds the safe read limit",
    );
  const already = prior.data.reduce((n, p) => n + Number(p.quantity), 0),
    previousCredit = prior.data.reduce(
      (n, p) => n + Number(p.snapshot.credit.taxableMinor),
      0,
    ),
    accountingOnly = input.kind === "amount_credit";
  let credit: ReturnType<typeof allocateReturn>;
  if (accountingOnly) {
    const base = Number(input.taxableCreditMinor);
    if (!Number.isSafeInteger(base) || base <= 0)
      throw Error("Enter the reviewed taxable amount correction");
    const proportional = (n: number | null) =>
        n === null ? null : Math.round((n * base) / basis.taxableMinor),
      tax = proportional(basis.taxMinor)!;
    credit = {
      quantity: 0,
      taxableMinor: base,
      taxMinor: tax,
      totalMinor: base + tax,
      cgstMinor: proportional(basis.cgstMinor),
      sgstMinor: proportional(basis.sgstMinor),
      igstMinor: proportional(basis.igstMinor),
    };
  } else credit = allocateReturn(basis, Number(input.quantity), already);
  if (previousCredit + credit.taxableMinor > basis.taxableMinor)
    throw Error(
      "Earlier financial credits require a reviewed remaining credit allocation; no duplicate credit was recorded",
    );
  return {
    sourceHash: doc.data.content_hash,
    quantity: credit.quantity,
    productId: input.productId,
    partySourceId: b.data.party_source_id,
    partyName: b.data.party_name,
    billReference: b.data.bill_reference,
    side: b.data.side,
    basis,
    credit,
    accountingOnly,
    expectedAppliedMinor: Math.min(
      Number(b.data.verified_due_minor),
      credit.totalMinor,
    ),
  };
}
export async function recordHistoricalCorrection(
  ctx: BridgeContext,
  input: Record<string, any>,
  db = createSupabaseAdminClient(),
) {
  if (!ctx.canManage || !ctx.userId || input.confirm !== true)
    throw Error("Confirm the actual source-linked return or adjustment");
  const request = { ...input };
  delete request.action;
  delete request.confirm;
  const existing = await db
    .from("bridge_historical_events")
    .select("id,request,status")
    .eq("business_id", ctx.businessId)
    .eq("id", input.eventId)
    .maybeSingle();
  if (existing.error) throw Error("Correction identity could not be verified");
  if (existing.data) {
    if (evidenceHash(existing.data.request) !== evidenceHash(request))
      throw Error(
        "This correction identity was already used with different facts",
      );
    return {
      id: existing.data.id,
      status: existing.data.status,
      replayed: true,
    };
  }
  const plan = await prepareHistoricalCorrection(ctx, input, db);
  return migrationRpc(db, "bridge_record_historical_correction", {
    p_business: ctx.businessId,
    p_actor: ctx.userId,
    p_event: input.eventId,
    p_request: request,
    p_plan: plan,
  });
}
export function correctionVoucher(
  id: string,
  date: string,
  p: CorrectionPlan,
): ErpReturn {
  if (
    p.credit.cgstMinor === null ||
    p.credit.sgstMinor === null ||
    p.credit.igstMinor === null
  )
    throw Error("Original Tally tax component allocation is unavailable");
  const sales = p.side === "receivable",
    q = p.quantity || 1;
  return {
    localId: id,
    number: `${sales ? "CN" : "DN"}-${id}`,
    date,
    kind: sales ? "sales_return" : "purchase_return",
    party: { name: p.partyName },
    againstNumber: p.billReference,
    preserveSourceTax: true,
    lines: [
      {
        itemName: p.basis.itemName,
        hsn: p.basis.hsn,
        quantity: q,
        unit: p.basis.unit,
        rate: p.credit.taxableMinor / 100 / q,
        taxable: p.credit.taxableMinor / 100,
        gstPercent: p.basis.gstRate,
        gstTaxability: p.basis.taxability,
      },
    ],
    cgst: p.credit.cgstMinor / 100,
    sgst: p.credit.sgstMinor / 100,
    igst: p.credit.igstMinor / 100,
    roundOff:
      (p.credit.taxMinor -
        p.credit.cgstMinor -
        p.credit.sgstMinor -
        p.credit.igstMinor) /
      100,
    total: p.credit.totalMinor / 100,
  };
}
export async function tallyCorrectionPlan(
  c: ErpConnectionRow,
  id: string,
  date: string,
  p: CorrectionPlan,
  db: DB,
) {
  const connector = await connectorFor(c);
  if (!connector) throw Error("Tally connector unavailable");
  const maps = await db
    .from("erp_mappings")
    .select("kind,local_key,remote_value")
    .eq("business_id", c.business_id)
    .eq("connection_id", c.id);
  if (maps.error) throw Error("Return account mappings unavailable");
  const sales = p.side === "receivable",
    v = correctionVoucher(id, date, p),
    lookup = (kind: string, key: string) => {
      const rows = maps.data.filter(
        (r) => r.kind === kind && r.local_key === key && r.remote_value?.trim(),
      );
      if (rows.length !== 1)
        throw Error(
          `Review the exact ${key} account before posting a source credit`,
        );
      return rows[0].remote_value;
    };
  const account = lookup(sales ? "sales_ledger" : "purchase_ledger", "default"),
    prefix = sales ? "output" : "input";
  const taxes = {
    cgst: v.cgst ? lookup("gst_ledger", `${prefix}_cgst`) : "",
    sgst: v.sgst ? lookup("gst_ledger", `${prefix}_sgst`) : "",
    igst: v.igst ? lookup("gst_ledger", `${prefix}_igst`) : "",
    round: v.roundOff ? lookup("gst_ledger", "round_off") : "",
  };
  if (!p.accountingOnly) return connector.createReturn(v);
  const x = xmlEscape,
    sign = sales ? -1 : 1,
    entry = (ledger: string, n: number, bill = false) =>
      !n
        ? ""
        : `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${x(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${n < 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>${bill ? "Yes" : "No"}</ISPARTYLEDGER><AMOUNT>${n.toFixed(2)}</AMOUNT>${bill ? `<BILLALLOCATIONS.LIST><NAME>${x(p.billReference)}</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>${n.toFixed(2)}</AMOUNT></BILLALLOCATIONS.LIST>` : ""}</ALLLEDGERENTRIES.LIST>`;
  const kind = sales ? "Credit Note" : "Debit Note",
    body = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${x(String(c.config.company))}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE><VOUCHER REMOTEID="${x(tallyVoucherRemoteId(id))}" VCHTYPE="${kind}" ACTION="Create"><DATE>${date.replace(/-/g, "")}</DATE><VOUCHERTYPENAME>${kind}</VOUCHERTYPENAME><VOUCHERNUMBER>${x(v.number)}</VOUCHERNUMBER><PARTYLEDGERNAME>${x(p.partyName)}</PARTYLEDGERNAME><ISINVOICE>No</ISINVOICE>${entry(p.partyName, -sign * v.total, true)}${entry(account, (sign * p.credit.taxableMinor) / 100)}${entry(taxes.cgst, sign * v.cgst)}${entry(taxes.sgst, sign * v.sgst)}${entry(taxes.igst, sign * v.igst)}${entry(taxes.round, sign * v.roundOff)}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  return {
    operation: "create_return",
    category: "erp",
    direction: "push",
    idempotent: false,
    title: "Amount correction against historical original",
    instruction: { ...connector.createReturn(v).instruction, body },
  } as ConnectorPlan;
}
export function zohoCorrectionPlan(
  id: string,
  date: string,
  p: CorrectionPlan,
  m: ZohoMappings,
  originalId: string,
): CloudPlan {
  const sales = p.side === "receivable",
    account = mapped(m, "account", sales ? "sales" : "purchases"),
    ref = `THREADFLO-HIST-CORR-${id}`,
    q = p.quantity || 1;
  if (
    !/^\d+$/.test(originalId) ||
    !p.basis.nativeTaxId ||
    !p.basis.itemSourceId
  )
    throw Error("Original Zoho invoice line and tax identity are unavailable");
  const line: Record<string, any> = {
    quantity: q,
    rate: p.credit.taxableMinor / 100 / q,
    account_id: account,
    tax_id: p.basis.nativeTaxId,
    hsn_or_sac: p.basis.hsn,
    description: p.accountingOnly
      ? `Amount correction of ${p.basis.invoiceNumber}`
      : p.basis.itemName,
  };
  if (!p.accountingOnly) {
    line.item_id = p.basis.itemSourceId;
    line.unit = p.basis.unit;
    if (sales) {
      line.invoice_id = originalId;
      line.invoice_item_id = p.basis.nativeLineId;
    }
  }
  return {
    key: `correction:${id}`,
    path: sales ? "/creditnotes" : "/vendorcredits",
    listKey: sales ? "creditnotes" : "vendorcredits",
    objectKey: sales ? "creditnote" : "vendor_credit",
    idKey: sales ? "creditnote_id" : "vendor_credit_id",
    body: {
      [sales ? "customer_id" : "vendor_id"]: p.partySourceId,
      date,
      reference_number: ref,
      is_inclusive_tax: false,
      line_items: [line],
      ...(sales ? { is_draft: true } : {}),
    },
    query: sales ? undefined : { bill_id: originalId },
    openStatus: "open",
    expected: {
      reference: ref,
      date,
      total: p.credit.totalMinor / 100,
      partyKey: sales ? "customer_id" : "vendor_id",
      partyId: p.partySourceId,
      lines: [
        {
          item_id: line.item_id || "",
          quantity: q,
          rate: line.rate,
          tax_id: line.tax_id,
          account_id: account,
          hsn_or_sac: p.basis.hsn,
          ...(!p.accountingOnly ? { unit: p.basis.unit } : {}),
          ...(!p.accountingOnly && sales
            ? { invoice_id: originalId, invoice_item_id: p.basis.nativeLineId! }
            : {}),
        },
      ],
    },
  };
}
/** Creating a credit is not proof it settled the original bill. Verify the exact allocation too. */
export async function applyZohoSourceCredit(
  api: ZohoApi,
  store: CloudOperationStore,
  id: string,
  p: CorrectionPlan,
  original: string,
  creditId: string,
) {
  const sales = p.side === "receivable",
    key = `correction:${id}:apply`,
    expected = p.expectedAppliedMinor;
  if (expected === 0) return;
  const read = async () => {
    const body = await api.get(
        sales ? `/invoices/${original}/creditsapplied` : `/bills/${original}`,
      ),
      rows = sales ? body.credits : body.bill?.vendor_credits;
    if (!Array.isArray(rows))
      throw new CloudReview(
        "Original credit allocation readback is unavailable",
        true,
      );
    const matches = rows.filter(
      (r) =>
        String(r[sales ? "creditnote_id" : "vendor_credit_id"]) === creditId,
    );
    if (matches.length > 1)
      throw new CloudReview("Ambiguous original credit allocation", true);
    return matches.length
      ? Math.round(Number(matches[0].amount_applied ?? matches[0].amount) * 100)
      : 0;
  };
  let applied = await read();
  const hash = evidenceHash({ original, creditId, expected });
  const prior = await store.read(key);
  if (prior && prior.request_hash !== hash)
    throw new CloudReview("The original credit allocation changed");
  if (applied === expected) {
    if (!prior && !(await store.begin(key, hash)))
      throw new CloudReview("Another worker owns the credit allocation", true);
    await store.complete(key, creditId, { original, appliedMinor: applied });
    return;
  }
  if (prior || applied !== 0)
    throw new CloudReview(
      "A prior credit application is uncertain or differs; no duplicate was sent",
      true,
    );
  if (!(await store.begin(key, hash)))
    throw new CloudReview("Credit application already started", true);
  try {
    await api.post(
      `/${sales ? "invoices" : "bills"}/${original}/credits`,
      sales
        ? {
            invoice_payments: [],
            apply_creditnotes: [
              { creditnote_id: creditId, amount_applied: expected / 100 },
            ],
          }
        : {
            bill_payments: [],
            apply_vendor_credits: [
              { vendor_credit_id: creditId, amount_applied: expected / 100 },
            ],
          },
    );
  } catch {
    throw new CloudReview(
      "Zoho may have applied the credit; verify the original allocation before retrying",
      true,
    );
  }
  applied = await read();
  if (applied !== expected)
    throw new CloudReview(
      "Credit allocation amount differs from the saved original bill allocation",
      true,
    );
  await store.complete(key, creditId, { original, appliedMinor: applied });
}
