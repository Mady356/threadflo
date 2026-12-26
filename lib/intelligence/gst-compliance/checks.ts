/**
 * Per-invoice checks. Every rate, threshold and band comes from the reviewed
 * code in lib/tax (perPieceRule, classificationIssue, saleSupplyState,
 * eInvoiceEligibility, eWayEligibility) or from the dated profile revisions and
 * explicit config in the snapshot. Nothing here is a remembered legal fact.
 */
import type { TaxProfile } from "@/lib/tax/classification";
import { classificationIssue } from "@/lib/tax/classification";
import { eInvoiceEligibility, eWayEligibility } from "@/lib/tax/compliance";
import { gstinState, perPieceRule, type GstLine } from "@/lib/tax/gst";
import { saleSupplyState } from "@/lib/tax/sales";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { divideHalfUp, gstinIssue } from "./gstin";
import type {
  CreditNoteRecord,
  Finding,
  GstComplianceSnapshot,
  ItemTaxProfileRevision,
  ObligationStatus,
  SalesInvoiceRecord,
} from "./types";

export type Draft = Omit<Finding, "fingerprint">;
const big = (n: number) => BigInt(Math.round(n));
export const lineTax = (l: Pick<GstLine, "cgst" | "sgst" | "utgst" | "igst">) =>
  l.cgst + l.sgst + l.utgst + l.igst;

/** Latest revision effective on the tax date and recorded by the time of issue (DB order: effective_from, created_at). */
export function governingProfile(
  revisions: ItemTaxProfileRevision[],
  itemMasterId: string,
  taxDate: string,
  issuedAt?: string,
): ItemTaxProfileRevision | undefined {
  return revisions
    .filter(
      (r) =>
        r.itemMasterId === itemMasterId &&
        r.effectiveFrom <= taxDate &&
        (!issuedAt || r.createdAt <= issuedAt),
    )
    .sort(
      (a, b) =>
        b.effectiveFrom.localeCompare(a.effectiveFrom) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id),
    )[0];
}

/** Rate (basis points) the reviewed profile gives for this line, or a reason it cannot. */
export function expectedRateBp(
  profile: TaxProfile,
  taxDate: string,
  taxablePaise: number,
  quantity: number,
  unit: string,
):
  | { rateBp: number; apparel: ReturnType<typeof perPieceRule> }
  | { issue: string } {
  const issue = classificationIssue(profile);
  if (issue) return { issue };
  if (profile.rule !== "apparel")
    return { rateBp: Math.round((profile.rate ?? 0) * 100), apparel: null };
  const rule = perPieceRule(profile.hsn, taxDate);
  if (!rule) return { issue: "No reviewed apparel schedule for this date." };
  if (
    !rule.units.includes(unit.toLowerCase()) ||
    !Number.isInteger(quantity) ||
    quantity <= 0
  )
    return { issue: "apparel_quantity_unclear" };
  const low = big(taxablePaise) <= BigInt(rule.threshold) * BigInt(quantity);
  return { rateBp: low ? rule.low : rule.high, apparel: rule };
}

export function requiredHsnDigits(s: GstComplianceSnapshot): {
  digits: number;
  known: boolean;
} {
  const fy =
    Number(s.period.from.slice(0, 4)) -
    (s.period.from.slice(5, 7) < "04" ? 1 : 0);
  // A recorded figure first, else the owner's answer that turnover never went above the limit.
  const answer = s.seller.registration?.turnover;
  const aato =
    s.seller.registration?.turnoverByYear?.[String(fy - 1)] ??
    (answer && !answer.above && answer.through >= fy - 1
      ? answer.crore
      : undefined);
  // docs/REVIEWED_GST.md (Rule 46 / Notification 78/2020): unknown AATO requires at least six digits.
  if (
    aato === undefined ||
    !Number.isFinite(aato) ||
    aato < 0 ||
    !s.config.hsnDigits
  )
    return { digits: 6, known: false };
  const c = s.config.hsnDigits;
  return {
    digits: aato > c.aatoAboveCrore ? c.digitsAbove : c.digitsAtOrBelow,
    known: true,
  };
}

