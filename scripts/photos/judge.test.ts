// People judge first and blind; the model's misses and guesses count, not only its mistakes.
import assert from "node:assert/strict";
import test from "node:test";
import { alpha, compare, judgePage, questions, report, UNSURE, type Answers } from "./judge";
import { blankProfile } from "./profile";

test("agreement between people is 1 when they match and about 0 by chance", () => {
  assert.equal(alpha([["a", "a"], ["b", "b"]]), 1); assert.equal(alpha([["a"], ["b"]]), null);
  // Worked by hand: two of ten pairs differ, 10 a and 10 b among 20 answers.
  const pairs = [...Array(4).fill(["a", "a"]), ...Array(4).fill(["b", "b"]), ["a", "b"], ["b", "a"]];
  assert.ok(Math.abs(alpha(pairs)! - (1 - 0.2 / (200 / 380))) < 1e-9); assert.ok(alpha([["a", "b"], ["b", "a"]])! < 0);
});

test("right, wrong, missed and guessed are kept apart, and either person's answer is accepted", () => {
  const people: Answers[] = [{ 1: { c: ["red"] }, 2: { c: ["red"] }, 3: { c: ["red"] }, 4: { c: [UNSURE] }, 5: { c: [UNSURE] } }, { 1: { c: ["maroon"] }, 2: { c: ["red"] }, 3: { c: ["red"] } }];
  const [line] = compare(people, { 1: { c: ["maroon"] }, 2: { c: ["blue"] }, 3: {}, 4: { c: ["red"] }, 5: {} }, { c: "Main colour", x: "Never asked" });
  assert.deepEqual([line.right, line.wrong, line.missed, line.guessed, line.photos], [2, 1, 1, 1, 5]);
  assert.doesNotMatch(report("m", [line]), /often disagreed/); assert.match(report("m", [{ ...line, photos: 20, agree: 0.4 }]), /People often disagreed on: Main colour/); assert.match(report("m", compare([people[0]], { 1: {} }, { c: "Main colour" })), /Only one person/);
});

test("people see a few plain questions and never a model's answer", () => {
  const asked = questions(blankProfile("saree", ["photo"])); assert.deepEqual(asked.map((q) => q.label), ["Main colour", "Pattern", "Motif", "Work on it", "Border"]);
  const page = judgePage([{ file: "saree </script>.jpg", questions: asked }]); assert.equal(page.match(/<\/script>/g)!.length, 1);
});
