import test from "node:test";
import assert from "node:assert/strict";
import { sellHeaderName, sellHeaderOn, sellHeaderRows } from "../../lib/threadflo/sell-header";

const words = (customer: string, drafts: number | null) => sellHeaderRows(customer, drafts).map((row) => (row === "line" ? "-" : `${row.do}:${row.label}:${row.mark}`));

test("off unless the build says exactly 1", () => {
  assert.deepEqual([undefined, "", "0", "on", "true", " 1", "1"].map((value) => sellHeaderOn(value)), [false, false, false, false, false, false, true]);
});

test("a sale with nobody chosen is a walk-in, and nobody has to pick it", () => {
  assert.deepEqual([sellHeaderName(""), sellHeaderName("   "), sellHeaderName(" Aditi Sharma ")], ["Walk-in", "Walk-in", "Aditi Sharma"]);
  assert.deepEqual(words("", null), ["current:Walk-in:✓", "choose:Choose a customer:›", "-", "new:New sale:+"]);
  assert.deepEqual(words("  ", 0), words("", null), "a name of spaces is no name");
});

test("Draft Sales is in the list only when there are drafts", () => {
  assert.deepEqual(words("", 2).slice(-2), ["new:New sale:+", "drafts:Draft Sales (2):›"]);
  for (const none of [null, 0, -1, Number.NaN]) assert.ok(!words("", none).some((row) => row.startsWith("drafts")), String(none));
  assert.equal(words("", 1234.9).at(-1), "drafts:Draft Sales (1,234):›");
});

test("with a customer on the sale: her details, someone else, or a new sale, each saying what happens to this one", () => {
  const rows = sellHeaderRows("Aditi Sharma", 2);
  assert.deepEqual(words("Aditi Sharma", 2), ["current:Aditi Sharma:✓", "details:Customer details:›", "another:Choose another customer:›", "-", "new:New sale:+", "drafts:Draft Sales (2):›"]);
  const note = (what: string) => { const row = rows.find((r) => r !== "line" && r.do === what); return row && row !== "line" ? row.note : undefined; };
  assert.equal(note("another"), "Starts a new sale. This one is kept as a draft."); assert.equal(note("new"), "For a walk-in. This one is kept as a draft."); assert.equal(note("details"), undefined);
  assert.ok(!words("Aditi Sharma", 0).some((row) => row.startsWith("choose")), "a second customer is never put on the same sale");
  // Each thing is there once, so a row's key is its own.
  for (const list of [rows, sellHeaderRows("", 3)]) { const does = list.flatMap((r) => (r === "line" ? [] : [r.do])); assert.equal(new Set(does).size, does.length); }
});
