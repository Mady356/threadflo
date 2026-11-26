const { id, entity, location, initialStore } = require("./design-fidelity.cjs");
const { source, returnDocument } = require("./sales-return-source.cjs");
const { saleTax } = require("tsx/cjs/api").require(
  "../../lib/tax/sales.ts",
  __filename,
);
function original(held = false) {
  const record = source(),
    sr = returnDocument(record, held);
  sr.outcome = "Store credit";
  record.returned = 1050;
  record.lines[0].returned = 1;
  record.returnDocuments = [sr];
  return record;
}
function creditDocument(record) {
  const sr = record.returnDocuments[0];
  return {
    event_id: sr.event_id,
    visit_id: record.id,
    customer_id: id(980),
    reference: "SC-1125",
    accounting_date: "2026-11-20",
    amount: 1050,
    remaining: 1050,
    source_kind: "return",
    snapshot: {
      invoice: "SI-1125",
      returnReference: sr.reference,
      customer: "Aditi Sharma",
      lines: sr.snapshot.lines.map(
        ({ name, code, colour, size, quantity, unit }) => ({
          name,
          code,
          colour,
          size,
          quantity,
          unit,
        }),
      ),
      grants: [
        { id: sr.snapshot.lines[0].resolutionId, kind: "return", amount: 1050 },
      ],
    },
    created_at: "2026-11-20T12:00:00Z",
  };
}
function target(active = true, applied = false, number = 25000) {
  const record = source(),
    visit = id(number),
    stock = initialStore.inventoryUnits[0],
    line = {
      ...record.document.document.lines[0],
      id: id(number + 1),
      name: "Festive kurta",
      qty: 1,
      rate: 1950,
      variant: "Rust / M",
      pieceColour: "Rust",
      pieceSize: "M",
      requestedColour: "Rust",
      requestedSize: "M",
      stockId: stock.id,
      stockBarcode: stock.barcode,
      pieceRevision: 0,
      priceKnown: true,
      handover: "Take now",
      handoverExplicit: true,
    };
  const doc = record.document.document;
  Object.assign(doc, { id: visit, lines: [line] });
  delete doc.h.issued_invoice_number;
  doc.h.date = "2026-11-20";
  doc.h.draft_state = "active";
  if (!active) doc.h.issued_invoice_number = applied ? "SI-1140" : "SI-1141";
  const tax = saleTax(doc);
  if (tax.issues.length) throw Error(JSON.stringify(tax.issues));
  doc.taxSnapshot = tax.snapshot;
  Object.assign(record, {
    id: visit,
    status: active ? "active" : "confirmed",
    total: 1950,
    returned: 0,
    paid: active ? 0 : 1950,
    balance_due: 0,
    invoice_number: active ? undefined : doc.h.issued_invoice_number,
    returnDocuments: [],
  });
  Object.assign(record.document, {
    id: visit,
    status: record.status,
    view: "items",
    credits: applied
      ? [
          {
            id: original().returnDocuments[0].snapshot.lines[0].resolutionId,
            kind: "return",
            amount: 1050,
          },
        ]
      : [],
    payments: active
      ? []
      : [{ id: id(number + 2), mode: "UPI", amount: applied ? 900 : 1950 }],
  });
  record.lines = [
    {
      id: line.id,
      snapshot: line,
      quantity: 1,
      handed: active ? 0 : 1,
      returned: 0,
      total: 1950,
      readiness: "Ready",
      task_id: null,
    },
  ];
  record.receipts = active
    ? []
    : [
        {
          id: id(number + 3),
          event_id: id(number + 4),
          mode: "UPI",
          amount: applied ? 900 : 1950,
          status: "staff_recorded",
          created_at: "2026-11-20T13:00:00Z",
        },
        ...(applied
          ? [
              {
                id: id(number + 5),
                event_id: id(number + 4),
                mode: "Return credit",
                amount: 1050,
                status: "staff_recorded",
                created_at: "2026-11-20T13:00:00Z",
              },
            ]
          : []),
      ];
  return record;
}
function accountPacket(visit = null, used = false, held = false) {
  const record = original(held),
    document = creditDocument(record),
    targetRecord = target(false, true);
  if (used) document.remaining = 0;
  return {
    version: 1,
    documentVersion: 1,
    entity,
    customer: id(980),
    visit,
    available: used ? 0 : 1050,
    documents: !visit || visit === record.id ? [document] : [],
    allocations: used
      ? [
          {
            event_id: id(25004),
            grant_id: document.snapshot.grants[0].id,
            document_event_id: document.event_id,
            reference: document.reference,
            source_visit_id: record.id,
            target_visit_id: targetRecord.id,
            target_invoice: "SI-1140",
            amount: 1050,
            date: "2026-11-20",
            created_at: "2026-11-20T13:00:00Z",
            items: [
              {
                name: "Festive kurta",
                code: "FK20",
                colour: "Rust",
                size: "M",
                quantity: 1,
                unit: "pcs",
              },
            ],
          },
        ]
      : [],
    next: null,
  };
}
function grants(used = false) {
  const d = creditDocument(original());
  return {
    version: 1,
    documentVersion: 1,
    credits: used
      ? []
      : [
          {
            id: d.snapshot.grants[0].id,
            kind: "return",
            remaining: 1050,
            source_id: d.visit_id,
            reference: "SI-1125",
            created_at: d.created_at,
            documentReference: d.reference,
            documentEvent: d.event_id,
            returnReference: "SR-1125",
          },
        ],
  };
}
module.exports = { original, creditDocument, target, accountPacket, grants };
