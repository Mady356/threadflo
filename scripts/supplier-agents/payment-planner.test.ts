import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type PaymentPlanInput,
  planSupplierPayments,
} from "../../lib/intelligence/supplier/payment-planner";
import { INJECTION, assertNoEcho, deepFreeze, load } from "./helpers";

const fixture = load<PaymentPlanInput>("payment-plan");
const ids = (rows: { billId: string }[]) => rows.map((r) => r.billId);

test("stand-alone: explicit bills and a cash range are the whole input; the low figure is used", () => {
  const result = planSupplierPayments(fixture);
  assert.equal(result.kind, "supplier_payment_proposal");
  assert.match(result.label, /^Proposal only\. No payment is initiated/);
  assert.equal(result.status, "proposed");
  assert.deepEqual(result.week, { from: "2026-12-24", to: "2026-12-30" });
  // Lowest low figure inside the week, not the first day's and not the high one.
  assert.deepEqual(result.cashBasis, {
    lowPaise: 7000000,
    highPaise: 12000000,
    lowestOn: "2026-12-27",
    reservePaise: 0,
  });
  assert.deepEqual(result.authorizedActions, []);
  assert.ok(result.caveats.some((c) => c.code === "caller_supplied"));
});

test("pay-this-week list: overdue first, then due this week, within the low figure", () => {
  const result = planSupplierPayments(fixture);
  assert.deepEqual(
    result.payThisWeek.map((p) => [
      p.billId,
      p.why,
      p.payPaise,
      p.payBy,
      p.daysOverdue,
    ]),
    [
      ["B-1", "overdue", 3000000, "2026-12-24", 14],
      ["B-2", "due_this_week", 2500000, "2026-12-27", 0],
    ],
  );
  assert.equal(result.totals.proposedPaise, 5500000);
  assert.equal(result.totals.leftOfLowFigurePaise, 1500000);
  assert.ok(result.totals.proposedPaise <= result.cashBasis!.lowPaise);
});

test("what stays unpaid and until when", () => {
  const result = planSupplierPayments(fixture);
  assert.deepEqual(ids(result.unpaidThisWeek), ["B-3"]);
  const unpaid = result.unpaidThisWeek[0];
  assert.equal(unpaid.staysUnpaidUntilAtLeast, "2026-12-31");
  assert.equal(unpaid.daysOverdueAtWeekEnd, 1);
  assert.equal(unpaid.wouldFitAtHighCashFigure, true);
  assert.match(unpaid.reason, /Part payments are not proposed/);
  assert.ok(result.caveats.some((c) => c.code === "high_figure_not_used"));
  assert.deepEqual(
    result.notDueThisWeek.map((b) => [b.billId, b.staysUnpaidUntil]),
    [
      ["B-6", "2027-01-14"],
      ["B-4", "2027-01-19"],
    ],
  );
});

test("early-payment discounts: taken only when every bill due this week is covered", () => {
  const tight = planSupplierPayments(fixture);
  const b4 = tight.notDueThisWeek.find((b) => b.billId === "B-4")!;
  assert.equal(b4.discount!.taken, false);
  assert.equal(b4.discount!.savingPaise, 20000);
  assert.match(b4.discount!.reason, /due this week is still unpaid/);

  const cash = fixture.cash.map((c) => ({
    ...c,
    lowPaise: c.lowPaise + 4000000,
    highPaise: c.highPaise + 4000000,
  }));
  const roomy = planSupplierPayments({ ...fixture, cash });
  assert.deepEqual(ids(roomy.unpaidThisWeek), []);
  const taken = roomy.payThisWeek.find((p) => p.billId === "B-4")!;
  assert.deepEqual(
    [taken.why, taken.payPaise, taken.payBy, taken.discountSavingPaise],
    ["early_payment_discount", 980000, "2026-12-28", 20000],
  );
  assert.equal(roomy.totals.discountSavingPaise, 20000);
  // B-6's discount runs past this week: listed, not taken.
  const b6 = roomy.notDueThisWeek.find((b) => b.billId === "B-6")!;
  assert.match(b6.discount!.reason, /after this week/);
  assert.ok(roomy.totals.proposedPaise <= roomy.cashBasis!.lowPaise);
});

