/** Returns: sold and came back on one basis, reasons as written, and never a customer's name or phone. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { itemReturns, plainReason, returnsWindowStart, type ReturnedLine, type SoldLine } from "@/lib/app-checks/item-returns";

const now = new Date("2026-12-25T06:00:00Z");
const line = (id: string, quantity: number, returned = 0, over: Partial<SoldLine> = {}): SoldLine => ({
  id, saleDate: "2026-11-10", unit: "pcs", quantity, returned, colour: "Maroon", size: "M", customer: "Example Customer", ...over });
const back = (lineId: string, quantity: number, reason: string | null, over: Partial<ReturnedLine> = {}): ReturnedLine => ({
  id: `r-${lineId}-${reason}`, lineId, quantity, status: "posted", reason, reference: `SR/2627/${lineId}`, at: "2026-11-20T05:00:00Z", ...over });
const see = (lines: SoldLine[], returns: ReturnedLine[]) => itemReturns({ business: "b", item: "item", lines, returns, now });

test("three of 24 came back, grouped by reason and variant", () => {
  const view = see([line("a", 12, 2), line("b", 12, 1, { size: "L" })], [back("a", 2, "too small"), back("b", 1, "")])!;
  assert.equal(view.detail, "3 of 24 sold came back");
  assert.deepEqual([view.sold, view.cameBack], ["24 pcs", "3 pcs"]);
  assert.deepEqual(view.rows, [
    { reason: "Too small", detail: "Maroon / M · SR/2627/a", value: "2 pcs" },
    { reason: "No reason written", detail: "Maroon / L · SR/2627/b", value: "1 pc" }]);
  assert.equal(view.suggestion, null); // Two pieces are not a pattern.
});

test("a suggestion only when enough pieces say the same", () => {
  const lines = [line("a", 20, 4), line("b", 10, 0, { size: "L" })];
  const view = see(lines, [back("a", 3, "Too small"), back("a", 1, "Changed mind")])!;
  assert.deepEqual(view.suggestion, { title: "Check the size chart", message: "Three of four in Maroon, size M were too small." });
  assert.equal(see([line("a", 20, 3)], [back("a", 3, "changed my mind")])!.suggestion, null);
});

test("a small sample gives the counts and no suggestion", () => {
  const view = see([line("a", 4, 3)], [back("a", 3, "Too small")])!;
  assert.equal(view.detail, "3 of 4 sold came back");
  assert.equal(view.suggestion, null);
  assert.doesNotMatch(JSON.stringify(view), /%|per ?cent/);
});

test("silent when nothing came back or nothing was sold", () => {
  assert.equal(see([line("a", 24)], []), null);
  assert.equal(see([], []), null);
});

test("an old sale is outside both counts, even when it came back lately", () => {
  const view = see([line("a", 10, 1), line("old", 50, 5, { saleDate: "2026-05-01" })], [back("a", 1, "Fabric"), back("old", 5, "Fabric")])!;
  assert.equal(view.detail, "1 of 10 sold came back");
  assert.equal(returnsWindowStart("2026-12-25"), "2026-06-29");
});

test("metres are left out, and records that do not agree say nothing", () => {
  assert.equal(see([line("a", 10, 1), line("m", 30, 6, { unit: "mtr" })], [back("a", 1, "x"), back("m", 6, "x")])!.detail, "1 of 10 sold came back");
  assert.equal(see([line("a", 10, 2)], [back("a", 1, "x")]), null);
  assert.equal(see([line("a", 10, 1)], [back("a", 1, "x", { status: "cancelled" })]), null);
  assert.equal(see([line("a", 10, 1, { saleDate: "" })], [back("a", 1, "x")]), null);
});

test("reasons lose the customer's name, phone and email, and stay short", () => {
  assert.equal(plainReason("Meera ji (98765 43210) said too tight", "Meera Example"), "Ji said too tight");
  for (const text of ["meera@example.com wants refund", "call +91-98765-43210", "MEERA: torn"]) {
    assert.doesNotMatch(plainReason(text, "Meera Example"), /meera|98765|43210|@/i);
  }
  assert.equal(plainReason("9876543210", null), "Reason is on the return");
  assert.equal(plainReason("  ", "Meera"), "No reason written");
  assert.equal(plainReason(null, null), "No reason written");
  assert.equal(plainReason("walk in too long", "Walk-in"), "Walk in too long");
  assert.ok(plainReason("long ".repeat(80), null).length <= 81);
});

test("at most six reasons, and it says so", () => {
  const view = see([line("a", 40, 8)], Array.from({ length: 8 }, (_, n) => back("a", 1, `Reason ${"abcdefgh"[n]}`)))!;
  assert.equal(view.rows.length, 6);
  assert.equal(view.more, "Showing 6 of 8 reasons.");
  const many = see([line("a", 40, 5)], Array.from({ length: 5 }, (_, n) => back("a", 1, "Torn", { id: `r${n}`, reference: `SR/${n}` })))!;
  assert.match(many.rows[0].detail, /SR\/0, SR\/1, SR\/2 · 2 more$/);
});

test("Sales access and item access come before any read, in this branch only", () => {
  const reader = readFileSync("lib/server/checks/item-returns.ts", "utf8"), scope = readFileSync("lib/server/checks/sales-scope.ts", "utf8");
  const order = ["salesCheckActor(entity);", "passportAccess(actor", "product.current_entity_id !== entity", "salesDatabase(), start"].map((text) => reader.indexOf(text));
  assert.ok(order.every((at, index) => at > 0 && (!index || at > order[index - 1])));
  for (const filter of ['"sales_visits.company_entity_id", entity', '"sales_visits.business_id", actor.businessId', '"sales_visits.status", "confirmed"']) assert.ok(reader.includes(filter));
  assert.ok(scope.includes("allowedEntities(actor)).includes(entity)"));
  assert.doesNotMatch(reader + scope, /\.(insert|update|delete|upsert|rpc)\(/);
});

test("plain words", () => {
  const words = JSON.stringify(see([line("a", 20, 3)], [back("a", 3, "Too small")])) + readFileSync("components/threadflo/checks/ItemReturns.tsx", "utf8");
  assert.doesNotMatch(words, /\b(agent|AI|engine|insight|customer return rate)\b|—|%/i);
});
