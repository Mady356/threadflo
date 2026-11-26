const assert = require("node:assert/strict");
const {
  orderCheckoutFixture,
} = require("./fixtures/order-invoice-checkout.cjs");
const { id } = require("./fixtures/design-fidelity.cjs");
const { require: tsx } = require("tsx/cjs/api");
const {
  orderCheckoutSourceId,
  readOrderCheckoutSource,
  orderCheckoutPresentation,
} = tsx("../lib/threadflo/order-checkout-presentation.ts", __filename);
for (const kind of ["combined", "partial", "remaining", "held"]) {
  const f = orderCheckoutFixture(kind),
    before = JSON.stringify(f),
    state = readOrderCheckoutSource(f.state, f.visit),
    model = orderCheckoutPresentation(f.visit, state);
  assert.equal(model.kind, kind === "held" ? "partial" : kind);
  assert.equal(model.applied, f.applied);
  assert.equal(model.remainingCustom, ["partial", "held"].includes(kind));
  assert.deepEqual(
    model.priorAllocation,
    kind === "remaining" ? { reference: "SI-0101", amount: 2000 } : null,
  );
  assert.equal(
    model.groups.reduce((sum, row) => sum + row.amount, 0),
    f.total,
  );
  assert.equal(
    JSON.stringify(f),
    before,
    "display must not allocate money or change source",
  );
  for (const change of [
    (x) => (x.order.id = id(1)),
    (x) => (x.order.entity = id(2)),
    (x) => x.order.revision++,
    (x) => (x.order.customer.id = id(4)),
    (x) => (x.advances[0].remaining = 0),
  ]) {
    const invalid = structuredClone(f.state);
    change(invalid);
    assert.throws(() => readOrderCheckoutSource(invalid, f.visit));
  }
  const actualPrice = structuredClone(f.visit);
  actualPrice.document.lines[0].rate = 1234;
  assert.equal(
    orderCheckoutPresentation(actualPrice, state).groups[0].amount,
    model.groups[0].amount + (1234 - f.visit.document.lines[0].rate),
  );
  for (const change of [
    (v) => (v.document.h.freight = 1),
    (v) => v.payments.push({ id: id(6), mode: "Cash", amount: 1 }),
    (v) => (v.credits = [{ id: id(7), amount: 1 }]),
    (v) => (v.document.lines[0].priceKnown = false),
    (v) => (v.document.lines[0].sourceSalesOrderId = id(8)),
  ]) {
    const complex = structuredClone(f.visit);
    change(complex);
    assert.equal(orderCheckoutSourceId(complex), null);
  }
}
const customFirst = orderCheckoutFixture("combined");
customFirst.visit.document.lines = customFirst.visit.document.lines.filter(
  (line) => line.sourceSalesOrderLineId === customFirst.state.order.lines[2].id,
);
assert.equal(
  orderCheckoutPresentation(
    customFirst.visit,
    readOrderCheckoutSource(customFirst.state, customFirst.visit),
  ).selectionLabel,
  "selected",
  "A custom-first partial allocation is not falsely called ready-made",
);
assert.equal(
  orderCheckoutPresentation(
    customFirst.visit,
    readOrderCheckoutSource(customFirst.state, customFirst.visit),
  ).remainingCustom,
  false,
);
for (const change of [
  (source) => (source.advanceUsage[0].visitId = id(39901)),
  (source) => (source.advanceUsage[0].reference = "SI-NOT-THE-LINKED-INVOICE"),
  (source) => (source.advanceUsage[0].amount = 2001),
  (source) => (source.advanceUsage[0].amount = 0),
  (source) => source.advanceUsage.push(structuredClone(source.advanceUsage[0])),
]) {
  const f = orderCheckoutFixture("remaining");
  change(f.state);
  assert.equal(
    orderCheckoutPresentation(
      f.visit,
      readOrderCheckoutSource(f.state, f.visit),
    ).priorAllocation,
    null,
    "Unlinked, duplicated or financially unproved history must not name a prior advance allocation",
  );
}
const laterReady = orderCheckoutFixture("partial");
laterReady.state.order.lines[2].invoiced = 2;
laterReady.state.invoices = [
  {
    visitId: id(39100),
    lineId: laterReady.state.order.lines[2].id,
    quantity: 2,
    reference: "SI-actual-prior",
    invoiceLineId: id(39101),
    handed: 0,
    returned: 0,
  },
];
assert.equal(
  orderCheckoutPresentation(
    laterReady.visit,
    readOrderCheckoutSource(laterReady.state, laterReady.visit),
  ).selectionLabel,
  "selected",
  "A later ready-made allocation is not falsely called custom",
);
console.log(
  "PASS strict F checkout projection: four real-source contexts, actual draft rates, no mutation, foreign/customer/revision/advance guards and complete-checkout fallback.",
);