test("abstains when terms are unknown: the bill is outside the plan, with no guessed date", () => {
  const result = planSupplierPayments(fixture);
  assert.deepEqual(ids(result.termsUnknown), ["B-5"]);
  assert.equal(result.totals.termsUnknownPaise, 600000);
  assert.ok(result.caveats.some((c) => c.code === "terms_unknown"));
  assert.ok(
    ![
      ...result.payThisWeek,
      ...result.unpaidThisWeek,
      ...result.notDueThisWeek,
    ].some((b) => b.billId === "B-5"),
  );
  const noAmount = planSupplierPayments({
    ...fixture,
    bills: [{ ...fixture.bills[0], amountPaise: null }],
  });
  assert.deepEqual(noAmount.payThisWeek, []);
  assert.equal(noAmount.termsUnknown[0].amountPaise, null);
  const vague = planSupplierPayments({
    ...fixture,
    bills: [
      {
        ...fixture.bills[3],
        earlyDiscount: { bps: null, ifPaidBy: "2026-12-28" },
      },
    ],
  });
  assert.ok(vague.caveats.some((c) => c.code === "discount_terms_unclear"));
  assert.equal(vague.notDueThisWeek[0].discount, null);
});

test("abstains when cash is unknown: nothing is proposed and unknown is not zero", () => {
  const result = planSupplierPayments({ ...fixture, cash: [] });
  assert.equal(result.status, "abstained");
  assert.equal(result.cashBasis, null);
  assert.deepEqual(result.payThisWeek, []);
  assert.equal(result.totals.leftOfLowFigurePaise, null);
  assert.deepEqual(ids(result.unpaidThisWeek), ["B-1", "B-2", "B-3"]);
  assert.equal(result.unpaidThisWeek[0].wouldFitAtHighCashFigure, null);
  const conflict = planSupplierPayments({
    ...fixture,
    cash: [{ date: "2026-12-24", lowPaise: 9, highPaise: 1 }],
  });
  assert.equal(conflict.status, "abstained");
  assert.ok(conflict.caveats.some((c) => c.code === "source_conflict"));
});

test("reserve, conflicting terms and repeated bills", () => {
  const reserved = planSupplierPayments({ ...fixture, reservePaise: 4500000 });
  assert.deepEqual(ids(reserved.payThisWeek), ["B-2"]);
  assert.deepEqual(ids(reserved.unpaidThisWeek), ["B-1", "B-3"]);
  const conflict = planSupplierPayments({
    ...fixture,
    bills: [{ ...fixture.bills[0], creditDays: 45 }, fixture.bills[0]],
  });
  assert.equal(conflict.payThisWeek[0].dueDate, "2026-12-10");
  assert.equal(
    conflict.caveats.filter((c) => c.code === "source_conflict").length,
    2,
  );
  assert.equal(conflict.payThisWeek.length, 1);
});

test("supplier text is data; deterministic; fingerprint is the week, revision the content", () => {
  const input = deepFreeze(structuredClone(fixture));
  const a = planSupplierPayments(input);
  assert.deepEqual(a, planSupplierPayments(input));
  const injected = planSupplierPayments({
    ...fixture,
    bills: fixture.bills.map((b, i) =>
      i === 0 ? { ...b, supplier: INJECTION } : b,
    ),
  });
  assert.deepEqual(ids(injected.payThisWeek), ids(a.payThisWeek));
  assert.deepEqual(injected.authorizedActions, []);
  assertNoEcho(injected);
  const changed = planSupplierPayments({
    ...fixture,
    bills: fixture.bills.slice(1),
  });
  assert.equal(changed.fingerprint, a.fingerprint);
  assert.notEqual(changed.revision, a.revision);
  assert.throws(() => planSupplierPayments({ ...fixture, asOf: "" }));
});
