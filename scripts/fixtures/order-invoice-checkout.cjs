/* Explicit fictional DTOs; no production/customer evidence. */
const { id, entity, location } = require("./design-fidelity.cjs");
const { source } = require("./sales-return-source.cjs");
const { fulfilmentFixture } = require("./sales-fulfilment-v2.cjs");
function orderCheckoutFixture(kind = "combined") {
  const f = fulfilmentFixture(
    kind === "remaining"
      ? "lastready"
      : kind === "partial"
        ? "partial"
        : "ready",
  );
  const s = f.state;
  s.sourceProjectionVersion = 1;
  if (kind === "held") {
    s.preference = "partial";
    s.pieces = s.pieces.slice(0, 3);
  }
  if (kind !== "remaining")
    s.advances = [
      {
        id: id(2470),
        amount: 3000,
        remaining: 3000,
        method: "UPI",
        reference: "RC-0900",
        date: "2026-11-20",
      },
    ];
  const record = source(),
    v = record.document;
  v.status = "active";
  v.revision = 3;
  record.status = "active";
  record.revision = 3;
  v.document.h.party = s.order.customer.id;
  v.document.h.draft_state = "active";
  delete v.document.h.issued_invoice_number;
  const profile = v.document.lines[0].tax_profile;
  const eligible = s.pieces.filter((_, i) =>
    kind === "partial" ? i < 3 : true,
  );
  v.document.lines = eligible.map((piece, n) => {
    const demand =
      s.order.lines.find((line) => line.id === piece.allocated_line) ||
      s.order.lines[n < 2 ? 0 : 1];
    return {
      id: id(39000 + n),
      pid: piece.product_id,
      name: demand.name,
      code: demand.code,
      qty: 1,
      unit: "pcs",
      rate: demand.estimatedRate,
      priceKnown: true,
      tax_profile: profile,
      stockId: piece.id,
      stockRevision: piece.revision,
      stockBarcode: piece.barcode,
      pieceColour: piece.colour,
      pieceSize: piece.size,
      sourceSalesOrderId: s.order.id,
      sourceSalesOrderLineId: demand.id,
      sourceSalesOrderRevision: s.order.revision,
    };
  });
  const applied =
    kind === "combined" ? 3000 : kind === "remaining" ? 1000 : 2000;
  v.advanceAllocations = [{ id: id(2470), amount: applied }];
  const total = v.document.lines.reduce(
    (sum, line) => sum + line.qty * line.rate,
    0,
  );
  v.payments = [{ id: id(39020), mode: "UPI", amount: total - applied }];
  const { saleTax } = require("tsx/cjs/api").require(
    "../../lib/tax/sales.ts",
    __filename,
  );
  const tax = saleTax(v.document);
  assertTax(tax);
  v.document.taxSnapshot = tax.snapshot;
  Object.assign(record, {
    sale_id: null,
    invoice_number: null,
    total,
    paid: 0,
    returned: 0,
    balance_due: total,
    events: [],
    receipts: [],
    lines: [],
    fulfilled: false,
  });
  return { state: s, record, visit: v, total, applied };
}
function assertTax(tax) {
  if (tax.issues.length) throw Error(JSON.stringify(tax.issues));
}
module.exports = { orderCheckoutFixture };
