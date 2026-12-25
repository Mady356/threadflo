/** Customer alterations: grouped by promised date, ready work is never late, and the list is untouched without dates. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { alterationGroups, type AlterationFacts } from "@/lib/app-checks/alterations";

const now = new Date("2026-12-25T06:00:00Z");
const row = (id: string, promisedOn: string | null, stage = "with_karigar"): AlterationFacts => ({ id, revision: 1, orderId: id, stage, promisedOn });

test("late, due today, later and no date", () => {
  assert.deepEqual(alterationGroups([row("a", "2026-12-22"), row("b", "2026-12-25"), row("c", "2026-12-26", "received"), row("d", "2027-02-10"), row("e", null), row("f", "2026-12-24")], now), {
    a: { group: "Late", detail: "Promised 22 Dec · 3 days late" },
    b: { group: "Due today", detail: "Promised 25 Dec" },
    c: { group: "Later", detail: "Promised 26 Dec" },
    d: { group: "Later", detail: "Promised 10 Feb" },
    e: { group: "No date promised", detail: "" },
    f: { group: "Late", detail: "Promised 24 Dec · 1 day late" },
  });
});

test("finished work is never late, and handed over work is not listed", () => {
  const view = alterationGroups([row("a", "2026-12-01", "ready"), row("b", "2026-12-01", "handed_over"), row("c", "2026-12-30")], now)!;
  assert.deepEqual(view.a, { group: "Work ready", detail: "Promised 1 Dec" });
  assert.equal(view.b, undefined);
});

test("today is the day in India", () => {
  assert.equal(alterationGroups([row("a", "2026-12-25")], new Date("2026-12-25T18:29:00Z"))!.a.group, "Due today");
  assert.equal(alterationGroups([row("a", "2026-12-25")], new Date("2026-12-25T18:31:00Z"))!.a.group, "Late");
});

test("nothing to say: no rows, no dates, or a value that cannot be read", () => {
  assert.equal(alterationGroups([], now), null);
  assert.equal(alterationGroups([row("a", null), row("b", "")], now), null);
  assert.equal(alterationGroups([row("a", "2026-12-22"), row("b", "soon")], now), null);
  assert.equal(alterationGroups([row("a", "2026-12-22"), row("b", null, "lost")], now), null);
});

test("Sales access comes before any read, for this branch and these rows only", () => {
  const reader = readFileSync("lib/server/checks/alterations.ts", "utf8");
  assert.ok(reader.indexOf("salesCheckActor(entity)") > 0 && reader.indexOf("salesCheckActor(entity);") < reader.indexOf("salesDatabase();"));
  assert.equal(reader.split('.eq("company_entity_id", entity)').length, 3);
  assert.ok(reader.includes("custody?.length !== ids.length")); // A cut or refused read never makes groups.
  assert.doesNotMatch(reader, /\.(insert|update|delete|upsert|rpc)\(/);
});

test("without an answer the rows are as before, and a partial list says so", () => {
  const screen = readFileSync("components/threadflo/checks/AlterationGroups.tsx", "utf8");
  assert.ok(screen.includes("if (!data || rows.some((item) => !data[item.id])) return <>{rows.map((item) => row(item))}</>;"));
  assert.ok(screen.includes("More orders are not shown yet."));
  assert.doesNotMatch(screen, /\b(agent|AI|engine|insight)\b|—/i);
});
