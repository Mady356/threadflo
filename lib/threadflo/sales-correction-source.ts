import type { SalesFinancialState } from "../server/sales-finance";
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const text = (value: unknown): value is string => typeof value === "string";
const components = [
  "amount",
  "taxable",
  "cgst",
  "sgst",
  "utgst",
  "igst",
  "reverseCharge",
];
const monies = ["gross", "discount", "charges", ...components];
const paise = (value: unknown, keys = components) =>
  object(value) && keys.every((key) => Number.isSafeInteger(value[key]));
const snapshot = (value: unknown) => {
  if (
    !object(value) ||
    !object(value.totals) ||
    !Array.isArray(value.lines) ||
    !Array.isArray(value.summary)
  )
    return false;
  return (
    value.version === "gst-in-v1" &&
    ["sale", "purchase", "adjustment"].includes(String(value.transaction)) &&
    ["date", "taxDate", "sellerGstin", "recipientGstin", "placeOfSupply"].every(
      (key) => text(value[key]),
    ) &&
    ["interstate", "unionTerritory", "inclusive"].every(
      (key) => typeof value[key] === "boolean",
    ) &&
    paise(value.totals, [...monies, "roundOff", "payable"]) &&
    value.lines.every(
      (line) =>
        object(line) &&
        ["id", "hsn", "profileId", "reference", "treatment"].every((key) =>
          text(line[key]),
        ) &&
        finite(line.rate) &&
        paise(line, monies),
    ) &&
    value.summary.every(
      (line) =>
        object(line) &&
        text(line.hsn) &&
        text(line.treatment) &&
        finite(line.rate) &&
        paise(line, monies),
    )
  );
};
/** Reject malformed history before React receives it. This is a shape/scope
 * guard, not tax or finance certification: the existing dated reconciliation
 * and authoritative server preview still decide whether a correction is safe. */
export function validCorrectionFinance(
  value: unknown,
  lineIds: ReadonlySet<string>,
): value is SalesFinancialState {
  if (
    !object(value) ||
    value.version !== 1 ||
    !finite(value.adjusted) ||
    value.adjusted < 0 ||
    !finite(value.balanceDue) ||
    value.balanceDue < 0 ||
    !Array.isArray(value.adjustments) ||
    !Array.isArray(value.adjustmentCredits)
  )
    return false;
  if (
    value.retainedBasisVersion !== undefined &&
    value.retainedBasisVersion !== 1
  )
    return false;
  if (value.retainedBasisVersion === 1 && !Array.isArray(value.lineBasis))
    return false;
  if (
    value.lineBasis !== undefined &&
    (!Array.isArray(value.lineBasis) ||
      !value.lineBasis.every(
        (line) =>
          object(line) &&
          text(line.lineId) &&
          lineIds.has(line.lineId) &&
          finite(line.quantity) &&
          line.quantity > 0 &&
          finite(line.returned) &&
          line.returned >= 0 &&
          finite(line.kept) &&
          line.kept >= 0 &&
          paise(line.components),
      ))
  )
    return false;
  return (
    value.adjustmentCredits.every(
      (credit) =>
        object(credit) &&
        text(credit.id) &&
        finite(credit.amount) &&
        credit.amount >= 0 &&
        finite(credit.remaining) &&
        credit.remaining >= 0,
    ) &&
    value.adjustments.every((entry) => {
      if (
        !object(entry) ||
        !text(entry.id) ||
        !entry.id ||
        !text(entry.reference) ||
        !entry.reference ||
        !finite(entry.amount) ||
        entry.amount <= 0 ||
        !finite(entry.balanceReduction) ||
        entry.balanceReduction < 0 ||
        entry.balanceReduction > entry.amount ||
        (entry.balanceAfter !== undefined &&
          entry.balanceAfter !== null &&
          (!finite(entry.balanceAfter) || entry.balanceAfter < 0)) ||
        !text(entry.date) ||
        !text(entry.reason) ||
        ![
          "Refund later",
          "Store credit",
          "Refund paid",
          "Balance adjustment",
        ].includes(String(entry.settlement)) ||
        !object(entry.snapshot)
      )
        return false;
      const preview = entry.snapshot;
      if (
        !snapshot(preview.original) ||
        !snapshot(preview.revised) ||
        !finite(preview.amount) ||
        preview.amount <= 0 ||
        !Array.isArray(preview.lines) ||
        !preview.lines.length ||
        !preview.lines.every(
          (line) =>
            object(line) &&
            text(line.lineId) &&
            lineIds.has(line.lineId) &&
            finite(line.quantity) &&
            line.quantity > 0 &&
            finite(line.oldPrice) &&
            line.oldPrice >= 0 &&
            finite(line.newPrice) &&
            line.newPrice >= 0,
        )
      )
        return false;
      return (
        preview.allocations === undefined ||
        (Array.isArray(preview.allocations) &&
          preview.allocations.every(
            (line) =>
              object(line) &&
              text(line.lineId) &&
              lineIds.has(line.lineId) &&
              finite(line.quantity) &&
              line.quantity >= 0 &&
              finite(line.returned) &&
              line.returned >= 0 &&
              paise(line.before) &&
              paise(line.delta) &&
              paise(line.after),
          ))
      );
    })
  );
}
