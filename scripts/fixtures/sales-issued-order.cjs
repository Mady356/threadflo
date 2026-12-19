const { invoice } = require("./sales-issued.cjs");
const { id, entity, initialStore } = require("./design-fidelity.cjs");
const { saleTax } = require("tsx/cjs/api").require(
  "../../lib/tax/sales.ts",
  __filename,
);
function issuedOrder(mode = "combined", { originalReceipt = false } = {}) {
  const record = invoice(),
    n = mode === "combined" ? 28500 : mode === "first" ? 28600 : 28700,
    orderId = id(28400),
    ready = id(28401),
    kids = id(28402),
    custom = id(28403),
    visitId = id(n);
  const old = record.document.document.lines[0],
    rows = [];
  function add(i, source, name, rate, barcode, customItem = false) {
    rows.push({
      ...old,
      id: id(n + i),
      qty: 1,
      name,
      rate,
      variant: "",
      stockId: id(n + 100 + i),
      stockBarcode: barcode,
      sourceSalesOrderId: orderId,
      sourceSalesOrderLineId: source,
      sourceSalesOrderRevision: 3,
      custom: customItem,
    });
  }
  if (mode !== "last") {
    add(
      1,
      ready,
      mode === "combined" ? "Ready-made" : "Cotton kurtas",
      1050,
      "TF-001A",
    );
    add(
      2,
      ready,
      mode === "combined" ? "Ready-made" : "Cotton kurtas",
      1050,
      "TF-001B",
    );
    add(
      3,
      kids,
      mode === "combined" ? "Ready-made" : "Kids shirt",
      630,
      "TF-002C",
    );
  }
  if (mode !== "first") {
    add(4, custom, "Custom lehengas", 4000, "TF-003D", true);
    add(5, custom, "Custom lehengas", 4000, "TF-003E", true);
  }
  const total = mode === "combined" ? 10730 : mode === "first" ? 2730 : 8000,
    advance = mode === "combined" ? 3000 : mode === "first" ? 2000 : 1000,
    number =
      mode === "combined"
        ? "SI-0103"
        : mode === "first"
          ? "SI-0101"
          : "SI-0102";
  record.id = visitId;
  record.document.id = visitId;
  record.document.document.id = visitId;
  record.document.document.lines = rows;
  Object.assign(record.document.document.h, {
    sale_type: "Retail",
    customer_name: "Aditi Sharma",
    mobile: "0000001234",
    date: "2026-11-22",
    discount_ch: 0,
    issued_invoice_number: number,
  });
  record.invoice_number = number;
  record.total = total;
  record.paid = total;
  record.balance_due = 0;
  record.created_at = "2026-11-22T10:00:00Z";
  record.document.payments = [{ mode: "UPI", amount: total - advance }];
  record.document.advanceAllocations = [{ id: id(28410), amount: advance }];
  const tax = saleTax(record.document.document);
  if (tax.issues.length) throw Error("Bad fictional order tax");
  record.document.document.taxSnapshot = tax.snapshot;
  record.lines = rows.map((l) => ({
    id: l.id,
    snapshot: l,
    quantity: 1,
    handed: 0,
    returned: 0,
    total: l.rate,
    task_id: null,
    readiness: "Ready",
  }));
  record.receipts = [
    {
      id: id(n + 50),
      event_id: id(n + 51),
      mode: "UPI",
      amount: total - advance,
      status: "staff_recorded",
      created_at: record.created_at,
    },
    {
      id: id(n + 52),
      event_id: id(n + 51),
      mode: "Advance applied",
      amount: advance,
      status: "applied",
      created_at: record.created_at,
    },
  ];
  if (originalReceipt) {
    const payment = record.receipts[0];
    const collection = record.collections[0];
    record.collections = [{
      ...collection,
      event_id: payment.event_id,
      created_at: payment.created_at,
      accounting_date: payment.created_at.slice(0, 10),
      amount: payment.amount,
      due_before: payment.amount,
      due_after: 0,
      actual_received_total: payment.amount,
      snapshot: {
        ...collection.snapshot,
        invoice: number,
        customer: record.document.document.h.customer_name,
        methods: [{ mode: payment.mode, amount: payment.amount, reference: "" }],
        origin: "invoice_issue",
      },
    }];
  } else {
    record.collections = [];
  }
  const order = {
    id: orderId,
    entity,
    reference: "SO-2072",
    revision: 3,
    status: "open",
    customer: { id: id(980), name: "Aditi Sharma", phone: "0000001234" },
    neededBy: "",
    lines: [
      {
        id: ready,
        kind: "ready",
        productId: initialStore.products[0].id,
        name: "Cotton kurtas",
        code: "CK18",
        colour: "",
        quantity: 2,
        unit: "pcs",
        estimatedRate: 1050,
        fulfilment: "Ready",
        instructions: "",
        instructionVersion: 1,
        invoiced: mode === "last" ? 2 : 2,
        cancelled: 0,
      },
      {
        id: kids,
        kind: "ready",
        productId: initialStore.products[0].id,
        name: "Kids shirt",
        code: "KS14",
        colour: "",
        quantity: 1,
        unit: "pcs",
        estimatedRate: 630,
        fulfilment: "Ready",
        instructions: "",
        instructionVersion: 1,
        invoiced: 1,
        cancelled: 0,
      },
      {
        id: custom,
        kind: "custom",
        name: "Custom lehengas",
        code: "LH12",
        colour: "",
        quantity: 2,
        unit: "pcs",
        estimatedRate: 4000,
        fulfilment: "Make",
        instructions: "",
        instructionVersion: 1,
        invoiced: mode === "first" ? 0 : 2,
        cancelled: 0,
      },
    ],
  };
  const current = {
    id: record.id,
    reference: number,
    amount: total,
    invoiceTotal: total,
    quantity: rows.length,
    ready: mode === "last" ? 0 : 3,
    custom: mode === "first" ? 0 : 2,
    handed: 0,
    returned: 0,
    paid: total,
    due: 0,
    date: record.created_at,
    advance,
    invoiceAdvance: advance,
    invoiceCredit: 0,
    methods: [{ method: "UPI", amount: total - advance }],
  };
  const previous = {
    id: id(28600),
    reference: "SI-0101",
    amount: 2730,
    invoiceTotal: 2730,
    quantity: 3,
    ready: 3,
    custom: 0,
    handed: 0,
    returned: 0,
    paid: 2730,
    due: 0,
    date: "2026-11-21T10:00:00Z",
    advance: 2000,
    invoiceAdvance: 2000,
    invoiceCredit: 0,
    methods: [{ method: "UPI", amount: 730 }],
  };
  const page = {
    version: 1,
    snapshot: "b".repeat(32),
    order,
    total: mode === "first" ? 2730 : 10730,
    quantity: mode === "first" ? 3 : 5,
    handed: 0,
    returned: 0,
    containsUnrelatedItems: false,
    next: null,
    invoices: mode === "last" ? [previous, current] : [current],
  };
  const advancePage = {
    version: 1,
    fulfilmentRevision: 3,
    order,
    received: 3000,
    applied: mode === "first" ? 2000 : 3000,
    remaining: mode === "first" ? 1000 : 0,
    snapshot: "c".repeat(32),
    next: null,
    events: [
      {
        id: id(28410),
        kind: "received",
        amount: 3000,
        recordedAt: "2026-11-20T10:00:00Z",
        date: "2026-11-20",
        method: "UPI",
        reference: "Fictional original SO receipt",
        visitId: null,
        invoiceOrdinal: 0,
        remainingAfter: 3000,
        balanceExact: true,
        quantities: {},
        ready: 0,
        custom: 0,
      },
      ...(mode === "last"
        ? [
            {
              id: id(28651),
              kind: "applied",
              amount: 2000,
              recordedAt: "2026-11-21T10:00:00Z",
              date: "2026-11-21",
              method: null,
              reference: "SI-0101",
              visitId: id(28600),
              invoiceOrdinal: 1,
              remainingAfter: 1000,
              balanceExact: true,
              quantities: { pcs: 3 },
              ready: 3,
              custom: 0,
            },
          ]
        : []),
      {
        id: id(n + 51),
        kind: "applied",
        amount: advance,
        recordedAt: record.created_at,
        date: "2026-11-22",
        method: null,
        reference: number,
        visitId: record.id,
        invoiceOrdinal: mode === "last" ? 2 : 1,
        remainingAfter: mode === "first" ? 1000 : 0,
        balanceExact: true,
        quantities: { pcs: rows.length },
        ready: current.ready,
        custom: current.custom,
      },
    ],
  };
  return { record, page, advancePage };
}
module.exports = { issuedOrder };
