import assert from "node:assert/strict";
import { compareJourneys, legacyIgnoredShortBaseline } from "./compare-baseline.mjs";

const before = [{ name: "sale-add", samples: 30, p50: 0.02, stdev: 0.01 }];
const after = [{ name: "sale-add", samples: 30, p50: 10.02, stdev: 0.05 }];
assert.equal(legacyIgnoredShortBaseline(before[0], after[0]).length, 0);
const found = compareJourneys(after, before);
assert.equal(found.length, 1);
assert.equal(found[0].name, "sale-add");
assert.ok(found[0].deltaMs >= 9);
const noise = compareJourneys(
  [{ name: "sale-add", samples: 30, p50: 0.2, stdev: 0.05 }],
  [{ name: "sale-add", samples: 30, p50: 0.02, stdev: 0.05 }],
);
assert.equal(noise.length, 0);
console.log("PASS a 10ms slowdown on a sub-millisecond baseline is a regression, and timer noise is not");
