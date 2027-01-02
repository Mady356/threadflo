// Tests of HQ Problems (docs/architecture/hq-problems.md): the tree, and the checks on what a founder types.
// Storage is tested in hq-problems-db-tests.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleId, sampleProblems, sampleView } from "../lib/hq-problems/sample";
import { above, below, depth, detailOf, grow, howKnown, limits, MOST_LEVELS, problemsMessages, ProblemsError, readProblem, tally, type Branch, type Problem } from "../lib/hq-problems/view";
import { componentRegistry } from "../lib/living-map/component-workspace-server";

const refused = (run: () => unknown, code: string) => assert.throws(run, (error: unknown) => error instanceof ProblemsError && error.code === code, code);
const empty = detailOf(null);
const line = (id: string, parent: string | null, position: number, more: Partial<Problem> = {}): Problem =>
  ({ ...empty, id, parent, position, name: "Problem " + id, version: 1, suggested: true, updatedBy: null, updatedAt: "2026-12-20T06:30:00.000Z", ...more });
const numbers = (statement: Branch | null) => below(statement!).map(branch => branch.number + " " + branch.id);

test("the tree: problems sit under problems, numbered in the order the founders gave them", () => {
  // The rows come in no order. The place under the same parent decides, not the id and not the order they arrived in.
  const rows = [line("leaf", "b", 1), line("b", "top", 2), line("a", "top", 1), line("top", null, 1), line("a2", "a", 2), line("a1", "a", 1), line("deep", "leaf", 1), line("deeper", "deep", 1)];
  const { statement, find } = grow(rows);
  assert.deepEqual([statement!.id, statement!.level, statement!.number], ["top", 0, ""]);
  assert.deepEqual(numbers(statement), ["1 a", "1.1 a1", "1.2 a2", "2 b", "2.1 leaf", "2.1.1 deep", "2.1.1.1 deeper"]);
  assert.deepEqual(numbers(grow([...rows].reverse()).statement), numbers(statement));
  assert.deepEqual(above(find.get("deep")!).map(branch => branch.id), ["leaf", "b", "top"]);
  assert.deepEqual([depth(statement!), depth(find.get("a")!), depth(find.get("a1")!), find.get("deeper")!.level], [4, 1, 0, 4]);
  // Two in the same place still get a number each, and the same one every time.
  assert.deepEqual(numbers(grow([line("top", null, 1), line("y", "top", 1), line("x", "top", 1)]).statement), ["1 x", "2 y"]);
});

test("the tree: nothing that is stored is ever hidden by a broken link", () => {
  // Its parent is gone, two point at each other, and one points at itself. All of them show, last, and it ends.
  const { statement, find } = grow([line("top", null, 1), line("a", "top", 1), line("lost", "gone", 1), line("one", "two", 1), line("two", "one", 1), line("self", "self", 1)]);
  assert.equal(find.size, 6);
  assert.deepEqual(numbers(statement), ["1 a", "2 lost", "3 one", "3.1 two", "4 self"]);
  assert.deepEqual(grow([]), { statement: null, find: new Map() });
  assert.equal(grow([line("a", "top", 1)]).statement, null);
});

test("how a problem is known: what a shop said comes first, and with no proof it is a guess", () => {
  const proof = (...kinds: ("told" | "notes" | "read")[]) => ({ proof: kinds.map((kind, index) => ({ id: "p" + index, kind, who: "Someone", words: null, link: null })) });
  assert.deepEqual([proof(), proof("read"), proof("read", "notes"), proof("read", "notes", "told")].map(howKnown), ["guess", "read", "notes", "told"]);
  // Only the smallest ones are counted. A problem with others under it is carried by those.
  const rows = [line("top", null, 1), line("a", "top", 1, { ...proof("told"), suggested: false }), line("a1", "a", 1, proof("read")), line("a2", "a", 2), line("b", "top", 2, proof("notes"))];
  assert.deepEqual(tally(grow(rows).statement!), { problems: 4, smallest: 3, suggested: 3, told: 0, notes: 1, read: 1, guess: 1 });
});

const known = (id: string) => id === "module:purchase";
const typed = (input: Record<string, unknown>, statement = false) => readProblem({ name: "Bills are retyped", ...input }, statement, known);

test("what a founder types is tidied", () => {
  const { name, detail } = typed({
    name: "  Bills   are\nretyped ", happens: " Each bill is typed again. \r\n\r\n\r\n Nobody checks. ", why: ["  New codes ", "", "No time"],
    proof: [{ id: "p1", kind: "told", who: " A shop owner ", words: " It takes\nall morning ", link: "" }], costs: { text: "An hour a day", link: " https://example.com/hour " },
    measure: " Hours a day spent typing bills ", paid: { kind: "person", what: "A  typist", price: "", link: null }, parts: ["module:purchase", "module:purchase"], note: "", proposed: " Bills are  typed twice ",
  });
  assert.equal(name, "Bills are retyped");
  assert.deepEqual(detail, {
    happens: "Each bill is typed again.\n\nNobody checks.", why: ["New codes", "No time"],
    proof: [{ id: "p1", kind: "told", who: "A shop owner", words: "It takes\nall morning", link: null }], costs: { text: "An hour a day", link: "https://example.com/hour" },
    measure: "Hours a day spent typing bills", paid: { kind: "person", what: "A typist", price: null, link: null }, parts: ["module:purchase"], note: null, proposed: "Bills are typed twice",
  });
  // Left empty, each box is nothing at all. What was sent and is not a box is dropped.
  assert.deepEqual(typed({ happens: "", why: null, proof: undefined, costs: { text: "", link: "" }, paid: null, parts: [], owner: "someone" }).detail, empty);
  // The statement may be longer than a problem's name.
  const long = "Running a shop is hard work. ".repeat(6).trim();
  assert.equal(typed({ name: long }, true).name, long);
  refused(() => typed({ name: long }), "invalid_name");
});

