import {
  type Caveat,
  dayNumber,
  isoDay,
  paiseValue,
  proposalIdentity,
  rupees,
  staffSlot,
} from "../proposal-identity";
import type { BankRow } from "./import-format";

/**
 * Payment-claim matching (INT-AGT-008, build-for-review).
 *
 * Staff type in the UTR or UPI reference, amount and date a customer quoted. This
 * engine never ingests messages or screenshots: the claim is staff entry. It matches
 * the claim against imported bank credits (the existing `BankRow` import shape):
 * exact reference first, then amount-and-date-window candidates, which are labelled
 * candidates and never matches. It proposes a staff-facing reply draft for each
 * outcome. It never marks an order as paid.
 *
 * Proposed adapter contract:
 * - `PaymentClaim` ← a staff entry form (not built here): order reference, reference,
 *   amount, date, and optionally the amount due on the order from Sales.
 * - `bank` ← rows from `parseCashFile("bank", …)`; `bankThrough` ← the latest statement
 *   date imported for the account.
 */

export type PaymentClaim = {
  id: string;
  orderReference: string;
  /** UTR / UPI reference as typed by staff. Validated; anything else is not matched. */
  reference: string;
  amountPaise: string;
  claimedOn: string;
  enteredAt: string;
  /** Balance due on the order from Sales, when known. */
  amountDuePaise?: string | null;
  /** Staff note. Untrusted data: never used for matching and never copied into drafts. */
  note?: string | null;
};

/** This agent's choice, not calibrated on real data. */
export const PAYMENT_CLAIM_CONFIG = {
  /** Candidate window around the claimed date, in days. UPI usually books same day; NEFT/IMPS can lag. */
  windowDaysBefore: 1,
  windowDaysAfter: 3,
  maxCandidates: 5,
};
export type PaymentClaimConfig = typeof PAYMENT_CLAIM_CONFIG;

export type ClaimOutcome =
  "verified" | "candidate" | "not_found_yet" | "invalid_entry";
export type ClaimFlag =
  | "duplicate_claim"
  | "amount_mismatch"
  | "amount_differs_from_due"
  | "source_stale"
  | "source_missing"
  | "reference_conflict"
  | "invalid_reference"
  | "invalid_amount"
  | "invalid_date";

export type ClaimCandidate = {
  record: string;
  bank: string;
  date: string;
  creditPaise: string;
  basis: "exact_reference" | "amount_and_date_window";
  /** Always false for window candidates: staff must confirm. */
  isMatch: boolean;
};

export type ClaimReview = {
  kind: "payment_claim";
  claimId: string;
  orderReference: string;
  fingerprint: string;
  revision: string;
  outcome: ClaimOutcome;
  flags: ClaimFlag[];
  normalizedReference: string | null;
  candidates: ClaimCandidate[];
  duplicateOf: string[];
  caveats: Caveat[];
  staffNote: string;
  replyDraft: string | null;
  /** Never set: a claim review does not record a payment. */
  marksOrderPaid: false;
  authorizedActions: [];
};

export type PaymentClaimResult = {
  asOf: string;
  reviews: ClaimReview[];
  caveats: Caveat[];
  authorizedActions: [];
};

/** UTR / UPI RRN: letters and digits only after removing spaces and dashes, 8–35 long, at least 6 digits. */
export function normalizeReference(raw: string): string | null {
  const value = raw
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  if (!/^[A-Z0-9]{8,35}$/.test(value)) return null;
  if ((value.match(/\d/g) ?? []).length < 6) return null;
  return value;
}

const tail = (ref: string) => `ending ${ref.slice(-4)}`;

