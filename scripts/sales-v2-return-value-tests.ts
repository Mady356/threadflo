import assert from "node:assert/strict";
import {
  selectedReturnValue,
  savedReturnEventValue,
} from "../lib/threadflo/sales-return-value";
import type { VisitRecord } from "../lib/threadflo/sales-visit";
const record = {
  adjusted: 100,
  remainingLineBasis: [
    {
      lineId: "line",
      kept: 2,
      returned: 1,
      quantity: 3,
      components: { amount: 200000 },
    },
  ],
  document: { document: { taxSnapshot: { version: "gst-in-v1" } } },
  lines: [{ id: "line", quantity: 3, handed: 3, returned: 1, total: 3150 }],
} as unknown as VisitRecord;
assert.deepEqual(selectedReturnValue(record, [["line", { quantity: 1 }]]), {
  amount: 1000,
  issue: "",
});
assert.deepEqual(selectedReturnValue(record, [["line", { quantity: 2 }]]), {
  amount: 2000,
  issue: "",
});
assert.match(
  selectedReturnValue(record, [["line", { quantity: 3 }]]).issue,
  /quantity changed/,
);
assert.match(
  selectedReturnValue({ ...record, remainingLineBasis: undefined }, [
    ["line", { quantity: 1 }],
  ]).issue,
  /could not be verified/,
);
const free = structuredClone(record);
free.remainingLineBasis![0].components.amount = 0;
assert.deepEqual(
  selectedReturnValue(free, [["line", { quantity: 2 }]]),
  { amount: 0, issue: "" },
  "Zero price does not erase a legitimate physical quantity",
);
const consumed = structuredClone(record);
consumed.lines![0].returned = 3;
consumed.remainingLineBasis![0].kept = 0;
consumed.remainingLineBasis![0].components.amount = 0;
consumed.credits = [{ event_id: "saved", amount: 2000 }];
assert.equal(
  savedReturnEventValue(consumed, "saved"),
  2000,
  "Completed value comes from original return event, never consumed basis",
);
assert.match(
  selectedReturnValue(consumed, [["line", { quantity: 2 }]]).issue,
  /quantity changed/,
);
consumed.credits = [{ event_id: "free-return", amount: 0 }];
assert.equal(savedReturnEventValue(consumed, "free-return"), 0);
assert.throws(
  () => savedReturnEventValue(consumed, "unknown"),
  /could not be verified/,
);
assert.throws(
  () =>
    savedReturnEventValue(
      { ...consumed, credits: [{ event_id: "invalid", amount: "not money" }] },
      "invalid",
    ),
  /could not be verified/,
);
console.log(
  "PASS retained return selection, stale/missing basis fail-closed without crashing, zero-value physical goods, immutable completed event value after final unit, no invented unknown money.",
);
