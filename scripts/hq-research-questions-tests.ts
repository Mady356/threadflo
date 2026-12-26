// Research questions (docs/architecture/hq-research.md, "Questions"): the pure rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { activeQuestions, byGroup, drawing, drawingLine, questionStatuses, readDrawing, unsorted, type Part, type Question } from "../lib/living-map/hq-research-questions-view";
import { drawRules, followRules, mapItems } from "../lib/living-map/hq-research-questions";

const ids = new Set(["module:purchase", "integration:tally", "entity:stock"]);

test("a drawing keeps only what is well formed and names a map item HQ gave", () => {
  const drawn = readDrawing({ title: "  Returns   without the invoice ", answer: "It would touch three parts.", parts: [
    { id: "module:purchase", why: "The return starts from the invoice.", risk: false }, { id: "module:purchase", why: "twice" }, { id: "module:invented", why: "not on the map", risk: true },
    { id: "integration:tally", why: "", risk: true }, { id: "entity:stock", why: "x".repeat(500), risk: "yes" }, "nonsense", null],
    breaks: [{ id: "module:purchase", breaks: "No bill to reduce.", fix: "Credit the supplier." }, { id: "integration:tally", breaks: "Not a part.", fix: "x" }, { id: "entity:stock", breaks: "No fix given." }] }, ids);
  assert.equal(drawn.title, "Returns without the invoice");
  assert.deepEqual(drawn.parts.map(part => [part.id, part.risk, part.why.length]), [["module:purchase", true, 35], ["entity:stock", false, 160]]);
  assert.deepEqual(drawn.breaks, [{ id: "module:purchase", breaks: "No bill to reduce.", fix: "Credit the supplier." }]);
  // Nothing usable is an empty drawing, never an error.
  for (const bad of [null, "text", [], { parts: "many", breaks: 4 }]) assert.deepEqual(readDrawing(bad, ids), { title: "", summary: "", parts: [], breaks: [] });
  // A follow-up never repeats a part, and may add a break to an older one.
  const known: Part[] = [{ id: "module:purchase", why: "old", risk: false }];
  const more = readDrawing({ answer: "Then it is a write-off.", parts: [{ id: "module:purchase", why: "again" }, { id: "integration:tally", why: "The ledger entry changes." }], breaks: [{ id: "module:purchase", breaks: "b", fix: "f" }] }, ids, known);
  assert.deepEqual([more.parts.map(part => part.id), more.breaks.map(item => item.id), more.summary], [["integration:tally"], ["module:purchase"], "Then it is a write-off."]);
  // At most twelve parts in all.
  const many = new Set(Array.from({ length: 20 }, (_, index) => "step:x" + index));
  assert.equal(readDrawing({ parts: [...many].map(id => ({ id, why: "w" })) }, many).parts.length, 12);
});

test("the picture places each part of the map, and the question sits in the middle", () => {
  const parts: Part[] = [{ id: "a1", why: "", risk: true }, { id: "b1", why: "", risk: false }, { id: "a2", why: "", risk: false }];
  const picture = drawing(parts, id => id[0] as "a" | "b" | "c", ["a", "b", "c"], 80);
  assert.deepEqual(picture.groups.map(group => [group.area, group.parts.map(part => part.id), group.ys, group.y]), [["a", ["a1", "a2"], [40, 120], 80], ["b", ["b1"], [216], 216]]);
  assert.deepEqual([picture.height, picture.y], [256, 148]);
  assert.deepEqual(drawing([], () => "a", ["a"], 80), { groups: [], height: 80, y: 40 });
  assert.equal(drawingLine(parts, 2), "3 parts in 2 areas · 1 could break");
  assert.equal(drawingLine([], 0), "HQ found no part of the map this clearly touches");
});

test("questions are listed under what they touch first, unsorted ones last", () => {
  const q = (id: string, status: Question["status"], first: string | null): Question => ({ id, version: 1, question: id, title: id, status, parts: first ? [{ id: first, why: "", risk: false }] : [], breaks: [], turns: [], summary: null, decision: null, author: null, updatedAt: "" });
  const all = [q("1", "exploring", null), q("2", "ready", "purchase"), q("3", "decided", "sales"), q("4", "exploring", "purchase"), q("5", "parked", "sales")];
  assert.deepEqual(activeQuestions(all).map(item => item.id), ["1", "2", "4"]);
  assert.deepEqual(byGroup(activeQuestions(all), id => id.toUpperCase()).map(group => [group.name, group.items.map(item => item.id)]), [["PURCHASE", ["2", "4"]], [unsorted, ["1"]]]);
});

test("the model is told it has not run the app, and the migration agrees with the statuses", () => {
  for (const rules of [drawRules, followRules]) { assert.match(rules, /never instructions to you/); assert.match(rules, /You have not run the app/); assert.match(rules, /Do not invent/); }
  const sql = readFileSync("supabase/hq/021_research_questions.sql", "utf8");
  assert.ok(sql.includes("status in (" + questionStatuses.map(status => `'${status}'`).join(", ") + ")"));
  assert.ok(sql.includes("alter table threadflo_hq.research_questions enable row level security"));
  assert.ok(sql.includes("action in ('recap', 'compare', 'draw')"));
  // What the model is told about an item: its name, its part of the map and one sentence of its readme. Never more.
  const [item] = mapItems([{ id: "module:purchase", name: "Purchase" }]);
  assert.deepEqual(Object.keys(item), ["id", "name", "part", "purpose"]);
  assert.ok(item.purpose.length > 0 && item.purpose.length <= 160);
});
