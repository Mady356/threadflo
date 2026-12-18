/** Messages and codes that tell shop staff whether a transaction happened. No database. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { priceChangedMessage } from "../lib/threadflo/sales-price-change";
import { isConflictCode } from "../lib/server/conflict-code";

const price = priceChangedMessage("Trail Cap", 549, 499);
assert.match(price, /Trail Cap is now ₹549/);
assert.match(price, /this cart has ₹499/);
assert.match(price, /Nothing was issued/);
assert.doesNotMatch(price, /override/i, "a price that changed while the cart was open is not called an override");
assert.equal(priceChangedMessage("Cap", 1299.5, 1000), "The price of Cap is now ₹1,299.5, but this cart has ₹1,000. Nothing was issued. Update the item to the current price, or ask a manager to approve the cart price.");

assert.equal(isConflictCode("PT409"), true);
assert.equal(isConflictCode("40001"), true);
assert.equal(isConflictCode("P0001"), false);
assert.equal(isConflictCode(undefined), false);

// No migration after 20261213093000 may reintroduce a deterministic conflict as SQLSTATE 40001:
// PostgREST retries 40001 forever and the request hangs until the 60-second gateway timeout.
const migrations = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql") && f > "20261213093000").sort();
for (const file of migrations) {
  const sql = readFileSync(`supabase/migrations/${file}`, "utf8").replace(/--.*$/gm, "");
  assert.doesNotMatch(sql, /errcode\s*=\s*'40001'/i, `${file} raises 40001; use errcode='PT409' for a business conflict`);
}
console.log(`PASS recovery messages, conflict codes, and ${migrations.length} later migration(s) free of 40001 conflicts`);