function draft(
  outcome: ClaimOutcome,
  flags: ClaimFlag[],
  claim: PaymentClaim,
  amount: bigint | null,
  ref: string | null,
) {
  const hello = `Namaste ${staffSlot("customer name")},`;
  const sign = `— ${staffSlot("store name")}`;
  const paid = amount === null ? staffSlot("amount") : rupees(amount);
  const refText = ref ? `reference ${tail(ref)}` : "the reference you shared";
  if (outcome === "invalid_entry") return null;
  if (flags.includes("duplicate_claim"))
    return [
      hello,
      `Thank you for the payment details for order ${claim.orderReference}. We could not match ${refText} to this order yet. Could you please check the reference number and share it again, or send the payment confirmation from your bank app?`,
      sign,
    ].join("\n");
  if (outcome === "verified")
    return [
      hello,
      `Thank you. We can see your payment of ${paid} (${refText}) in our bank statement for order ${claim.orderReference}. ${staffSlot("next step, e.g. dispatch date")}`,
      sign,
    ].join("\n");
  if (outcome === "candidate")
    return [
      hello,
      `Thank you for sharing the payment details for order ${claim.orderReference}. We are checking ${refText} against our bank statement and will confirm by ${staffSlot("when you will update the customer")}.`,
      sign,
    ].join("\n");
  if (flags.includes("source_stale") || flags.includes("source_missing"))
    return [
      hello,
      `Thank you for sharing the payment details for order ${claim.orderReference}. Our bank statement is not updated yet; we will check ${refText} and confirm by ${staffSlot("date after the next statement import")}.`,
      sign,
    ].join("\n");
  return [
    hello,
    `Thank you for sharing the payment details for order ${claim.orderReference}. We have not been able to find ${refText} for ${paid} in our bank statement yet. Could you please check the reference number and date, or share the payment confirmation from your bank app?`,
    sign,
  ].join("\n");
}

