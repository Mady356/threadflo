/* Fictional immutable source packets; no private/customer data or live API. */
const { id, entity, location, initialStore } = require("./design-fidelity.cjs");
const { saleTax } = require("tsx/cjs/api").require(
  "../../lib/tax/sales.ts",
  __filename,
);
const profile = {
  id: id(1700),
  effectiveFrom: "2017-07-01",
  status: "approved",
  hsn: "620442",
  description: "Fictional reviewed garment",
  category: "dress",
  form: "finished garment",
  construction: "woven",
  fibre: "cotton",
  rule: "apparel",
  treatment: "standard",
  source: "manual",
  reference: "Fictional review",
  evidence: "Mocked HTTP only",
};
function invoice(stage = 0, credit = false) {
  const n = credit ? 28100 : 28000,
    visit = id(n),
    day = "2026-11-20",
    h = {
      company_entity_id: entity,
      godown: location,
      date: day,
      due_date: "2026-11-30",
      sale_type: "Wholesale",
      customer_name: "Meera Textiles",
      mobile: "0000007788",
      party: id(980),
      discount_ch: 600,
      tax_inclusive: true,
      supply_mode: "pickup",
      seller_gstin: "27AAACF1234A1Z3",
      issued_invoice_number: credit ? "SI-2057" : "SI-2056",
    };
  const lines = [
    {
      id: id(n + 1),
      pid: initialStore.products[0].id,
      name: "Cotton kurta",
      code: "CK18",
      qty: 20,
      rate: 1000,
      unit: "pcs",
      variant: "Navy / M",
      gst: 5,
      tax_profile: JSON.stringify(profile),
    },
    {
      id: id(n + 2),
      pid: initialStore.products[0].id,
      name: "Kids shirt",
      code: "KS14",
      qty: 20,
      rate: 630,
      unit: "pcs",
      variant: "",
      priceOrigin: "Retail-stock price adjusted for wholesale",
      gst: 5,
      tax_profile: JSON.stringify(profile),
    },
  ];
  const doc = { id: visit, form: "si", h, lines, conf: {}, history: [] },
    tax = saleTax(doc);
  if (tax.issues.length) throw Error(tax.issues.join(","));
  doc.taxSnapshot = tax.snapshot;
  const original = credit
      ? []
      : [
          { mode: "UPI", amount: 10000 },
          { mode: "Bank transfer", amount: 2000 },
        ],
    receipts = [],
    collections = [];
  function add(ordinal, reference, methods, date, before, after, origin) {
    const event = id(n + 10 + ordinal),
      amount = methods.reduce((s, m) => s + m.amount, 0);
    methods.forEach((m, i) =>
      receipts.push({
        id: id(n + 30 + ordinal * 5 + i),
        event_id: event,
        mode: m.mode,
        amount: m.amount,
        status: "staff_recorded",
        created_at: date + "T10:00:00Z",
      }),
    );
    collections.push({
      event_id: event,
      reference,
      accounting_date: date,
      amount,
      due_before: before,
      due_after: after,
      actual_received_total: 32000 - after,
      created_at: date + "T10:00:00Z",
      snapshot: {
        invoice: h.issued_invoice_number,
        customer: h.customer_name,
        customerPhone: h.mobile,
        issuer: "Example Studio",
        recordedBy: "Staff",
        locationId: location,
        location: "Main Godown",
        methods: methods.map((m) => ({ ...m, reference: m.reference || "" })),
        verification: "staff_recorded",
        ...(origin ? { origin: "invoice_issue" } : {}),
      },
    });
  }
  if (!credit) add(0, "RC-8198", original, day, 32000, 20000, true);
  if (stage >= 1)
    add(
      1,
      credit ? "RC-8203" : "RC-8201",
      [
        {
          mode: credit ? "Bank transfer" : "Cash",
          amount: credit ? 12000 : 8000,
          reference: credit ? "UTR 8203" : "",
        },
      ],
      credit ? "2026-11-22" : "2026-11-21",
      credit ? 32000 : 20000,
      credit ? 20000 : 12000,
      false,
    );
  if (stage >= 2 && !credit)
    add(
      2,
      "RC-8202",
      [{ mode: "Bank transfer", amount: 12000, reference: "UTR 7281" }],
      "2026-11-22",
      12000,
      0,
      false,
    );
  const paid = receipts.reduce((s, r) => s + r.amount, 0),
    now = day + "T10:00:00Z";
  return {
    id: visit,
    company_entity_id: entity,
    customer_id: id(980),
    status: "confirmed",
    revision: 2 + stage,
    sale_id: id(n + 5),
    invoice_number: h.issued_invoice_number,
    total: 32000,
    paid,
    returned: 0,
    balance_due: 32000 - paid,
    created_at: now,
    updated_at: now,
    fulfilled: true,
    collectionDocumentsAvailable: true,
    collections,
    document: {
      id: visit,
      revision: 2 + stage,
      status: "confirmed",
      createdAt: now,
      updatedAt: now,
      operator: "u-owner",
      document: doc,
      context: { buyingFor: "", age: "", occasion: "", budget: "" },
      reactions: {},
      requests: [],
      filters: {
        query: "",
        category: "",
        occasion: "",
        liked: false,
        maxPrice: "",
      },
      view: "bill",
      scroll: 0,
      payments: original,
      noPurchaseReason: "",
    },
    lines: lines.map((l) => ({
      id: l.id,
      snapshot: l,
      quantity: l.qty,
      handed: l.qty,
      returned: 0,
      total: tax.snapshot.lines.find((t) => t.id === l.id).amount / 100,
      task_id: null,
      readiness: "Ready",
    })),
    receipts,
    events: [],
  };
}
/** A real-shaped, separately linked price correction. Original invoice/tax
 * snapshots remain byte-identical; only the actual remaining debt and last
 * receipt differ. This is a fictional intercepted source, never an app fallback. */
function correctedInvoice(stage = 0) {
  const record = invoice(stage);
  record.adjusted = 100;
  record.amountCorrections = [
    {
      id: id(28900),
      reference: "ADJ-0312",
      amount: 100,
      balanceReduction: 100,
      balanceAfter: 19900,
      date: "2026-11-20",
      reason: "Agreed price correction",
      settlement: "balance",
    },
  ];
  if (stage >= 1) {
    record.collections[1].due_before = 19900;
    record.collections[1].due_after = 11900;
  }
  if (stage >= 2) {
    const last = record.collections.at(-1);
    last.amount = 11900;
    last.due_before = 11900;
    last.snapshot.methods[0].amount = 11900;
    last.actual_received_total = 31900;
    record.receipts.at(-1).amount = 11900;
    record.paid = 31900;
  }
  record.balance_due = Math.max(0, 32000 - record.paid - 100);
  return record;
}
module.exports = { invoice, correctedInvoice };