export function checkInvoice(
  s: GstComplianceSnapshot,
  inv: SalesInvoiceRecord,
  hsnDigits: number,
): { findings: Draft[]; irn: ObligationStatus; eway: ObligationStatus } {
  const out: Draft[] = [];
  const subject = { kind: "invoice" as const, id: inv.id };
  const add = (
    code: Draft["code"],
    severity: Draft["severity"],
    message: string,
    evidence: string[] = [],
  ) =>
    out.push({
      code,
      severity,
      subject,
      message,
      evidence: [inv.id, ...evidence],
    });
  const t = inv.taxSnapshot;
  if (!t || t.version !== "gst-in-v1") {
    add(
      "tax_snapshot_missing",
      "blocking",
      "No saved gst-in-v1 tax snapshot; figures cannot be prepared from this invoice.",
    );
    return { findings: out, irn: "cannot_determine", eway: "cannot_determine" };
  }
  if (t.sellerGstin !== s.seller.gstin)
    add(
      "seller_gstin_invalid",
      "blocking",
      "Invoice seller GSTIN differs from the reviewed registration.",
    );
  // Buyer registration
  const buyerIssue = t.recipientGstin ? gstinIssue(t.recipientGstin) : null;
  if (buyerIssue)
    add(
      "buyer_gstin_invalid",
      "blocking",
      `Buyer GSTIN failed the ${buyerIssue} check.`,
    );
  else if (!t.recipientGstin && inv.buyerRegistration === "Registered")
    add(
      "buyer_gstin_invalid",
      "blocking",
      "Buyer is recorded as registered but the invoice has no GSTIN.",
    );
  // Place of supply (reviewed rule implemented by saleSupplyState)
  const sellerState = gstinState(s.seller.gstin);
  if (inv.supply.structure && inv.supply.structure !== "single") {
    add(
      "place_of_supply_review",
      "blocking",
      `Supply structure "${inv.supply.structure}" requires review.`,
    );
  } else {
    const expected = saleSupplyState({
      h: {
        supply_mode: inv.supply.mode ?? "",
        supply_state: inv.supply.deliveryState ?? "",
        recipient_gstin: t.recipientGstin,
        recipient_address: inv.supply.recipientAddressRecorded
          ? "recorded"
          : "",
        recipient_state: inv.supply.recipientState ?? "",
        seller_gstin: s.seller.gstin,
        date: inv.date,
      },
      lines: [],
    } as unknown as VoucherDocument);
    if (!expected)
      add(
        "place_of_supply_review",
        "blocking",
        "Recorded supply facts do not determine a place of supply.",
      );
    else if (expected !== t.placeOfSupply)
      add(
        "place_of_supply_mismatch",
        "blocking",
        `Place of supply ${t.placeOfSupply} differs from ${expected} derived from the recorded delivery facts.`,
      );
  }
  const interstate = t.placeOfSupply !== sellerState;
  const componentsWrong = t.lines.some((l) =>
    interstate ? l.cgst || l.sgst || l.utgst : l.igst,
  );
  if (t.interstate !== interstate || componentsWrong)
    add(
      "interstate_mismatch",
      "blocking",
      "Saved intra/inter-state treatment or tax components disagree with the place of supply.",
    );
  // Lines
  const byLine = new Map(inv.lines.map((l) => [l.lineId, l]));
  for (const line of t.lines) {
    const ev = [line.id];
    if (line.treatment !== "standard")
      add(
        "unsupported_treatment",
        "blocking",
        `Treatment "${line.treatment}" is outside this version's GSTR-1 sections.`,
        ev,
      );
    if (line.hsn.length < hsnDigits)
      add(
        "hsn_too_short",
        "blocking",
        `HSN ${line.hsn} has ${line.hsn.length} digits; ${hsnDigits} required.`,
        ev,
      );
    const rateBp = Math.round(line.rate * 100);
    const value = line.taxable + lineTax(line);
    const expectedTax = t.inclusive
      ? divideHalfUp(big(value) * BigInt(rateBp), BigInt(10000 + rateBp))
      : divideHalfUp(big(line.taxable) * BigInt(rateBp), BigInt(10000));
    if (line.treatment === "standard" && expectedTax !== big(lineTax(line)))
      add(
        "tax_amount_inconsistent",
        "blocking",
        "Saved tax does not equal the taxable value at the saved rate (lib/tax/gst.ts rounding).",
        ev,
      );
    const meta = byLine.get(line.id);
    if (!meta?.itemMasterId) {
      add(
        "profile_missing",
        "blocking",
        "No Item Master identity recorded for this line; no rate can be checked.",
        ev,
      );
      continue;
    }
    const rev = governingProfile(
      s.profiles,
      meta.itemMasterId,
      t.taxDate,
      inv.issuedAt,
    );
    if (!rev) {
      add(
        "profile_missing",
        "blocking",
        "No reviewed tax profile revision is effective on the tax date.",
        [...ev, meta.itemMasterId],
      );
      continue;
    }
    ev.push(rev.id);
    if (rev.profile.status !== "approved") {
      add(
        "profile_unreviewed",
        "blocking",
        `Governing profile revision is "${rev.profile.status}"; no rate is inferred.`,
        ev,
      );
      continue;
    }
    if (line.profileId !== rev.id)
      add(
        "profile_not_used_on_invoice",
        "warning",
        "Invoice cites a different profile revision than the one effective at issue.",
        ev,
      );
    const expected = expectedRateBp(
      rev.profile,
      t.taxDate,
      line.taxable,
      meta.quantity,
      meta.unit,
    );
    if ("issue" in expected) {
      if (expected.issue === "apparel_quantity_unclear")
        add(
          "apparel_quantity_unclear",
          "blocking",
          "Apparel threshold needs a whole number of pieces.",
          ev,
        );
      else
        add(
          "profile_unreviewed",
          "blocking",
          `Profile fails reviewed classification: ${expected.issue}`,
          ev,
        );
      continue;
    }
    if (expected.rateBp !== rateBp)
      add(
        "rate_mismatch",
        "blocking",
        `Invoice rate ${line.rate}% differs from ${expected.rateBp / 100}% under the reviewed profile.`,
        ev,
      );
    const rule = expected.apparel;
    if (rule && t.inclusive) {
      const scaledValue = big(value) * BigInt(10000);
      const threshold = BigInt(rule.threshold) * BigInt(meta.quantity);
      if (
        scaledValue > threshold * BigInt(10000 + rule.low) &&
        scaledValue <= threshold * BigInt(10000 + rule.high)
      )
        add(
          "inclusive_price_band",
          "blocking",
          "GST-inclusive price per piece falls between the two apparel rate bands.",
          ev,
        );
    }
  }
  // IRN (lib/tax/compliance.ts eInvoiceEligibility). Unknown turnover -> "review" -> cannot determine.
  const e = eInvoiceEligibility({
    date: inv.date,
    today: s.asOf,
    transaction: t.recipientGstin ? "B2B" : "B2C",
    gstin: s.seller.gstin,
    review: s.seller.registration,
  });
  let irn: ObligationStatus;
  if (e.status === "not_required") irn = "not_required";
  else if (e.status === "review") {
    irn = "cannot_determine";
    add(
      "irn_cannot_determine",
      "blocking",
      `E-invoice applicability cannot be determined: ${e.reason}`,
    );
  } else {
    irn = inv.irnEvidence?.irn
      ? "required_evidence_recorded"
      : "required_evidence_missing";
    if (irn === "required_evidence_missing")
      add(
        "irn_required_no_evidence",
        "blocking",
        "E-invoice (IRN) required; no verified IRN evidence recorded.",
      );
    if (e.status === "needs_attention" && irn === "required_evidence_missing")
      add("irn_reporting_window_passed", "blocking", e.reason);
  }
  // E-way bill (lib/tax/compliance.ts eWayEligibility)
  let eway: ObligationStatus;
  const m = inv.movement;
  if (!m || m.moving === null) {
    eway = "cannot_determine";
    add(
      "eway_cannot_determine",
      "warning",
      "Goods movement was not recorded; e-way bill need cannot be determined.",
    );
  } else {
    const result = eWayEligibility({
      moving: m.moving,
      interstate,
      consignmentPaise: m.consignmentPaise ?? t.totals.amount,
      exception: m.exception,
    });
    if (result === "not_required") eway = "not_required";
    else if (result === "review_state_rules") {
      eway = "review_state_rules";
      add(
        "eway_state_rules_review",
        "warning",
        "Intra-state movement: check the applicable state e-way rules.",
      );
    } else {
      eway = inv.ewayEvidence?.number
        ? "required_evidence_recorded"
        : "required_evidence_missing";
      if (eway === "required_evidence_missing")
        add(
          "eway_required_no_evidence",
          "warning",
          "E-way bill required; no portal reference recorded.",
        );
    }
  }
  return { findings: out, irn, eway };
}

