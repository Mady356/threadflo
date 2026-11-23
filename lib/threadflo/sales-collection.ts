import { cents, type SalePayment } from "./sales-visit";

/** Merchant accounting calendar, independent of the browser/server timezone. */
export const collectionToday = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

/** Collections are actual received amounts, not cash tender/change or credit. */
export function collectionAllocation(payments: SalePayment[], due: number) {
  if (
    !Number.isFinite(due) ||
    due < 0 ||
    payments.length < 1 ||
    payments.length > 4 ||
    new Set(payments.map((p) => p.mode)).size !== payments.length
  )
    throw Error("Choose distinct payment methods.");
  let total = 0;
  for (const p of payments) {
    if (
      !["Cash", "UPI", "Card", "Bank transfer"].includes(p.mode) ||
      !Number.isFinite(p.amount) ||
      p.amount <= 0 ||
      Math.abs(p.amount * 100 - Math.round(p.amount * 100)) > 0.00001
    )
      throw Error("Enter the amount actually received.");
    if (
      p.reference !== undefined &&
      (typeof p.reference !== "string" ||
        p.reference.length > 200 ||
        /[\u0000-\u001f]/.test(p.reference))
    )
      throw Error(
        "Use a single-line payment reference of at most 200 characters.",
      );
    total += cents(p.amount);
  }
  if (total > cents(due))
    throw Error("Amount received cannot exceed the current outstanding.");
  return { amount: total / 100, remaining: (cents(due) - total) / 100 };
}