export function reviewPaymentClaims(input: {
  asOf: string;
  claims: PaymentClaim[];
  bank: BankRow[];
  /** Latest booking date the imported bank statement covers; null when unknown. */
  bankThrough: string | null;
  config?: Partial<PaymentClaimConfig>;
}): PaymentClaimResult {
  const config: PaymentClaimConfig = {
    ...PAYMENT_CLAIM_CONFIG,
    ...input.config,
  };
  const caveats: Caveat[] = [];
  const through = dayNumber(input.bankThrough);
  if (through === null)
    caveats.push({
      code: "source_missing",
      detail: "The bank statement's coverage date is unknown.",
    });

  // Fold repeated statement rows by record; same record with different facts is a conflict.
  const byRecord = new Map<string, BankRow[]>();
  for (const row of input.bank)
    byRecord.set(`${row.bank}\u0000${row.record}`, [
      ...(byRecord.get(`${row.bank}\u0000${row.record}`) ?? []),
      row,
    ]);
  const credits: (BankRow & { ref: string | null })[] = [];
  for (const rows of byRecord.values()) {
    if (
      new Set(rows.map((r) => `${r.reference}|${r.date}|${r.credit}`)).size > 1
    ) {
      caveats.push({
        code: "source_conflict",
        detail: `Bank record ${rows[0].record} appears with different details and is excluded.`,
      });
      continue;
    }
    credits.push({
      ...rows[0],
      ref: rows[0].reference ? normalizeReference(rows[0].reference) : null,
    });
  }

  const claims = [...input.claims].sort((a, b) => (a.id < b.id ? -1 : 1));
  const refs = new Map<string, PaymentClaim[]>();
  for (const claim of claims) {
    const ref = normalizeReference(claim.reference);
    if (ref) refs.set(ref, [...(refs.get(ref) ?? []), claim]);
  }
  // Bank records exactly claimed by some claim are not offered as window candidates to others.
  const exactlyClaimed = new Set(
    credits.filter((c) => c.ref && refs.has(c.ref)).map((c) => c.record),
  );

  const reviews: ClaimReview[] = claims.map((claim) => {
    const flags: ClaimFlag[] = [];
    const claimCaveats: Caveat[] = [];
    const ref = normalizeReference(claim.reference);
    const amount = paiseValue(claim.amountPaise);
    const day = dayNumber(claim.claimedOn);
    if (!ref) flags.push("invalid_reference");
    if (amount === null || amount === 0n) flags.push("invalid_amount");
    if (day === null) flags.push("invalid_date");
    const others = ref
      ? (refs.get(ref) ?? []).filter(
          (c) => c.id !== claim.id && c.orderReference !== claim.orderReference,
        )
      : [];
    if (others.length) flags.push("duplicate_claim");
    const due = paiseValue(claim.amountDuePaise ?? null);
    if (amount !== null && due !== null && amount !== due)
      flags.push("amount_differs_from_due");

    let outcome: ClaimOutcome;
    let candidates: ClaimCandidate[] = [];
    if (!ref || amount === null || amount === 0n || day === null) {
      outcome = "invalid_entry";
    } else {
      const exact = credits.filter((c) => c.ref === ref);
      if (exact.length) {
        candidates = exact.map((c) => ({
          record: c.record,
          bank: c.bank,
          date: c.date,
          creditPaise: c.credit,
          basis: "exact_reference" as const,
          isMatch: false,
        }));
        if (exact.length > 1) {
          flags.push("reference_conflict");
          outcome = "candidate";
        } else if (BigInt(exact[0].credit) !== amount) {
          flags.push("amount_mismatch");
          outcome = "candidate";
        } else if (others.length) {
          outcome = "candidate";
        } else {
          outcome = "verified";
          candidates[0].isMatch = true;
        }
      } else {
        const from = day - config.windowDaysBefore;
        const to = day + config.windowDaysAfter;
        candidates = credits
          .filter(
            (c) => !exactlyClaimed.has(c.record) && BigInt(c.credit) === amount,
          )
          .filter((c) => {
            const d = dayNumber(c.date);
            return d !== null && d >= from && d <= to;
          })
          .sort(
            (a, b) =>
              Math.abs(dayNumber(a.date)! - day) -
                Math.abs(dayNumber(b.date)! - day) ||
              (a.record < b.record ? -1 : 1),
          )
          .slice(0, config.maxCandidates)
          .map((c) => ({
            record: c.record,
            bank: c.bank,
            date: c.date,
            creditPaise: c.credit,
            basis: "amount_and_date_window" as const,
            isMatch: false,
          }));
        if (candidates.length) outcome = "candidate";
        else {
          outcome = "not_found_yet";
          if (through === null) flags.push("source_missing");
          else if (through < to) {
            flags.push("source_stale");
            claimCaveats.push({
              code: "source_stale",
              detail: `Bank data runs to ${isoDay(through)}; the credit could book up to ${isoDay(to)}.`,
            });
          }
        }
      }
    }

    const staffNote =
      outcome === "invalid_entry"
        ? "Check the entry: the reference, amount or date is not valid, so nothing was matched."
        : outcome === "verified"
          ? "Exact reference and amount found in the bank statement. Record the payment in Sales yourself if you agree; this review does not."
          : flags.includes("duplicate_claim")
            ? `This reference is also claimed for ${others.map((o) => o.orderReference).join(", ")}. Resolve which order it belongs to before recording anything.`
            : flags.includes("reference_conflict")
              ? "More than one bank credit carries this reference. Review them before recording anything."
              : flags.includes("amount_mismatch")
                ? "The reference is in the bank statement, but the credit amount differs from what the customer quoted."
                : outcome === "candidate"
                  ? "No exact reference found. These credits have the same amount near the claimed date: candidates only, not matches."
                  : flags.includes("source_stale") ||
                      flags.includes("source_missing")
                    ? "Not found yet, and the bank statement may not cover the date. Import a newer statement, then review again."
                    : "Not found in a bank statement that covers the claimed date.";

    const id = proposalIdentity(
      "payment_claim",
      { claim: claim.id },
      {
        ref,
        amount: amount?.toString() ?? null,
        day,
        outcome,
        flags,
        candidates: candidates.map((c) => [c.record, c.basis]),
        others: others.map((o) => o.id),
      },
    );
    return {
      kind: "payment_claim",
      claimId: claim.id,
      orderReference: claim.orderReference,
      ...id,
      outcome,
      flags,
      normalizedReference: ref,
      candidates,
      duplicateOf: others.map((o) => o.id),
      caveats: claimCaveats,
      staffNote,
      replyDraft: draft(outcome, flags, claim, amount, ref),
      marksOrderPaid: false,
      authorizedActions: [],
    };
  });
  return { asOf: input.asOf, reviews, caveats, authorizedActions: [] };
}
