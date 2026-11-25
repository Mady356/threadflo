import type { VoucherDocument } from "./voucher-config";
import { saleTax } from "@/lib/tax/sales";
import type { GstSnapshot } from "@/lib/tax/gst";

export type AmountCorrectionLine = { lineId: string; unitPrice: number };
export const correctionComponentKeys = [
  "amount",
  "taxable",
  "cgst",
  "sgst",
  "utgst",
  "igst",
  "reverseCharge",
] as const;
export type CorrectionComponents = Record<
  (typeof correctionComponentKeys)[number],
  number
>;
export type RemainingLineBasis = {
  lineId: string;
  quantity: number;
  returned: number;
  kept: number;
  components: CorrectionComponents;
};
/** Signed paise allocation, matching PostgreSQL numeric round, without an
 * inventory-sized floating-point multiplication. */
export function allocateKeptPaise(
  value: number,
  quantity: number,
  total: number,
) {
  if (
    !Number.isSafeInteger(value) ||
    !Number.isFinite(quantity) ||
    !Number.isFinite(total) ||
    quantity < 0 ||
    total <= 0 ||
    quantity > total
  )
    throw Error("Review the original retained quantity and paise.");
  const numerator =
      BigInt(Math.abs(value)) * BigInt(Math.round(quantity * 10000)),
    denominator = BigInt(Math.round(total * 10000));
  return (
    Number((numerator + denominator / BigInt(2)) / denominator) *
    (value < 0 ? -1 : 1)
  );
}
export function projectedLineComponents(
  snapshot: GstSnapshot,
  lineId: string,
): CorrectionComponents {
  const line = snapshot.lines.find((l) => l.id === lineId);
  if (!line) throw Error("The original tax line is missing.");
  const rounding = snapshot.lines.reduce((a, b) =>
    b.amount > a.amount ? b : a,
  );
  return Object.fromEntries(
    correctionComponentKeys.map((key) => [
      key,
      Number(line[key]) +
        (key === "amount" && line.id === rounding.id
          ? snapshot.totals.roundOff
          : 0),
    ]),
  ) as CorrectionComponents;
}
export type AmountCorrectionPreview = {
  original: GstSnapshot;
  revised: GstSnapshot;
  amount: number;
  retainedBasisVersion?: 1;
  allocations?: {
    lineId: string;
    quantity: number;
    returned: number;
    before: CorrectionComponents;
    delta: CorrectionComponents;
    after: CorrectionComponents;
  }[];
  lines: {
    lineId: string;
    quantity: number;
    oldPrice: number;
    newPrice: number;
  }[];
};
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
/** Recalculate with the original dated, reviewed classifications and full
 * invoice discount/charge allocation. Never infer tax from a catalogue title.
 * This prepares a separate adjustment; it never mutates the issued document. */
export function amountCorrectionPreview(
  document: VoucherDocument,
  changes: AmountCorrectionLine[],
  previous?: GstSnapshot,
  prices?: Record<string, number>,
  basis?: RemainingLineBasis[],
): AmountCorrectionPreview {
  const original = document.taxSnapshot;
  if (
    !original ||
    original.version !== "gst-in-v1" ||
    !changes.length ||
    new Set(changes.map((l) => l.lineId)).size !== changes.length
  )
    throw Error("The original reviewed tax snapshot is required.");
  const base = structuredClone(document);
  delete base.taxSnapshot;
  for (const line of base.lines)
    if (prices?.[line.id] !== undefined) line.rate = prices[line.id];
  const current = saleTax(base);
  if (!current.snapshot || current.issues.length)
    throw Error(
      current.issues.join(" ") || "Review the original tax classification.",
    );
  const expected = previous || original;
  if (
    canonical(current.snapshot.totals) !== canonical(expected.totals) ||
    canonical(current.snapshot.lines) !== canonical(expected.lines)
  )
    throw Error(
      "Original tax calculation needs Accounts reconciliation before a price correction.",
    );
  const lines = changes.map((change) => {
    const line = base.lines.find((l) => l.id === change.lineId),
      price = change.unitPrice;
    if (
      !line ||
      !Number.isFinite(price) ||
      price < 0 ||
      Math.abs(Math.round(price * 100) - price * 100) > 1e-6 ||
      price > Number(line.rate)
    )
      throw Error(
        "Only a valid downward unit-price correction is supported here.",
      );
    const before = Number(line.rate);
    line.rate = price;
    return {
      lineId: line.id,
      quantity: basis
        ? Number(basis.find((b) => b.lineId === line.id)?.kept)
        : Number(line.qty),
      oldPrice: before,
      newPrice: price,
    };
  });
  const next = saleTax(base);
  if (!next.snapshot || next.issues.length)
    throw Error(
      next.issues.join(" ") || "The corrected tax calculation needs review.",
    );
  if (lines.some((l) => !Number.isFinite(l.quantity) || l.quantity <= 0))
    throw Error("No retained units remain on that line to correct.");
  const allocations = basis?.map((b) => {
    const originalLine = document.lines.find((l) => l.id === b.lineId);
    if (
      !originalLine ||
      Number(originalLine.qty) !== b.quantity ||
      b.kept !== b.quantity - b.returned ||
      b.kept < 0
    )
      throw Error("Retained quantities changed. Reload the original invoice.");
    const old = projectedLineComponents(expected, b.lineId),
      revised = projectedLineComponents(next.snapshot!, b.lineId);
    const delta = Object.fromEntries(
      correctionComponentKeys.map((key) => [
        key,
        b.kept
          ? allocateKeptPaise(old[key] - revised[key], b.kept, b.quantity)
          : 0,
      ]),
    ) as CorrectionComponents;
    const after = Object.fromEntries(
      correctionComponentKeys.map((key) => [
        key,
        b.components[key] - delta[key],
      ]),
    ) as CorrectionComponents;
    if (
      correctionComponentKeys.some(
        (key) =>
          !Number.isSafeInteger(b.components[key]) ||
          !Number.isSafeInteger(after[key]) ||
          after[key] < 0,
      )
    )
      throw Error(
        "The remaining original value needs Accounts reconciliation.",
      );
    return {
      lineId: b.lineId,
      quantity: b.kept,
      returned: b.returned,
      before: b.components,
      delta,
      after,
    };
  });
  if (
    basis &&
    (basis.length !== document.lines.length ||
      new Set(basis.map((b) => b.lineId)).size !== basis.length)
  )
    throw Error(
      "Verify every original invoice line before correcting retained units.",
    );
  const amount = allocations
    ? allocations.reduce((n, a) => n + a.delta.amount, 0) / 100
    : (expected.totals.payable - next.snapshot.totals.payable) / 100;
  if (amount <= 0)
    throw Error("Enter a lower price with a positive difference.");
  return {
    original: expected,
    revised: next.snapshot,
    amount,
    lines,
    ...(allocations ? { retainedBasisVersion: 1 as const, allocations } : {}),
  };
}

export function invoiceBalance(record: {
  total: number;
  returned: number;
  paid: number;
  adjusted?: number;
  balance_due?: number;
}) {
  return record.balance_due === undefined
    ? Math.max(
        0,
        Number(record.total) -
          Number(record.returned) -
          Number(record.paid) -
          Number(record.adjusted || 0),
      )
    : Number(record.balance_due);
}
