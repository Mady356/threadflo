/**
 * The scanner's hand-off to the item screen must only ever give back the exact match it was
 * given, for the same workflow, location, label and record, and only for a few seconds.
 * Usage: node --import tsx scripts/perf/scanner-handoff-tests.ts
 */
import assert from "node:assert/strict";
import { handOffResolution, handedOffResolution, type Resolution } from "../../lib/scanner/identity";

const match = (id: string) => ({
  kind: "match",
  record: { id, kind: "piece", productId: "p-" + id, code: "PC-" + id, itemCode: "CAP001-BLK", name: "Cap " + id, status: "in_stock" },
}) as unknown as Resolution;

const realNow = Date.now;
let now = 1_800_000_000_000;
Date.now = () => now;
try {
  handOffResolution("production", "ent-1", "PC-A", match("a"));
  assert.equal((handedOffResolution("production", "ent-1", "PC-A", "a") as { record: { id: string } })?.record.id, "a", "same scan is handed over");
  assert.equal(handedOffResolution("find", "ent-1", "PC-A", "a"), null, "another workflow does not see it");
  assert.equal(handedOffResolution("production", "ent-2", "PC-A", "a"), null, "another location does not see it");
  assert.equal(handedOffResolution("production", "ent-1", "pc-a", "a"), null, "the label must match exactly");
  assert.equal(handedOffResolution("production", "ent-1", "PC-A", "b"), null, "another record id is refused");
  assert.equal(handedOffResolution("production", "ent-1", "PC-A", "a"), null, "a refused record id drops the hand-off");

  handOffResolution("production", "ent-1", "PC-B", match("b"));
  now += 5001;
  assert.equal(handedOffResolution("production", "ent-1", "PC-B", "b"), null, "older than five seconds is not used");

  handOffResolution("production", "ent-1", "PC-C", { kind: "unknown" } as Resolution);
  assert.equal(handedOffResolution("production", "ent-1", "PC-C", "c"), null, "only matches are handed over");

  handOffResolution("find", "ent-1", "PC-D", match("d"));
  now += 1000;
  assert.ok(handedOffResolution("find", "ent-1", "PC-D", "d"), "a remount within the window can reuse it");
  console.log("scanner hand-off: 10/10 checks passed");
} finally {
  Date.now = realNow;
}
