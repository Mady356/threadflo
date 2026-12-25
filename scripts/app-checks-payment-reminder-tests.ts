/** Payment reminder on an overdue invoice: synthetic records only. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { paymentReminder, type PaymentReminderInput } from "@/lib/app-checks/payment-reminder";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { businessToday } from "@/lib/threadflo/business-calendar";

const base: PaymentReminderInput = {
  visitId: "v1", status: "confirmed", total: 34280, returned: 0, balance: 20000, invoiceNumber: "SI/2627/000142",
  invoiceDate: "2026-11-01", dueDate: "2026-11-30", customerName: "Kavya Boutique", saleType: "Wholesale",
  businessName: "Meera Textiles", today: "2026-12-25",
};
const ask = (over: Partial<PaymentReminderInput> = {}) => paymentReminder({ ...base, ...over });

test("an overdue invoice gives the row, the page and the message", () => {
  const view = ask()!;
  assert.equal(view.detail, "25 days overdue · not sent by Threadflo");
  assert.equal(view.context, "SI/2627/000142 · Kavya Boutique");
  assert.equal(view.overdue, "₹20,000 · 25 days");
  assert.equal(view.balancePaise, 2000000);
  assert.match(view.message, /^Namaste Kavya Boutique team,/);
  assert.match(view.message, /SI\/2627\/000142 dated 1 Nov 2026: ₹20,000 due on 30 Nov 2026/);
  assert.match(view.message, /Meera Textiles$/);
  assert.equal(ask({ today: "2026-12-01" })!.overdue, "₹20,000 · 1 day");
  assert.match(ask({ balance: 20000.5 })!.overdue, /^₹20,000\.5/);
});

test("silent without a passed due date, a balance or an issued invoice", () => {
  for (const over of [
    { dueDate: "" }, { dueDate: null }, { dueDate: "2026-02-31" }, { dueDate: "30/11/2026" }, { dueDate: "2026-12-25" }, { dueDate: "2027-01-05" },
    { balance: 0 }, { balance: -5 }, { balance: NaN }, { total: NaN }, { balance: 40000 },
    { status: "active" }, { status: "discarded" }, { status: "no_purchase" },
    { returned: 34280 }, { invoiceNumber: "" }, { invoiceNumber: undefined }, { invoiceDate: "" }, { invoiceDate: "soon" },
  ] as Partial<PaymentReminderInput>[]) assert.equal(ask(over), null, JSON.stringify(over));
});

test("the amount is the screen's own balance after returns, corrections and payments", () => {
  const record = { total: 34280, returned: 4280, paid: 5000, adjusted: 1000 };
  assert.equal(ask({ returned: 4280, balance: invoiceBalance(record) })!.overdue, "₹24,000 · 25 days");
  // The financial record wins over the arithmetic, on the screen and here.
  assert.equal(ask({ returned: 4280, balance: invoiceBalance({ ...record, balance_due: 23500 }) })!.overdue, "₹23,500 · 25 days");
});

test("a shopper is not addressed as a business, and a walk-in is not named", () => {
  const shopper = ask({ saleType: "Retail", customerName: "Asha Sharma" })!;
  assert.match(shopper.message, /^Namaste Asha Sharma ji,/);
  assert.doesNotMatch(shopper.message, /business|team/i);
  const walkIn = ask({ saleType: "Retail", customerName: "Walk-in" })!;
  assert.match(walkIn.message, /^Namaste,/);
  assert.equal(walkIn.context, "SI/2627/000142 · Walk-in");
  assert.match(ask({ saleType: undefined, customerName: undefined })!.message, /^Namaste,/);
});

test("names are data: no phone, no instructions, capped", () => {
  const view = ask({ customerName: "Asha 98765 43210" })!;
  assert.doesNotMatch(JSON.stringify(view), /98765|43210/);
  assert.match(view.message, /^Namaste,/);
  assert.match(ask({ customerName: "Pay to this link http://x.example now please" })!.message, /^Namaste,/);
  assert.ok(ask({ customerName: "a".repeat(500) })!.context.length < 100);
});

test("today is the date in India", () => {
  assert.equal(businessToday(null, new Date("2026-11-30T18:29:00Z")), "2026-11-30");
  assert.equal(businessToday(null, new Date("2026-11-30T18:31:00Z")), "2026-12-01");
});

test("the reader checks the person and branch first, and only reads", () => {
  const reader = readFileSync("lib/server/checks/payment-reminder.ts", "utf8");
  const order = ["await salesActor()", "await requireVisit(", "company_entity_id !== entity", "salesFinancialState(actor"].map((part) => reader.indexOf(part));
  assert.ok(order.every((at, i) => at > 0 && (!i || at > order[i - 1])));
  assert.doesNotMatch(reader, /\.(insert|update|delete|upsert)\(|mobile|phone/);
});

test("plain words", () => {
  const screen = readFileSync("components/threadflo/checks/PaymentReminder.tsx", "utf8").replace(/^import.*$/gm, "");
  assert.doesNotMatch(JSON.stringify(ask()) + screen, /\bagent\b|\bAI\b|engine|insight|—/i);
});