export function checkCreditNote(
  note: CreditNoteRecord,
  original: SalesInvoiceRecord | undefined,
  hsnDigits: number,
): Draft[] {
  const out: Draft[] = [];
  const subject = { kind: "credit_note" as const, id: note.id };
  if (!original?.taxSnapshot)
    out.push({
      code: "credit_note_original_missing",
      severity: "blocking",
      subject,
      message:
        "Original invoice or its tax snapshot is not in the snapshot; the note cannot be placed.",
      evidence: [note.id, note.originalInvoiceId],
    });
  for (const l of note.lines) {
    if (!l.taxSnapshot) {
      out.push({
        code: "credit_note_tax_missing",
        severity: "blocking",
        subject,
        message: "Return resolution has no captured tax snapshot.",
        evidence: [note.id, l.resolutionId],
      });
      continue;
    }
    if (l.taxSnapshot.hsn.length < hsnDigits)
      out.push({
        code: "hsn_too_short",
        severity: "blocking",
        subject,
        message: `HSN ${l.taxSnapshot.hsn} shorter than ${hsnDigits} digits.`,
        evidence: [note.id, l.resolutionId],
      });
    if (l.taxSnapshot.reverseCharge)
      out.push({
        code: "unsupported_treatment",
        severity: "blocking",
        subject,
        message: "Reverse-charge credit is outside this version.",
        evidence: [note.id, l.resolutionId],
      });
  }
  return out;
}
