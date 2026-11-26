const { id, entity, location, initialStore } = require("./design-fidelity.cjs");
const { saleTax } = require("tsx/cjs/api").require(
  "../../lib/tax/sales.ts",
  __filename,
);
function source() {
  const visit = id(23000),
    date = "2026-11-14",
    now = date + "T10:00:00Z";
  const profile = {
    id: id(23002),
    effectiveFrom: "2017-07-01",
    status: "approved",
    hsn: "620442",
    description: "Fictional garment",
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
  const line = {
    id: id(23001),
    pid: initialStore.products[0].id,
    name: "Cotton kurta",
    code: "CK18",
    qty: 2,
    rate: 1050,
    unit: "pcs",
    variant: "Navy / M",
    tax_profile: JSON.stringify(profile),
  };
  const document = {
    id: visit,
    form: "si",
    h: {
      company_entity_id: entity,
      godown: location,
      date,
      sale_type: "Retail",
      customer_name: "Aditi Sharma",
      mobile: "0000001234",
      party: id(980),
      tax_inclusive: true,
      supply_mode: "pickup",
      seller_gstin: "27AAACF1234A1Z3",
      issued_invoice_number: "SI-1125",
    },
    lines: [line],
    conf: {},
    history: [],
  };
  const tax = saleTax(document);
  if (tax.issues.length) throw Error(JSON.stringify(tax.issues));
  document.taxSnapshot = tax.snapshot;
  return {
    id: visit,
    company_entity_id: entity,
    customer_id: id(980),
    status: "confirmed",
    revision: 2,
    sale_id: id(23003),
    invoice_number: "SI-1125",
    total: 2100,
    paid: 2100,
    returned: 0,
    balance_due: 0,
    created_at: now,
    updated_at: now,
    fulfilled: true,
    document: {
      id: visit,
      revision: 2,
      status: "confirmed",
      createdAt: now,
      updatedAt: now,
      operator: "u-owner",
      document,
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
      payments: [],
      noPurchaseReason: "",
    },
    lines: [
      {
        id: line.id,
        snapshot: line,
        quantity: 2,
        handed: 2,
        returned: 0,
        total: 2100,
        task_id: null,
        readiness: "Ready",
      },
    ],
    receipts: [
      {
        id: id(23004),
        event_id: id(23005),
        mode: "UPI",
        amount: 2100,
        status: "staff_recorded",
        created_at: now,
      },
    ],
    events: [],
    credits: [],
    returnDocuments: [],
    returnDocumentsAvailable: true,
    returnDocumentsNext: null,
  };
}
function returnDocument(record, held = false, n = 0) {
  return {
    event_id: id(23100 + n),
    visit_id: record.id,
    reference: n ? "SR-OLDER-" + n : "SR-1125",
    accounting_date: "2026-11-20",
    amount: 1050,
    outcome: "Refund",
    created_at: "2026-11-20T12:00:00Z",
    snapshot: {
      invoice: record.invoice_number,
      customer: "Aditi Sharma",
      locationId: location,
      location: "Main Godown",
      reason: "Recorded immutable return reason",
      lines: [
        {
          resolutionId: id(23200 + n),
          returnId: id(23300 + n),
          lineId: record.lines[0].id,
          name: "Cotton kurta",
          code: "CK18",
          colour: "Navy",
          size: "M",
          unit: "pcs",
          quantity: 1,
          amount: 1050,
          condition: held ? "Damaged" : "Unworn, tags on",
          disposition: held ? "Hold for check" : "Back to sale",
        },
      ],
    },
  };
}
function ledger(document, method) {
  return {
    next: null,
    payables: [
      {
        id: document.event_id,
        visit_id: document.visit_id,
        amount: 1050,
        paid: method ? 1050 : 0,
        remaining: method ? 0 : 1050,
        planned_method: method || "Cash",
        revision: 1,
        accounting_date: "2026-11-20",
        created_at: "2026-11-20T12:00:00Z",
      },
    ],
    payments: method
      ? [
          {
            id: id(23400),
            payable: document.event_id,
            amount: 1050,
            method,
            reference:
              (method === "Bank transfer" ? "UTR" : method.toUpperCase()) +
              "-RF-1125",
            documentReference: "RF-1125",
            date: "2026-11-20",
            created_at: "2026-11-20T12:01:00Z",
          },
        ]
      : [],
  };
}
module.exports = { source, returnDocument, ledger };
