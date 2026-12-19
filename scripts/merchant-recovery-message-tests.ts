/** Messages and codes that tell shop staff whether a transaction happened. No database. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { priceChangedMessage, priceChangedOverrideMessage, staleCataloguePrice } from "../lib/threadflo/sales-price-change";
import { isConflictCode } from "../lib/server/conflict-code";

const price = priceChangedMessage("Trail Cap", 549, 499);
assert.match(price, /Trail Cap is now ₹549/);
assert.match(price, /this cart has ₹499/);
assert.match(price, /Nothing was issued/);
assert.doesNotMatch(price, /override/i, "a price that changed while the cart was open is not called an override");
assert.equal(priceChangedMessage("Cap", 1299.5, 1000), "The price of Cap is now ₹1,299.5, but this cart has ₹1,000. Nothing was issued. Update the item to the current price, or ask a manager to approve the cart price.");

// Owners and managers (decision 18 Dec 2026): warned about a changed catalogue price, and told how to keep theirs.
const owner = priceChangedOverrideMessage("Trail Cap", 549, 499);
assert.equal(owner, "The price of Trail Cap is now ₹549, but this cart has ₹499. Nothing was issued. Update the item to the current price, or use Edit item price to keep ₹499.");
const round = (n: number) => Math.round(n * 100) / 100;
const auto = { priceBinding: "catalogue", rate: 499 };
assert.equal(staleCataloguePrice(auto, 549, round), true, "automatic price the catalogue has changed");
assert.equal(staleCataloguePrice(auto, 499, round), false, "unchanged price");
assert.equal(staleCataloguePrice({ ...auto, rate: 548.999 }, 549, round), false, "same price after rounding to paise");
assert.equal(staleCataloguePrice({ ...auto, priceOverridden: true }, 549, round), false, "Edit item price keeps the cart price");
assert.equal(staleCataloguePrice({ ...auto, sourceSalesOrderId: "so-1" }, 549, round), false, "Sales Order quotes are kept");
assert.equal(staleCataloguePrice({ rate: 499 }, 549, round), false, "negotiated or older lines are not catalogue-bound");
assert.equal(staleCataloguePrice(auto, null, round), false, "unknown current price is handled by the existing checks");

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
