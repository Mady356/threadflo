import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  newExchangeVisit,
  exchangeSelectionValue,
  exchangeFormNode,
} from "../lib/threadflo/sales-exchange-draft";
import {
  exchangeRecordSettlement,
  validExchangePage,
} from "../lib/threadflo/sales-exchange-display";
import type { Bootstrap } from "../lib/workspace-bootstrap";
import type { SalesExchangeLink } from "../lib/threadflo/sales-exchange-links";
const require = createRequire(import.meta.url);
const {
  source,
  returnDocument,
} = require("./fixtures/sales-return-source.cjs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const original = source();
const workspace = {
  user: { id: "u-owner", role: "owner" },
  business: initialStore.businessGroup,
  entities: initialStore.companyEntities,
  locations,
  activeEntityId: entity,
} as Bootstrap;
const before = JSON.stringify(original);
const visit = newExchangeVisit(workspace, "u-owner", id(26000), original);
assert.equal(
  JSON.stringify(original),
  before,
  "Original issued source remains immutable",
);
assert.equal(visit.exchange?.sourceRevision, 2);
assert.equal(visit.document.h.godown, location);
assert.equal(visit.document.h.party, original.customer_id);
assert.equal(visit.document.h.issued_invoice_number, undefined);
assert.equal(visit.document.taxSnapshot, undefined);
assert.equal(visit.document.lines.length, 0);
assert.equal(visit.payments.length, 0);
assert.throws(
  () =>
    newExchangeVisit(
      { ...workspace, activeEntityId: id(9) },
      "u-owner",
      id(26000),
      original,
    ),
  /not available/,
);
const selected = {
  id: original.lines[0].id,
  quantity: 1,
  condition: "Sellable",
  disposition: "Back to sale",
};
assert.deepEqual(exchangeSelectionValue(original, [selected]), {
  amount: 1050,
  issue: "",
});
assert.match(
  exchangeSelectionValue(original, [selected, selected]).issue,
  /twice/,
);
assert.match(
  exchangeSelectionValue(original, [{ ...selected, quantity: 0.5 }]).issue,
  /whole/,
);
assert.match(
  exchangeSelectionValue(original, [{ ...selected, quantity: 3 }]).issue,
  /quantity changed/,
);
const corrected = structuredClone(original);
corrected.adjusted = 100;
corrected.lines[0].returned = 1;
corrected.remainingLineBasis = [
  {
    lineId: selected.id,
    quantity: 2,
    returned: 1,
    kept: 1,
    components: {
      amount: 95000,
      taxable: 90476,
      cgst: 2262,
      sgst: 2262,
      utgst: 0,
      igst: 0,
      reverseCharge: 0,
    },
  },
];
assert.equal(
  exchangeSelectionValue(corrected, [selected]).amount,
  950,
  "Corrected kept-unit basis, never original price",
);
corrected.remainingLineBasis = undefined;
assert.match(
  exchangeSelectionValue(corrected, [selected]).issue,
  /could not be verified/,
);
assert.equal(exchangeFormNode([], false, 0, ""), "2523:11413");
assert.equal(
  exchangeFormNode([{ ...selected, condition: "" }], false, 0, ""),
  "2523:11424",
);
assert.equal(exchangeFormNode([selected], true, 900, "UPI"), "2523:11556");
const r = returnDocument(original);
r.outcome = "Exchange";
const link: SalesExchangeLink = {
  operationId: id(26001),
  date: "2026-11-22",
  originalVisitId: original.id,
  returnEventId: r.event_id,
  returnReference: r.reference,
  returnDocument: r,
  replacementVisitId: visit.id,
  replacementInvoice: "SI-1126",
  replacementTotal: 1050,
  customer: "Aditi Sharma",
  replacementLines: [
    {
      lineId: id(26002),
      name: "Cotton kurta",
      code: "CK18",
      colour: "Navy",
      size: "L",
      quantity: 1,
      unit: "pcs",
      amount: 1050,
    },
  ],
  payments: [],
};
assert.equal(exchangeRecordSettlement(link, visit.id)?.received, 0);
assert.equal(exchangeRecordSettlement(link, visit.id)?.settledValue, 1050);
assert.equal(
  exchangeRecordSettlement(link, visit.id)?.settlementLabel,
  "Settled · Exchange credit",
);
assert.equal(exchangeRecordSettlement(link, original.id), null);
const topup = {
  ...link,
  replacementTotal: 1950,
  payments: [
    { id: id(26003), method: "UPI" as const, amount: 900, reference: null },
  ],
};
assert.equal(
  exchangeRecordSettlement(topup, visit.id)?.received,
  900,
  "Credit is not cash received",
);
assert.equal(exchangeRecordSettlement(topup, visit.id)?.settledValue, 1950);
assert(
  validExchangePage(
    { available: true, links: [link], next: null },
    original.id,
    0,
  ),
);
assert(
  !validExchangePage(
    { available: true, links: [link, link], next: null },
    original.id,
    0,
  ),
);
assert(
  !validExchangePage(
    { available: true, links: [link], next: 30 },
    original.id,
    0,
  ),
);
assert(
  !validExchangePage(
    {
      available: true,
      links: [{ ...link, replacementVisitId: original.id }],
      next: null,
    },
    original.id,
    0,
  ),
);
console.log(
  "PASS Exchange source immutability, fresh defaults, exact scope, cumulative/whole-unit caps, corrected kept-unit value, native state mapping, actual receipt vs exchange settlement, strict linked history paging.",
);
