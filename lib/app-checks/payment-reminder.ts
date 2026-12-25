/** Overdue invoice to a message the person can copy. Pure: no database, nothing sent. */
import { buildFollowups } from "@/lib/intelligence/buyer-followup";
import { cleanText, formatPaise } from "@/lib/intelligence/wholesale-catalogue/text";
import { businessDateOf, isCalendarDate } from "@/lib/threadflo/business-calendar";

export type PaymentReminderInput = {
  visitId: string;
  status: string;
  total: number;
  returned: number;
  /** The outstanding amount exactly as the invoice screen shows it. */
  balance: number;
  invoiceNumber: unknown;
  invoiceDate: unknown;
  dueDate: unknown;
  customerName: unknown;
  saleType: unknown;
  businessName: string;
  /** Today on the business calendar. */
  today: string;
};

export type PaymentReminderView = {
  /** Paise, so the screen can drop an answer that no longer matches its own figure. */
  balancePaise: number;
  detail: string;
  context: string;
  overdue: string;
  message: string;
};

const paise = (value: number) => Math.round(value * 100);

export function paymentReminder(input: PaymentReminderInput): PaymentReminderView | null {
  const { total, returned, balance, today } = input;
  if (input.status !== "confirmed" || ![total, returned, balance].every(Number.isFinite)) return null;
  if (balance <= 0 || balance > total || returned >= total || !isCalendarDate(input.dueDate)) return null;
  const date = businessDateOf(typeof input.invoiceDate === "string" ? input.invoiceDate : null);
  const number = cleanText(input.invoiceNumber, 30).text;
  if (!number || !isCalendarDate(date)) return null;
  const recorded = cleanText(input.customerName, 60).text;
  const name = /^walk-?in\b/i.test(recorded) ? "" : recorded;
  const retail = String(input.saleType || "Retail").toLowerCase() !== "wholesale";
  const result = buildFollowups({
    merchantId: "branch", asOf: today, capturedAt: today,
    access: { receivables: true, orders: false },
    policy: { businessName: input.businessName },
    buyers: [{ id: "buyer", name: retail ? "" : name, contactName: retail ? name : null, kind: retail ? "customer" : "other", credit: null }],
    invoices: [{ id: input.visitId, buyerId: "buyer", number, date, dueDate: input.dueDate, totalPaise: paise(total), status: "open" }],
    // Everything already settled in one figure: money received, returns and corrections.
    // The balance is the screen's own, so the engine cannot arrive at another one.
    payments: [{ id: "settled", buyerId: "buyer", invoiceId: input.visitId, amountPaise: paise(total) - paise(balance), date: today }],
    orders: [],
  });
  const invoice = result.positions[0]?.invoices[0];
  const draft = result.followups.find((row) => row.kind === "payment_reminder")?.draft;
  if (invoice?.state !== "overdue" || !invoice.daysOverdue || !draft) return null;
  const days = `${invoice.daysOverdue} ${invoice.daysOverdue === 1 ? "day" : "days"}`;
  return {
    balancePaise: invoice.balancePaise,
    detail: `${days} overdue · not sent by Threadflo`,
    context: `${number} · ${name || "Walk-in"}`,
    overdue: `${formatPaise(invoice.balancePaise)} · ${days}`,
    message: draft.text,
  };
}
