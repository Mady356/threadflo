import assert from "node:assert/strict";
import {
  available,
  advanceAvailable,
  balance,
  calculate,
  codePreview,
  fifo,
  remainingOrder,
  returnValue,
  transact,
} from "../components/design-review/domain";
import { saleLine, seedState } from "../components/design-review/fixtures";
import type {
  Adjustment,
  DemoState,
  Sale,
} from "../components/design-review/types";
let count = 0;
function test(name: string, run: () => void) {
  run();
  count++;
  console.log(`PASS ${name}`);
}
function invoice(state: DemoState, qty = 1): Sale {
  const base = structuredClone(state.sales[0]);
  return {
    ...base,
    id: "SI-2000",
    lines: [
      saleLine(
        state.items.find((i) => i.id === "kur-blue-m")!,
        qty,
      ),
    ],
    total: 0,
    taxable: 0,
    tax: 0,
    paid: 0,
    advanceApplied: 0,
  };
}
function confirm(state: DemoState, sale: Sale, key = "invoice") {
  return transact(state, key, {
    type: "sale",
    record: sale,
    payments: [],
    allowCredit: true,
  });
}
test("FIFO crosses old and new price cohorts without changing the barcode", () => {
  const state = seedState(),
    i = state.items.find((i) => i.id === "kur-blue-m")!;
  assert.deepEqual(
    fifo(i, 4, "Main Godown").map((c) => [c.qty, c.price]),
    [
      [3, 210000],
      [1, 240000],
    ],
  );
  const next = confirm(state, invoice(state, 4));
  assert.equal(next.sales.at(-1)!.total, 870000);
  assert.equal(
    next.items.find((i) => i.id === "kur-blue-m")!.barcode,
    i.barcode,
  );
  assert.equal(
    available(next.items.find((x) => x.id === i.id)),
    available(state.items.find((x) => x.id === i.id)) - 4,
  );
});
test("invoice confirmation is idempotent across repeat button taps", () => {
  const state = seedState(),
    sale = invoice(state),
    next = confirm(state, sale);
  assert.deepEqual(confirm(next, sale), next);
  assert.equal(next.sales.length, state.sales.length + 1);
  assert.equal(next.outbox.length, 1);
  assert.equal(next.outbox[0].status, "Not connected");
});
test("failed combined stock validation commits nothing", () => {
  const state = seedState(),
    before = JSON.stringify(state),
    sale = invoice(state, 8);
  sale.lines.push({ ...sale.lines[0], id: "extra", qty: 8 });
  assert.throws(() => confirm(state, sale), /Combined invoice/);
  assert.equal(JSON.stringify(state), before);
});
test("stock elsewhere cannot silently satisfy an invoice", () => {
  const state = seedState(),
    sale = invoice(state);
  sale.godown = "Showroom";
  assert.throws(() => confirm(state, sale), /available/);
});
test("oldest unpriced receipt blocks an invoice without a reviewed rate", () => {
  const state = seedState(),
    item = state.items.find((i) => i.id === "kur-blue-m")!;
  item.cohorts[0].price = null;
  assert.throws(() => confirm(state, invoice(state)), /Price pending/);
  const sale = invoice(state);
  sale.lines[0].rate = 220000;
  sale.lines[0].manualRate = true;
  assert.equal(confirm(state, sale).sales.at(-1)!.total, 220000);
  assert.equal(item.cohorts[0].price, null);
});
test("cart, order and production plan do not reserve or deduct stock", () => {
  const state = seedState(),
    sale = invoice(state, 8);
  sale.kind = "SO";
  sale.id = "SO-2000";
  let next = confirm(state, sale);
  next = transact(next, "prd", {
    type: "prd",
    record: {
      id: "PRD-2000",
      name: "Order work",
      sourceOrder: sale.id,
      work: "Embroidery",
      lines: [
        {
          id: "plan",
          name: "Kurta",
          itemId: "kur-blue-m",
          qty: 8,
          unit: "pcs",
          instructions: "Cuffs",
          media: [],
          ownership: "owned",
        },
      ],
    },
  });
  assert.deepEqual(next.items, state.items);
  assert.equal(next.outbox.length, 0);
});
test("SO production creation does not duplicate already linked work", () => {
  let state = seedState();
  assert.throws(
    () =>
      transact(state, "duplicate-prd", {
        type: "prd",
        record: { ...state.prds[0], id: "PRD-2000" },
      }),
    /already has linked/,
  );
});
test("quantity instruction groups must reconcile", () => {
  const state = seedState(),
    s = invoice(state, 10);
  s.kind = "SO";
  s.id = "SO-2000";
  s.lines[0].groups = [
    {
      id: "g1",
      qty: 7,
      work: "Standard",
      notes: "",
      media: [],
      version: 1,
      history: [],
    },
    {
      id: "g2",
      qty: 2,
      work: "Short cuffs",
      notes: "",
      media: [],
      version: 1,
      history: [],
    },
  ];
  assert.throws(() => confirm(state, s), /group quantities/);
  s.lines[0].groups[1].qty = 3;
  assert.equal(confirm(state, s).sales.at(-1)!.lines.length, 1);
});
test("partial receipt preserves original billed quantity and queues one bill", () => {
  const state = seedState(),
    purchase = {
      ...structuredClone(state.purchases[1]),
      id: "PUR-2000",
      invoiceNo: "NEW-2000",
    };
  const qty = available(state.items.find((i) => i.id === "kur-blue-m"));
  let next = transact(state, "purchase", {
    type: "purchase",
    record: purchase,
  });
  assert.equal(
    available(next.items.find((i) => i.id === "kur-blue-m")),
    qty + 8,
  );
  assert.equal(next.purchases.at(-1)!.lines[0].billed, 12);
  next = transact(next, "remaining", {
    type: "purchaseReceive",
    id: purchase.id,
    quantities: [4],
  });
  assert.equal(
    available(next.items.find((i) => i.id === "kur-blue-m")),
    qty + 12,
  );
  assert.equal(next.outbox.length, 1);
  assert.equal(next.purchases.at(-1)!.lines[0].received, 12);
});
test("duplicate supplier invoice cannot receive stock twice", () => {
  const state = seedState();
  assert.throws(
    () =>
      transact(state, "duplicate-bill", {
        type: "purchase",
        record: { ...state.purchases[0], id: "PUR-2000" },
      }),
    /Duplicate supplier invoice/,
  );
});
test("over-receipt is rejected without changing the original record", () => {
  const state = seedState();
  assert.throws(
    () =>
      transact(state, "over-receipt", {
        type: "purchaseReceive",
        id: "PUR-1043",
        quantities: [5],
      }),
    /exceeds remaining/,
  );
  assert.equal(state.purchases[1].lines[0].received, 8);
});
test("master creation and editing add zero stock", () => {
  const state = seedState(),
    item = {
      ...structuredClone(state.items[0]),
      id: "new-item",
      code: "KUR/MS/99999/Teal/M",
      cohorts: [...state.items[0].cohorts],
    };
  const next = transact(state, "item", { type: "item", record: item });
  assert.equal(available(next.items.at(-1)), 0);
  assert.deepEqual(next.items.slice(0, -1), state.items);
});
test("incomplete and conflicting item codes are rejected", () => {
  const state = seedState();
  assert.throws(
    () =>
      transact(state, "bad-code", {
        type: "item",
        record: { ...state.items[0], id: "new", code: "KUR//Ivory" },
      }),
    /Complete/,
  );
  assert.throws(
    () =>
      transact(state, "duplicate-code", {
        type: "item",
        record: { ...state.items[0], id: "new" },
      }),
    /already identifies/,
  );
});
test("selected-cohort price change preserves old stock and issued invoice", () => {
  const state = seedState(),
    before = JSON.stringify(state.sales[0]);
  const next = transact(state, "price", {
    type: "price",
    itemId: "kur-blue-m",
    price: 280000,
    scope: "cohort",
    cohortId: "blue-new",
  });
  const item = next.items.find((i) => i.id === "kur-blue-m")!;
  assert.deepEqual(
    item.cohorts.map((c) => c.price),
    [210000, 280000],
  );
  assert.equal(JSON.stringify(next.sales[0]), before);
  assert.match(next.audit[0].detail, /→/);
});
test("rule changes apply to new designs without rewriting saved codes", () => {
  const state = seedState(),
    codes = state.items.map((i) => i.code);
  const next = transact(state, "rule", {
    type: "rule",
    record: {
      ...state.rules[1],
      blocks: [...state.rules[1].blocks, "Occasion"],
    },
  });
  assert.deepEqual(
    next.items.map((i) => i.code),
    codes,
  );
  assert.equal(next.rules[1].version, 2);
  assert.equal(
    codePreview(next.rules[1], {
      "Product type": "KUR",
      Designer: "MS",
      "Design no.": "00124",
      Colour: "Navy Blue",
      Size: "M",
      Occasion: "Wedding",
    }),
    "KUR/MS/00124/Navy Blue/M/Wedding",
  );
});
test("one handover jointly validates source quantities across multiple PRDs", () => {
  const state = seedState(),
    base = structuredClone(state.issues[1]);
  base.id = "JI-2000";
  base.prdIds = ["PRD-101", "PRD-102"];
  base.lines = [
    {
      ...base.lines[0],
      id: "a",
      sourceId: "kur-blue-m",
      qty: 6,
      prdId: "PRD-101",
    },
    {
      ...base.lines[0],
      id: "b",
      sourceId: "kur-blue-m",
      qty: 6,
      prdId: "PRD-102",
    },
  ];
  assert.throws(
    () => transact(state, "issue", { type: "issue", record: base }),
    /available/,
  );
  assert.equal(available(state.items.find((i) => i.id === "kur-blue-m")), 10);
});
test("partial JR leaves untouched material outstanding", () => {
  const state = seedState(),
    next = transact(state, "receive", {
      type: "receive",
      record: {
        id: "JR-2000",
        issueId: "JI-1041",
        date: "2026-11-01",
        outputs: [],
      },
      reconcile: [{ lineId: "issue-fabric", returned: 2, used: 3, waste: 0 }],
    });
  const source = next.issues[0].lines[0];
  assert.equal(source.qty - source.used - source.returned - source.waste, 3);
  assert.equal(available(next.items.find((i) => i.id === "fabric-blue")), 34);
  assert.equal(next.receives.length, 1);
});
test("WIP is recorded by receive reference and adds no saleable item stock", () => {
  const state = seedState(),
    before = JSON.stringify(state.items);
  const next = transact(state, "wip", {
    type: "receive",
    record: {
      id: "JR-2000",
      issueId: "JI-1041",
      date: "2026-11-01",
      outputs: [
        {
          id: "WIP-2000",
          prdId: "PRD-101",
          name: "Embroidered panels",
          itemId: null,
          qty: 2,
          unit: "pcs",
          stage: "Intermediate WIP",
          location: "Main Godown",
          photos: [],
        },
      ],
    },
    reconcile: [],
  });
  assert.equal(next.wip[0].id, "WIP-2000");
  assert.equal(JSON.stringify(next.items), before);
});
test("finished output is added once, not again on Item Master editing", () => {
  const state = seedState(),
    command = {
      type: "receive" as const,
      record: {
        id: "JR-2000",
        issueId: "JI-1041",
        date: "2026-11-01",
        outputs: [
          {
            id: "OUT-2000",
            prdId: "PRD-101",
            name: "Finished kurta",
            itemId: "kur-blue-m",
            qty: 2,
            unit: "pcs",
            stage: "Finished" as const,
            location: "Main Godown",
            photos: [],
          },
        ],
      },
      reconcile: [{ lineId: "issue-fabric", returned: 0, used: 2, waste: 0 }],
    };
  let next = transact(state, "finished", command);
  next = transact(next, "finished", command);
  const item = next.items.find((i) => i.id === "kur-blue-m")!;
  assert.equal(available(item), 12);
  next = transact(next, "edit-output-master", {
    type: "item",
    record: { ...item, name: "Blue embroidered kurta revised" },
  });
  assert.equal(available(next.items.find((i) => i.id === item.id)), 12);
});
test("customer garment custody does not become owned inventory", () => {
  const state = seedState(),
    before = JSON.stringify(state.items);
  const next = transact(state, "custody", {
    type: "custody",
    record: {
      id: "CUST-2000",
      customerId: "cus-1",
      orderId: "SO-1073",
      name: "Customer blouse",
      qty: 1,
      location: "Main Godown",
      photos: [],
    },
  });
  assert.equal(JSON.stringify(next.items), before);
  assert.equal(next.custody.length, 1);
});
test("source-linked Sales return restores variant quantity exactly once", () => {
  const state = seedState(),
    record: Adjustment = {
      id: "ADJ-2000",
      sourceId: "SI-1046",
      kind: "Items returned",
      lines: [
        {
          lineId: state.sales[0].lines[0].id,
          itemId: "kur-blue-m",
          qty: 1,
          amount: 210000,
        },
      ],
      amount: 210000,
      reason: "Customer return",
      settlement: "Customer credit",
      location: "Main Godown",
      date: "2026-11-01",
    };
  let next = transact(state, "return", { type: "adjust", record });
  next = transact(next, "return", { type: "adjust", record });
  assert.equal(available(next.items.find((i) => i.id === "kur-blue-m")), 11);
  assert.equal(next.adjustments.length, 1);
  assert.deepEqual(next.sales[0], state.sales[0]);
});
test("cumulative over-return is rejected", () => {
  const state = seedState(),
    sale = state.sales[0];
  const record: Adjustment = {
    id: "ADJ-2000",
    sourceId: sale.id,
    kind: "Items returned",
    lines: [
      {
        lineId: sale.lines[0].id,
        itemId: "kur-blue-m",
        qty: 3,
        amount: 100000,
      },
    ],
    amount: 100000,
    reason: "Return",
    settlement: "Credit",
    location: "Main Godown",
    date: "2026-11-01",
  };
  assert.throws(
    () => transact(state, "over-return", { type: "adjust", record }),
    /remaining original quantity/,
  );
});
test("amount-only adjustment changes account credit without moving stock", () => {
  const state = seedState(),
    next = transact(state, "adjust", {
      type: "adjust",
      record: {
        id: "ADJ-2000",
        sourceId: "SI-1046",
        kind: "Amount correction",
        lines: [
          {
            lineId: state.sales[0].lines[0].id,
            itemId: "kur-blue-m",
            qty: 0,
            amount: 10000,
          },
        ],
        amount: 10000,
        reason: "Overcharged work",
        settlement: "Customer credit",
        location: "Main Godown",
        date: "2026-11-01",
      },
    });
  assert.deepEqual(next.items, state.items);
  assert.equal(balance(next, next.sales[0]), -10000);
});
test("purchase return reduces stock and amount correction does not", () => {
  const state = seedState(),
    record: Adjustment = {
      id: "ADJ-2000",
      sourceId: "PUR-1042",
      kind: "Items returned",
      lines: [
        { lineId: "dup-rose", itemId: "dup-rose", qty: 1, amount: 147000 },
      ],
      amount: 147000,
      reason: "Supplier return",
      settlement: "Supplier adjustment",
      location: "Main Godown",
      date: "2026-11-01",
    };
  let next = transact(state, "purchase-return", { type: "adjust", record });
  assert.equal(available(next.items.find((i) => i.id === "dup-rose")), 4);
  const stock = JSON.stringify(next.items);
  next = transact(next, "purchase-correction", {
    type: "adjust",
    record: {
      ...record,
      id: "ADJ-2001",
      kind: "Amount correction",
      amount: 1000,
      lines: [{ ...record.lines[0], qty: 0, amount: 1000 }],
    },
  });
  assert.equal(JSON.stringify(next.items), stock);
});
test("advance allocation is carried forward and cannot be spent twice", () => {
  const state = seedState(),
    s = invoice(state, 1);
  s.sourceOrder = "SO-1073";
  s.lines[0].soLineId = state.sales[1].lines[0].id;
  s.advanceApplied = 210000;
  const next = confirm(state, s);
  assert.equal(advanceAvailable(next, "SO-1073"), 790000);
  const second = {
    ...invoice(next),
    id: "SI-2001",
    sourceOrder: "SO-1073",
    advanceApplied: 800000,
  };
  assert.throws(() => confirm(next, second, "second"), /Advance exceeds/);
  assert.equal(remainingOrder(next, next.sales[1], next.sales[1].lines[0]), 9);
});
test("split payments and discount allocations preserve exact paise totals", () => {
  const state = seedState(),
    s = invoice(state, 2);
  s.billDiscount = 101;
  s.charges = 10001;
  const result = calculate(s.lines, s.billDiscount, s.charges, 5);
  assert.equal(result.total, result.taxable + result.tax);
  const next = transact(state, "split", {
    type: "sale",
    record: s,
    payments: [
      { method: "UPI", amount: 200000, reference: "A" },
      { method: "Cash", amount: result.total - 200000, reference: "B" },
    ],
    allowCredit: false,
  });
  assert.equal(balance(next, next.sales.at(-1)!), 0);
  assert.equal(next.payments.filter((p) => p.recordId === s.id).length, 2);
});
test("transfer preserves receipt dates and priced cohorts", () => {
  const state = seedState(),
    next = transact(state, "transfer", {
      type: "transfer",
      id: "TRF-2000",
      itemId: "kur-blue-m",
      from: "Main Godown",
      to: "Showroom",
      qty: 4,
    }),
    item = next.items.find((i) => i.id === "kur-blue-m")!;
  assert.equal(available(item, "Main Godown"), 6);
  assert.deepEqual(
    fifo(item, 4, "Showroom").map((c) => [c.qty, c.price]),
    [
      [3, 210000],
      [1, 240000],
    ],
  );
});
test("anonymous reactions create no stock, invoices or payments", () => {
  const state = seedState(),
    next = transact(state, "like", {
      type: "reaction",
      session: "visitor-1",
      itemId: "blue",
      value: 1,
    });
  assert.deepEqual(next.items, state.items);
  assert.deepEqual(next.sales, state.sales);
  assert.deepEqual(next.payments, state.payments);
  assert.equal(next.reactions[0].session, "visitor-1");
});
test("courier metadata and master edits preserve tax snapshot", () => {
  const state = seedState(),
    before = JSON.stringify(state.sales[0]);
  let next = transact(state, "party-edit", {
    type: "party",
    record: { ...state.parties[0], name: "Changed display name" },
  });
  assert.equal(JSON.stringify(next.sales[0]), before);
  next = transact(next, "courier", {
    type: "courier",
    saleId: "SI-1046",
    record: { name: "Courier", reference: "AWB-1", date: "2026-11-02" },
  });
  const { courier, ...snapshot } = next.sales[0];
  assert.deepEqual(snapshot, state.sales[0]);
});
test("multiple invoice lines consume one FIFO sequence across the invoice", () => {
  const state = seedState(),
    s = invoice(state, 2);
  s.lines.push({ ...s.lines[0], id: "extra-stock-line", qty: 4 });
  const next = confirm(state, s),
    lines = next.sales.at(-1)!.lines;
  assert.deepEqual(
    lines[0].allocations!.map((a) => [a.qty, a.price]),
    [[2, 210000]],
  );
  assert.deepEqual(
    lines[1].allocations!.map((a) => [a.qty, a.price]),
    [
      [1, 210000],
      [3, 240000],
    ],
  );
  assert.equal(next.sales.at(-1)!.total, 1350000);
});
test("mixed-price partial returns use remaining original billed cohorts", () => {
  let state = seedState();
  state = confirm(state, invoice(state, 4));
  const s = state.sales.at(-1)!,
    line = s.lines[0];
  assert.equal(returnValue(state, s, line, 1), 210000);
  state = transact(state, "mixed-return", {
    type: "adjust",
    record: {
      id: "ADJ-2999",
      sourceId: s.id,
      kind: "Items returned",
      lines: [{ lineId: line.id, itemId: line.itemId, qty: 3, amount: 630000 }],
      amount: 630000,
      reason: "Partial return",
      settlement: "Credit",
      location: "Main Godown",
      date: "2026-11-01",
    },
  });
  assert.equal(returnValue(state, s, line, 1), 240000);
});
test("hold and release preserve the original receipt price and FIFO date", () => {
  const state = seedState();
  let next = transact(state, "hold", {
    type: "hold",
    itemId: "kur-blue-m",
    qty: 4,
    location: "Main Godown",
    release: false,
    reason: "Count discrepancy",
  });
  assert.equal(next.items.find((i) => i.id === "kur-blue-m")!.held, 4);
  next = transact(next, "release", {
    type: "hold",
    itemId: "kur-blue-m",
    qty: 4,
    location: "Main Godown",
    release: true,
    reason: "Found",
  });
  assert.deepEqual(
    fifo(
      next.items.find((i) => i.id === "kur-blue-m")!,
      4,
      "Main Godown",
    ).map((a) => [a.qty, a.price]),
    [
      [3, 210000],
      [1, 240000],
    ],
  );
});
test("amount increase is a linked financial effect with zero stock movement", () => {
  const state = seedState(),
    s = state.sales[0],
    next = transact(state, "increase", {
      type: "adjust",
      record: {
        id: "ADJ-2998",
        sourceId: s.id,
        kind: "Amount correction",
        lines: [
          {
            lineId: s.lines[0].id,
            itemId: s.lines[0].itemId,
            qty: 0,
            amount: -10000,
          },
        ],
        amount: -10000,
        reason: "Agreed work undercharge",
        settlement: "Amount due",
        location: "Main Godown",
        date: "2026-11-01",
      },
    });
  assert.deepEqual(next.items, state.items);
  assert.equal(balance(next, next.sales[0]), 10000);
});
test("discount remainder never makes a free line negative", () => {
  const s = seedState(),
    line = saleLine(s.items[0]);
  const result = calculate(
    [
      { ...line, id: "a", rate: 1, qty: 1 },
      { ...line, id: "b", rate: 1, qty: 1 },
      { ...line, id: "free", rate: 0, qty: 1 },
    ],
    1,
    0,
  );
  assert.deepEqual(
    result.rows.map((r) => r.gross),
    [0, 1, 0],
  );
  assert.equal(
    result.rows.reduce((n, r) => n + r.billDiscount, 0),
    1,
  );
});
test("same article from another supplier cannot silently reuse the design", () => {
  const s = seedState(),
    p = {
      ...structuredClone(s.purchases[1]),
      id: "PUR-2999",
      invoiceNo: "NEW-SCOPE",
      supplierId: "sup-1",
    };
  assert.throws(
    () => transact(s, "scope", { type: "purchase", record: p }),
    /another supplier design/,
  );
});
test("each seed variant has one distinct valid shared EAN-13 barcode", () => {
  const s = seedState();
  assert.equal(new Set(s.items.map((i) => i.barcode)).size, s.items.length);
  for (const i of s.items) {
    assert.match(i.barcode, /^\d{13}$/);
    const digits = [...i.barcode].map(Number),
      sum = digits
        .slice(0, 12)
        .reduce((n, d, index) => n + d * (index % 2 ? 3 : 1), 0);
    assert.equal((10 - (sum % 10)) % 10, digits[12]);
  }
});
console.log(`${count} design-review domain checks passed.`);
