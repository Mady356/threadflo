import { validTaxDate } from "./classification";

export type GstRegistrationReview = {
  gstin: string;
  reviewedOn: string;
  kind: "regular" | "composition" | "unregistered";
  irpExemptionReference?: string;
  /** PAN-wide AATO in crore by financial-year starting year, verified for all preceding years. */
  turnoverByYear: Record<string, number>;
  /** IRP-enforced reporting bucket, checked against the portal. */
  reportingAatoCrore?: number;
};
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
  const fy = Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0);
  const history = Array.from({ length: fy - 2017 }, (_, index) => review.turnoverByYear?.[2017 + index]);
  if (history.some(value => !Number.isFinite(value) || value < 0))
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