test("what a founder types is refused by name when it is wrong", () => {
  const quote = (more: Record<string, unknown>) => ({ proof: [{ id: "p1", kind: "told", who: "A shop owner", words: null, link: null, ...more }] });
  const wrong: [Record<string, unknown>, string][] = [
    [{ name: " " }, "invalid_name"], [{ name: 7 }, "invalid_name"], [{ happens: "x".repeat(limits.happens + 1) }, "invalid_happens"], [{ why: Array(limits.whys + 1).fill("because") }, "too_many_whys"], [{ why: "because" }, "too_many_whys"],
    [quote({ who: " " }), "invalid_who"], [quote({ kind: "guess" }), "invalid_command"], [quote({ id: "P 1" }), "invalid_command"], [quote({ words: "x".repeat(limits.words + 1) }), "invalid_words"],
    [{ proof: [...quote({}).proof, ...quote({}).proof] }, "invalid_command"], [{ proof: Array.from({ length: limits.proof + 1 }, (_, index) => ({ ...quote({}).proof[0], id: "p" + index })) }, "too_much_proof"],
    [{ costs: { text: "", link: "https://example.com" } }, "invalid_costs"], [{ measure: "x".repeat(limits.measure + 1) }, "invalid_measure"], [{ paid: { kind: "product", what: "" } }, "invalid_what"], [{ paid: { kind: "robot", what: "A robot" } }, "invalid_command"],
    [{ parts: ["module:bakery"] }, "invalid_part"], [{ parts: Array(limits.parts + 1).fill("module:purchase") }, "too_many_parts"], [{ note: "x".repeat(limits.note + 1) }, "invalid_note"], [{ proposed: "x".repeat(limits.name + 1) }, "invalid_name"],
  ];
  for (const [input, code] of wrong) refused(() => typed(input), code);
  refused(() => typed({ name: "" }, true), "invalid_statement");
  // A link opens in the founder's browser, so only a plain https address is kept.
  for (const link of ["http://example.com", "javascript:alert(1)", "example.com", "https://user:pass@example.com", "https://localhost", "https://example.com/a b", 7]) refused(() => typed(quote({ link })), "invalid_link");
  // HQ is not a vault: a key is refused wherever it is pasted.
  const key = ["sk", "live", "0".repeat(24)].join("_");
  for (const input of [{ name: key }, { happens: "the key is " + key }, { why: [key] }, quote({ words: key }), { note: key }, { proposed: key }, { costs: { text: key } }, { measure: key }, { paid: { kind: "product", what: key } }]) refused(() => typed(input), "private_text");
});

test("every refusal has words for the founder", () => {
  for (const code of ["invalid_command", "invalid_name", "invalid_statement", "invalid_happens", "invalid_why", "too_many_whys", "invalid_who", "invalid_words", "too_much_proof", "invalid_costs", "invalid_measure", "invalid_what", "invalid_price", "invalid_note",
    "invalid_link", "invalid_part", "too_many_parts", "private_text", "too_many", "too_deep", "under_itself", "no_parent", "statement_there", "statement_stays", "stale", "not_found", "problems_unstored", "sample_only", "workspace_unavailable"])
    assert.ok(problemsMessages[code], code);
});

test("the example in the code is an invented bakery that follows HQ's own rules", () => {
  const view = sampleView(), parts = new Set(componentRegistry().components.map(component => component.id));
  assert.deepEqual([view.state, view.sample], ["ready", true]);
  const { statement, find } = grow(view.problems);
  assert.deepEqual(below(statement!).map(branch => branch.number), ["1", "1.1", "1.1.1", "1.1.2", "1.2", "1.2.1", "2", "2.1", "2.1.1", "2.1.2"]);
  assert.equal(find.get(sampleId("1.1.2"))!.name, "Rainy days look like any other day");
  for (const problem of sampleProblems()) assert.deepEqual(readProblem({ ...problem }, problem.parent === null, id => parts.has(id)), { name: problem.name, detail: detailOf(problem) });
  assert.ok(depth(statement!) < MOST_LEVELS);
  // What shops said is kept in HQ's database. Every link here goes nowhere.
  for (const url of JSON.stringify(view).match(/https?:\/\/[^"\/]+/g) ?? []) assert.equal(url, "https://example.com");
});
