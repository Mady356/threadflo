// Finishing a to-do on Today: the plain rules (lib/living-map/hq-todo-how-view.ts) and what HQ's AI may say.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { readSuggested } from "../lib/living-map/hq-todo-how";
import { answersFor, asker, askOf, groupTodos, HowError, howText, linkProblem, places, readAnswer, readDoneWhen, readHow, readSteps, readTopic, stepLink, topicsOf, type TodoHow, type TodoStep } from "../lib/living-map/hq-todo-how-view";

const how = (over: Partial<TodoHow> = {}): TodoHow => ({ ask: "steps", steps: [], suggested: false, answer: null, answeredLabel: null, answeredAt: null, seen: false, parent: null, writing: false, topic: null, doneWhen: null, ...over });
const todo = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), owner: "mady", text: "Top up OpenAI", status: "open" as "open" | "done", source: "hq", createdLabel: "mady" as string | null, how: null as TodoHow | null, ...over });
const refused = (code: string) => (error: unknown) => error instanceof HowError && error.code === code;

test("the line under a to-do says where it stands", () => {
  const steps = readSteps([{ text: "Add credit" }, { text: "Set a limit" }, { text: "Scan one bill" }]), done = (n: number): TodoStep[] => steps.map((step, at) => ({ ...step, done: at < n }));
  const say = (item: ReturnType<typeof todo>, all: ReturnType<typeof todo>[] = []) => howText(item, [item, ...all]);
  assert.equal(say(todo()), null); assert.equal(say(todo({ how: how({ steps }) })), "3 steps"); assert.equal(say(todo({ how: how({ steps: done(1) }) })), "Step 2 of 3"); assert.equal(say(todo({ how: how({ steps: steps.slice(0, 1) }) })), "1 step");
  assert.equal(say(todo({ how: how({ steps, suggested: true }) })), "3 steps"); assert.equal(say(todo({ how: how({ writing: true }) })), "Writing the steps…"); assert.equal(say(todo({ how: how({ ask: "choice" }) })), "Yes or no"); assert.equal(say(todo({ how: how({ ask: "choice", answer: "Not yet: after the pilot" }) })), "Not yet: after the pilot");
  const bills = readSteps([{ text: "Add them here", files: { category: "supplier-bills", count: 20 } }]); assert.equal(say(todo({ how: how({ steps: [{ ...bills[0], stored: Array.from({ length: 8 }, () => randomUUID()) }] }) })), "8 of 20 added");
  // A question mark makes it a question until somebody says otherwise.
  assert.equal(say(todo({ text: "What does each prefix mean?", createdLabel: "advik" })), "Question from Advik"); assert.equal(say(todo({ text: "Which CA do we use?" })), "Question"); assert.equal(askOf({ text: "Which CA do we use?", how: how() }), "steps");
  const stuck = todo({ how: how({ steps }) }), question = todo({ owner: "advik", text: "Which GST number?", how: how({ ask: "answer", parent: stuck.id }) });
  assert.equal(say(stuck, [question]), "Waiting on Advik"); assert.equal(say(stuck, [{ ...question, status: "done" }]), "3 steps"); assert.equal(asker(question), "mady"); assert.equal(asker(todo()), null);
  const answered = { ...question, status: "done" as const, how: how({ ask: "answer", answer: "None yet", answeredLabel: "advik", answeredAt: new Date().toISOString() }) };
  assert.deepEqual([answersFor("mady", [answered]).length, answersFor("advik", [answered]).length, answersFor(null, [answered]).length, answersFor("mady", [{ ...answered, how: { ...answered.how, seen: true } }]).length], [1, 0, 0, 0]);
});
test("steps: short, bounded, no secrets, no odd links; a step that stays keeps its tick and its files", () => {
  const file = randomUUID(), [kept] = readSteps([{ text: " Add  them\nhere ", files: { category: "supplier-bills", count: 20 } }]); assert.deepEqual([kept.text, kept.done, kept.stored, kept.link], ["Add them here", false, [], null]);
  const before = [{ ...kept, done: true, stored: [file] }], [again, fresh] = readSteps([{ id: kept.id, text: "Add them all", files: { category: "supplier-bills" }, done: false, stored: [] }, { id: "madeup123", text: "New", done: true }], before);
  assert.deepEqual([again.id, again.done, again.stored], [kept.id, true, [file]]); assert.deepEqual([fresh.done, fresh.id === "madeup123"], [false, false]); assert.notEqual(readSteps([{ id: kept.id, text: "a" }, { id: kept.id, text: "b" }], before)[1].id, kept.id);
  for (const wrong of [null, [], {}, [{}], [{ text: "" }], [{ text: "x".repeat(201) }], [{ text: "x", other: 1 }], Array.from({ length: 13 }, () => ({ text: "x" })), [{ text: "x", files: { category: "nope" } }], [{ text: "x", files: { category: "other", count: 0 } }]]) assert.throws(() => readSteps(wrong), refused("invalid_command"), JSON.stringify(wrong));
  assert.throws(() => readSteps([{ text: "the login is Hunter2024!" }]), refused("private_text"));
  for (const wrong of ["javascript:alert(1)", "http://openai.com", "//evil.example", "/etc/passwd", "https://me:pass@site.example", "https://x", "/internal/control-room/\\evil", "https://site.example/a b"]) assert.throws(() => stepLink(wrong), refused("bad_link"), wrong);
  assert.equal(stepLink("/internal/control-room/map?area=work"), "/internal/control-room/map?area=work"); assert.equal(stepLink(""), null); assert.match(linkProblem("nope")!, /https/); for (const place of places) assert.equal(linkProblem(place.href), null, place.href);
  assert.equal(readAnswer(" LH is lehenga\r\nSR is saree "), "LH is lehenga\nSR is saree"); assert.throws(() => readAnswer("  "), refused("invalid_command")); assert.throws(() => readAnswer("x".repeat(801)), refused("invalid_command"));
  // What the page is handed is read again: a bad link loses its button, a bad row is dropped.
  const seen = readHow({ ...how(), steps: [{ ...kept, files: null, link: "javascript:alert(1)" }, { text: 4 }] })!; assert.deepEqual([seen.steps.length, seen.steps[0].link], [1, null]); assert.equal(readHow({ ask: "x" }), null); assert.equal(readHow(null), null);
});
test("groups: what is due on top, each group under its heading in the list's order, the rest below", () => {
  const item = (text: string, topic: string | null, due: string | null = null) => ({ text, due, status: "open", how: topic ? how({ topic }) : null });
  const open = [item("a", "Pilot"), item("b", null), item("c", "Palki files"), item("d", "pilot"), item("late", "Pilot", "2026-12-25"), item("e", null)], shown = groupTodos(open, "2027-01-01");
  assert.deepEqual([shown.due.map(todo => todo.text), shown.groups.map(group => [group.name, group.todos.map(todo => todo.text)]), shown.rest.map(todo => todo.text), shown.grouped], [["late"], [["Pilot", ["a", "d"]], ["Palki files", ["c"]]], ["b", "e"], true]);
  assert.deepEqual([groupTodos([item("x", null)], "2027-01-01").grouped, topicsOf([...open, { ...item("gone", "Old"), status: "done" }])], [false, ["Pilot", "Palki files"]]);
  assert.deepEqual([readTopic(" Palki   files "), readTopic(""), readTopic(null), readDoneWhen("Advik has seen it run")], ["Palki files", null, null, "Advik has seen it run"]);
  assert.throws(() => readTopic("x".repeat(41)), refused("invalid_command")); assert.throws(() => readDoneWhen("the password is Hunter2024!"), refused("private_text")); assert.throws(() => readTopic(4), refused("invalid_command"));
});
test("HQ's AI can only point at places HQ knows, and never writes an address or a secret", () => {
  const steps = readSuggested({ steps: [{ text: "1. Add credit", place: "openai-billing", files: null }, { text: "Go to https://evil.example", place: null }, { text: "Type the password Hunter2024!", place: null }, { text: "Ask your CA", place: "https://evil.example" }, { text: "Add the bills", place: null, files: { category: "supplier-bills", count: 20 } }, { text: "Odd", files: { category: "made-up", count: 3 } }, 7] });
  assert.deepEqual(steps.map(step => [step.text, step.link, step.button, step.files]), [["Add credit", places.find(place => place.id === "openai-billing")!.href, "Open billing", null], ["Ask your CA", null, null, null], ["Add the bills", null, null, { category: "supplier-bills", count: 20 }], ["Odd", null, null, null]]);
  for (const nothing of [null, {}, { steps: "x" }, { steps: [] }, "text"]) assert.deepEqual(readSuggested(nothing), []);
});
