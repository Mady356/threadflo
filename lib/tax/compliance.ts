import { validTaxDate } from "./classification";

export type GstRegistrationReview = {
  gstin: string;
  reviewedOn: string;
  kind: "regular" | "composition" | "unregistered";
  irpExemptionReference?: string;
  /** PAN-wide AATO in crore by financial-year starting year, verified for all preceding years. */
  turnoverByYear: Record<string, number>;
  /** The owner's own answer in Business details. It is one fact, never turned into yearly figures. */
  turnover?: TurnoverAnswer;
  /** IRP-enforced reporting bucket, checked against the portal. */
  reportingAatoCrore?: number;
};
/** "Was turnover above ₹5 crore in any financial year from 2017–18 to this one?" `through` is that last year's starting year. */
export type TurnoverAnswer = { above: boolean; crore: number; through: number; answeredOn?: string };
/** Notification 10/2023 (e-invoice) and 78/2020 (HSN digits) turn on the same figure. */
export const TURNOVER_CRORE = 5;
export const financialYear = (date: string) => Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0);
/** The last financial year that is over, by its starting year: on 26 December 2026 it is 2025 (April 2025 to March 2026). */
export const lastClosedYear = (date: string) => financialYear(date) - 1;
/** 2025 is written 2025–26. */
export const yearName = (start: number) => `${start}–${String(start + 1).slice(2)}`;

/** HSN digits an invoice needs. Unknown turnover asks for six; it is never taken as small. */
export function hsnDigits(review: GstRegistrationReview | null | undefined, date: string): 4 | 6 {
  if (date < "2021-04-01") return 4;
  const year = lastClosedYear(date), figure = review?.turnoverByYear?.[year], answer = review?.turnover;
  const known = figure ?? (answer && !answer.above && answer.through >= year ? answer.crore : Infinity);
  return known > TURNOVER_CRORE ? 6 : 4;
}
const mandate = [
  ["2023-08-01", 5], ["2022-10-01", 10], ["2022-04-01", 20],
  ["2021-04-01", 50], ["2021-01-01", 100], ["2020-10-01", 500],
] as const;

export function eInvoiceEligibility(input: {
  date: string; today: string; transaction: "B2C" | "B2B" | "export" | "SEZ";
  gstin: string; review?: GstRegistrationReview | null;
}) {
  const { review, transaction, date, today } = input;
  if (!validTaxDate(date) || !validTaxDate(today)) return { status: "review", reason: "Check the invoice and reporting dates." } as const;
  if (transaction === "B2C") return { status: "not_required", reason: "Domestic consumer invoice." } as const;
  const threshold = mandate.find(([from]) => date >= from)?.[1];
  if (!threshold) return { status: "not_required", reason: "Before the IRP mandate." } as const;
  if (!review || review.gstin !== input.gstin || review.kind !== "regular" ||
      !validTaxDate(review.reviewedOn) || review.reviewedOn > today)
    return { status: "review", reason: "Verify the GST registration and PAN-wide turnover in the branch tax setup." } as const;
  if (review.irpExemptionReference?.trim()) return { status: "not_required", reason: review.irpExemptionReference } as const;
  const fy = financialYear(date), answer = review.turnover;
  const history = Array.from({ length: fy - 2017 }, (_, index) => review.turnoverByYear?.[2017 + index]);
  const incomplete = history.some(value => !Number.isFinite(value) || value < 0);
  // Recorded figures come first: a full set decides below, and one above the limit counts whatever was answered.
  if (answer && !answer.above && answer.crore <= threshold && incomplete && !history.some(value => value > threshold))
    return answer.through >= fy - 1
      ? { status: "not_required", reason: `Turnover has not been above ₹${answer.crore} crore in any year up to ${yearName(answer.through)}.` } as const
      : { status: "review", reason: `Answer again in Business details: was turnover above ₹${answer.crore} crore in ${yearName(fy - 1)}?` } as const;
  // Every year the answer covers is before this invoice's year, so whichever one it was, it counts.
  if (answer?.above && answer.crore >= threshold && answer.through < fy)
    return { status: "pending", reason: `Turnover has been above ₹${answer.crore} crore, so a bill to a buyer with a GST number needs an e-invoice. threadflo cannot make those yet.` } as const;
  if (incomplete)
    return { status: "review", reason: "Verify PAN-wide turnover for every preceding financial year since 2017–18." } as const;
  if (!history.some(value => value > threshold))
    return { status: "not_required", reason: "Verified turnover is within the applicable IRP threshold." } as const;
  if (today >= "2025-04-01" && (!Number.isFinite(review.reportingAatoCrore) || review.reportingAatoCrore! < 0))
    return { status: "review", reason: "Verify the IRP reporting-window turnover band." } as const;
  const restricted = today >= "2025-04-01" && review.reportingAatoCrore! >= 10;
  const age = Math.floor((Date.parse(today) - Date.parse(date)) / 86_400_000);
  return restricted && age >= 30
    ? { status: "needs_attention", reason: "The IRP 30-day reporting window has passed." } as const
    : { status: "pending", reason: restricted ? "IRP registration required within 30 days of the invoice date." : "IRP registration is required." } as const;
}

export function eWayEligibility(input: { moving: boolean; interstate: boolean; consignmentPaise: number; exception?: "mandatory" | "exempt" }) {
  if (!input.moving || input.exception === "exempt") return "not_required";
  if (input.exception === "mandatory") return "required";
  if (!input.interstate) return "review_state_rules";
  return input.consignmentPaise > 5_000_000 ? "required" : "not_required";
}
