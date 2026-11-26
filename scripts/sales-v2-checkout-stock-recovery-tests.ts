import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  checkoutRecoveryTarget,
  readCheckoutRecoveryStock,
  retainedCheckoutChoice,
  applyCheckoutRecoveryChoice,
  checkoutStockDisplayKey,
} from "../lib/threadflo/sales-checkout-stock-recovery";
const require = createRequire(import.meta.url),
  { source } = require("./fixtures/sales-return-source.cjs"),
  { id, location, initialStore } = require("./fixtures/design-fidelity.cjs");
async function main() {
  const visit = source().document;
  visit.status = "active";
  visit.document.lines = [
    {
      ...visit.document.lines[0],
      qty: 1,
      stockId: id(39001),
      stockBarcode: "TF-A",
      stockRevision: 0,
    },
    {
      ...visit.document.lines[0],
      id: id(39002),
      qty: 1,
      stockId: id(39003),
      stockBarcode: "TF-B",
      stockRevision: 0,
    },
  ];
  visit.payments = [{ id: id(39004), mode: "UPI", amount: 2100 }];
  const before = structuredClone(visit),
    line = visit.document.lines[0],
    piece = {
      id: id(39001),
      productId: line.pid,
      barcode: "TF-A",
      quantity: 1,
      colour: "Navy",
      size: "M",
      revision: 2,
      unit: "pcs",
      serialized: true,
      retailPreset: 9999,
    };
  const displayKey = checkoutStockDisplayKey(visit);
  const metadataOnly = structuredClone(visit);
  metadataOnly.revision++;
  metadataOnly.payments[0].amount = 1050;
  metadataOnly.document.lines[0].rate = 9999;
  assert.equal(
    checkoutStockDisplayKey(metadataOnly),
    displayKey,
    "Read-only recovery display context survives autosave and explicit money/rate review without controlling them",
  );
  for (const change of [
    (v: typeof visit) => {
      v.id = id(39901);
    },
    (v: typeof visit) => {
      v.document.h.company_entity_id = id(39902);
    },
    (v: typeof visit) => {
      v.document.h.party = id(39903);
    },
    (v: typeof visit) => {
      v.document.h.godown = id(39904);
    },
    (v: typeof visit) => {
      v.document.lines[0].qty = 2;
    },
    (v: typeof visit) => {
      v.document.lines[0].stockId = id(39905);
    },
    (v: typeof visit) => {
      v.document.lines[0].stockRevision = 3;
    },
    (v: typeof visit) => {
      v.document.lines[0].id = id(39906);
    },
    (v: typeof visit) => {
      v.document.lines[0].pid = id(39907);
    },
    (v: typeof visit) => {
      v.document.lines[0].unit = "m";
    },
  ]) {
    const changed = structuredClone(visit);
    change(changed);
    assert.notEqual(
      checkoutStockDisplayKey(changed),
      displayKey,
      "Another actual source/cart/scope cannot inherit a stock-recovery display label",
    );
  }
  const fetcher = (async () =>
    new Response(JSON.stringify({ pieces: [piece], hasMore: false }), {
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  const rows = await readCheckoutRecoveryStock(
      visit,
      "stock changed",
      [{ id: location, name: "Main Godown" }],
      { fetcher },
    ),
    choices = retainedCheckoutChoice(visit, "stock changed", rows[0]);
  assert.equal(choices.length, 1);
  assert.equal(choices[0].pieceId, piece.id);
  const target = checkoutRecoveryTarget(visit, "stock changed")!;
  const next = applyCheckoutRecoveryChoice(
    visit.document.lines,
    target.group.map((row) => row.id),
    choices,
  );
  assert.equal(next.length, 1);
  assert.equal(next[0].qty, 1);
  assert.equal(next[0].stockRevision, 2);
  assert.equal(
    next[0].rate,
    1050,
    "Actual source preset must not silently reprice agreed invoice rate",
  );
  assert.deepEqual(
    visit,
    before,
    "Reading and staging a choice must not mutate original receipts/stock/draft",
  );
  assert.equal(
    visit.payments[0].amount,
    2100,
    "Trimming stock must never invent a cash refund or reduce actual UPI received",
  );
  await assert.rejects(
    readCheckoutRecoveryStock(
      visit,
      "stock changed",
      [{ id: location, name: "Main Godown" }],
      {
        fetcher: (async () =>
          new Response(JSON.stringify({ pieces: [null] }))) as typeof fetch,
      },
    ),
    /verified/,
  );
  await assert.rejects(
    readCheckoutRecoveryStock(
      visit,
      "stock changed",
      [{ id: location, name: "Main Godown" }],
      {
        fetcher: (async () =>
          new Response(
            JSON.stringify({ pieces: [piece, piece] }),
          )) as typeof fetch,
      },
    ),
    /verified/,
  );
  await assert.rejects(
    readCheckoutRecoveryStock(
      visit,
      "stock changed",
      [{ id: location, name: "Main Godown" }],
      {
        fetcher: (async () =>
          new Response(
            JSON.stringify({ pieces: [{ ...piece, productId: id(999) }] }),
          )) as typeof fetch,
      },
    ),
    /verified/,
  );
  const wrong = await readCheckoutRecoveryStock(
    visit,
    "stock changed",
    [{ id: location, name: "Main Godown" }],
    {
      fetcher: (async () =>
        new Response(
          JSON.stringify({
            pieces: [{ ...piece, unit: "metres" }],
            hasMore: false,
          }),
        )) as typeof fetch,
    },
  );
  assert.equal(
    wrong[0].quantity,
    0,
    "Incompatible known units cannot become selectable pieces",
  );
  const calls: string[] = [];
  await readCheckoutRecoveryStock(
    visit,
    "stock changed",
    [{ id: location, name: "Main Godown" }],
    {
      fetcher: (async (input) => {
        const url = new URL(String(input), "http://localhost");
        calls.push(url.search);
        return new Response(
          JSON.stringify(
            url.searchParams.get("barcode") === "TF-A"
              ? { pieces: [piece], hasMore: false }
              : url.searchParams.get("barcode") === "TF-B"
                ? { pieces: [], hasMore: false }
                : {
                    pieces: [{ ...piece, id: id(39010), barcode: "OTHER" }],
                    hasMore: true,
                  },
          ),
        );
      }) as typeof fetch,
    },
  );
  assert(
    calls.some((q) => q.includes("barcode=TF-A")),
    "A selected identity missing from bounded first page is checked by actual barcode",
  );
  const noBarcode = structuredClone(visit);
  noBarcode.document.lines[0].stockBarcode = "";
  await assert.rejects(
    readCheckoutRecoveryStock(
      noBarcode,
      "stock changed",
      [{ id: location, name: "Main Godown" }],
      {
        fetcher: (async () =>
          new Response(
            JSON.stringify({ pieces: [], hasMore: true }),
          )) as typeof fetch,
      },
    ),
    /outside this bounded/,
  );
  assert.throws(
    () =>
      applyCheckoutRecoveryChoice(
        visit.document.lines,
        target.group.map((row) => row.id),
        [{ ...choices[0], pieceId: id(999) }],
      ),
    /original stock selection changed/,
  );
  assert.throws(
    () =>
      applyCheckoutRecoveryChoice(
        visit.document.lines,
        target.group.map((row) => row.id),
        [choices[0], choices[0]],
      ),
    /original stock selection/,
  );
  assert.equal(initialStore.products[0].id, line.pid);
  console.log(
    "Checkout recovery exact original subset, unchanged actual money/rates, known units, malformed/scope/duplicate and truncated-source identity guards PASS",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
