import assert from "node:assert/strict";
import {
  classificationQuestions11,
  interpretClassification11,
} from "../../lib/vision/category/classification-v11";
import { field } from "./questions";
const questions = classificationQuestions11().filter(
  (q) => q.attribute === field,
);
const answers = Object.fromEntries(
  questions.map((q) => [
    q.id,
    {
      type: "choice",
      confidence: 0.8,
      choice:
        q.option === "__visibility"
          ? "visible"
          : q.option === "letter"
            ? "yes"
            : q.option === "emblem"
              ? "insufficient_evidence"
              : "no",
    },
  ]),
);
function result(qs = questions) {
  return interpretClassification11(qs, answers).find((a) => a.key === field)!;
}
assert.deepEqual(result().value, ["letter"]);
assert.equal(
  result(questions.filter((q) => q.option !== "__visibility")).reason,
  "incomplete_question_contract",
);
answers[questions[0].id].choice = "hidden";
assert.equal(result().status, "abstained");
assert.equal(result().value, null);
answers[questions[0].id].choice = "unsupported-choice";
assert.equal(result().status, "api_error");
console.log(
  "PASS explicit yes, abstention, malformed choices and missing visibility contract",
);
