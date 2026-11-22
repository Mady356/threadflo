import { xmlEscape, tallyVoucherRemoteId } from "../erp/tally";
import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { CloudReview } from "../zoho/types";
export type AdvanceApplication = {
  id: string;
  side: "customer" | "supplier";
  amountMinor: number;
  date: string;
  party: string;
  sourceReference: string;
  targetReference: string;
  paymentId?: string;
  targetId?: string;
};
/** Bill reallocation only. Two equal/opposite party entries, zero cash/bank and no stock. */
export function buildAdvanceAllocationXml(
  a: AdvanceApplication,
  company: string,
) {
  if (
    !Number.isSafeInteger(a.amountMinor) ||
    a.amountMinor <= 0 ||
    !a.sourceReference ||
    !a.targetReference ||
    a.sourceReference === a.targetReference ||
    !a.party ||
    !/^\d{4}-\d{2}-\d{2}$/.test(a.date)
  )
    throw Error(
      "An advance requires its original reference, exact new bill and positive allocation",
    );
  const x = xmlEscape,
    amount = (a.amountMinor / 100).toFixed(2),
    sign = a.side === "customer" ? 1 : -1;
  const entry = (reference: string, direction: number) =>
    `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${x(a.party)}</LEDGERNAME><ISDEEMEDPOSITIVE>${direction < 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>${direction < 0 ? "-" : ""}${amount}</AMOUNT><BILLALLOCATIONS.LIST><NAME>${x(reference)}</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>${direction < 0 ? "-" : ""}${amount}</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>`;
  return `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${x(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="${x(tallyVoucherRemoteId(a.id))}" VCHTYPE="Journal" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${a.date.replace(/-/g, "")}</DATE><VOUCHERTYPENAME>Journal</VOUCHERTYPENAME><VOUCHERNUMBER>ADV-${x(a.id)}</VOUCHERNUMBER><PARTYLEDGERNAME>${x(a.party)}</PARTYLEDGERNAME><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE><NARRATION>Allocate existing advance to new bill; no new money received</NARRATION>${entry(a.sourceReference, -sign)}${entry(a.targetReference, sign)}</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}
export type AdvanceStore = {
  read(): Promise<{ baselineMinor: number | null; submitting: boolean }>;
  baseline(minor: number): Promise<void>;
  begin(): Promise<boolean>;
  complete(evidence: Record<string, unknown>): Promise<void>;
};
/** Read exact existing-payment allocations first. An uncertain application is NEVER blindly resent. */
export async function executeZohoAdvance(
  api: ZohoApi,
  store: AdvanceStore,
  a: AdvanceApplication,
) {
  if (
    !/^\d+$/.test(a.paymentId || "") ||
    !/^\d+$/.test(a.targetId || "") ||
    !Number.isSafeInteger(a.amountMinor) ||
    a.amountMinor <= 0
  )
    throw Error(
      "Original native Zoho advance and target invoice IDs are required",
    );
  const sales = a.side === "customer",
    path = `/${sales ? "invoices" : "bills"}/${a.targetId}`,
    key = sales ? "payments" : "bill_payments";
  const read = async () => {
    const body = await api.get(`${path}/payments`),
      entries = body[key] ?? body.payments;
    if (!Array.isArray(entries))
      throw new CloudReview(
        "Zoho advance allocation readback is unavailable",
        true,
      );
    const rows = entries.filter((r) => String(r.payment_id) === a.paymentId);
    if (rows.length > 1)
      throw new CloudReview(
        "Zoho returned ambiguous allocations for this advance",
        true,
      );
    if (
      rows.some((r) => !Number.isFinite(Number(r.amount_applied ?? r.amount)))
    )
      throw new CloudReview("Zoho allocation amount is unavailable", true);
    return rows.reduce(
      (n, r) => n + Math.round(Number(r.amount_applied ?? r.amount) * 100),
      0,
    );
  };
  let current = await read(),
    state = await store.read();
  if (state.baselineMinor === null) {
    await store.baseline(current);
    state = await store.read();
  }
  if (state.baselineMinor === null)
    throw Error("The original allocation baseline could not be retained");
  const expected = state.baselineMinor + a.amountMinor;
  if (state.submitting && current === expected) {
    await store.complete({
      paymentId: a.paymentId,
      targetId: a.targetId,
      appliedMinor: current,
      baselineMinor: state.baselineMinor,
    });
    return;
  }
  if (state.submitting)
    throw new CloudReview(
      "The earlier advance allocation is uncertain or differs from readback. No second request was sent.",
      true,
    );
  if (current !== state.baselineMinor)
    throw new CloudReview("Zoho advance allocation changed before submission");
  if (!(await store.begin()))
    throw new CloudReview(
      "Another worker already started this advance allocation",
      true,
    );
  try {
    await api.post(
      `${path}/credits`,
      sales
        ? {
            invoice_payments: [
              { payment_id: a.paymentId, amount_applied: a.amountMinor / 100 },
            ],
            apply_creditnotes: [],
          }
        : {
            bill_payments: [
              { payment_id: a.paymentId, amount_applied: a.amountMinor / 100 },
            ],
            apply_vendor_credits: [],
          },
    );
  } catch {
    throw new CloudReview(
      "Zoho may have applied the original advance. Verify the allocation before retrying.",
      true,
    );
  }
  current = await read();
  if (current !== expected)
    throw new CloudReview(
      "The applied advance amount differs from exact readback",
      true,
    );
  await store.complete({
    paymentId: a.paymentId,
    targetId: a.targetId,
    appliedMinor: current,
    baselineMinor: state.baselineMinor,
  });
}
