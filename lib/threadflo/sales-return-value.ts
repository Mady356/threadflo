import type { VisitRecord } from "./sales-visit";
import { allocateKeptPaise } from "./sales-finance";
import { originalReturnValue } from "./sales-refunds";
export function selectedReturnValue(
  record: VisitRecord | null,
  selected: [string, { quantity: number }][],
) {
  if (!record || !selected.length) return { amount: 0, issue: "" };
  let paise = 0;
  try {
    for (const [id, selection] of selected) {
      const line = record.lines?.find((line) => line.id === id),
        quantity = selection.quantity;
      if (
        !line ||
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        quantity >
          Math.min(line.quantity - line.returned, line.handed - line.returned)
      )
        throw Error(
          "The original return quantity changed. Reload and review it before confirming.",
        );
      const basis = record.remainingLineBasis?.find((row) => row.lineId === id);
      if (record.adjusted) {
        if (!basis)
          throw Error(
            "The corrected remaining invoice value could not be verified. Nothing changed; reload the original invoice.",
          );
        paise += allocateKeptPaise(
          basis.components.amount,
          quantity,
          basis.kept,
        );
      } else
        paise += Math.round(
          originalReturnValue(
            line,
            quantity,
            Boolean(record.document.document.taxSnapshot),
          ) * 100,
        );
    }
    if (!Number.isSafeInteger(paise) || paise < 0)
      throw Error("Review the original remaining return value.");
    return { amount: paise / 100, issue: "" };
  } catch (error) {
    return { amount: 0, issue: (error as Error).message };
  }
}
/** Display a completed return from its immutable event, not from today's
 * already-consumed remaining quantity. Zero is a legitimate physical return. */
export function savedReturnEventValue(record: VisitRecord, event: string) {
  const rows = record.credits?.filter((row) => row.event_id === event);
  if (!rows?.length)
    throw Error(
      "The return event exists, but its saved value could not be verified. Check the original return before retrying.",
    );
  const paise = rows.reduce(
    (sum, row) => sum + Math.round(Number(row.amount) * 100),
    0,
  );
  if (!Number.isSafeInteger(paise) || paise < 0)
    throw Error("The saved return value could not be verified.");
  return paise / 100;
}
