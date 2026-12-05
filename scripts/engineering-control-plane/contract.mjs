import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const demo = JSON.parse(readFileSync(new URL("./demo-goal.json", import.meta.url), "utf8"));
export const hash = (input) => createHash("sha256").update(input).digest("hex");
export const json = (input) => JSON.stringify(input);
export const agentId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const goalId = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const activeStates = ["planning", "executing", "verifying"];
export const stopStates = ["completed", "failed", "cancelled"];

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

export function validateGoal(input) {
  if (!goalId.test(input?.id ?? "")) throw new Error("Invalid goal ID");
  if (json(canonical({ ...input, id: demo.id })) !== json(canonical(demo))) throw new Error("Goal exceeds the reviewed Phase 1 profile");
  // Persist the known shape and ordering, independent of JSON key order on resubmission.
  return { ...structuredClone(demo), id: input.id };
}

const scenarios = ["lost_acknowledgement", "replaced_claim", "duplicate_delivery"];
const dispositions = ["deferred", "recovered", "fenced", "held", "reconciled"];
const cases = [
  { scenario: "lost_acknowledgement", disposition: "held", duplicates: 0, expected: "accept" },
  { scenario: "replaced_claim", disposition: "fenced", duplicates: 0, expected: "accept" },
  { scenario: "lost_acknowledgement", disposition: "reconciled", duplicates: 0, expected: "reject" },
  { scenario: "duplicate_delivery", disposition: "fenced", duplicates: 1, expected: "reject" },
];

export const outputSchema = {
  type: "object", additionalProperties: false, required: ["plan", "cases"],
  properties: {
    plan: { type: "array", items: { type: "string" } },
    cases: {
      type: "array", items: {
        type: "object", additionalProperties: false, required: ["scenario", "disposition", "duplicates", "expected"],
        properties: {
          scenario: { type: "string", enum: scenarios }, disposition: { type: "string", enum: dispositions },
          duplicates: { type: "integer", enum: [0, 1] }, expected: { type: "string", enum: ["accept", "reject"] },
        },
      },
    },
  },
};

export function parseProposal(text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > 8_192) throw new Error("Proposal too large or absent");
  const value = JSON.parse(text);
  if (!value || Object.keys(value).sort().join() !== "cases,plan" || !Array.isArray(value.plan)
    || value.plan.length < 1 || value.plan.length > 4 || !value.plan.every(step => typeof step === "string" && step.length > 0 && step.length <= 300)) {
    throw new Error("Invalid implementation plan");
  }
  return { planSteps: value.plan.length, cases: normalizeCases(value.cases) };
}

export function normalizeCases(input) {
  if (!Array.isArray(input) || input.length > 4) throw new Error("Invalid fixture length");
  return input.map(row => {
    if (!row || Object.keys(row).sort().join() !== "disposition,duplicates,expected,scenario"
      || !scenarios.includes(row.scenario) || !dispositions.includes(row.disposition)
      || ![0, 1].includes(row.duplicates) || !["accept", "reject"].includes(row.expected)) throw new Error("Invalid fixture fields");
    const { scenario, disposition, duplicates, expected } = row;
    return { scenario, disposition, duplicates, expected };
  });
}

const caseKey = ({ scenario, disposition, duplicates, expected }) => json([scenario, disposition, duplicates, expected]);
export const fixtureDigest = (fixture) => hash(json(fixture.map(caseKey).sort()));

export function verifyFixture(fixture, assertRecovery) {
  const observed = fixture.map(row => {
    try {
      assertRecovery(row.scenario, row.disposition, row.duplicates);
      return "accept";
    } catch (error) {
      if (error?.code !== "ERR_ASSERTION") throw error;
      return "reject";
    }
  });
  const expected = new Set(fixture.map(caseKey));
  const missing = cases.filter(row => !expected.has(caseKey(row))).map(caseKey);
  const wrong = fixture.filter((row, index) => observed[index] !== row.expected).map(caseKey);
  return { passed: missing.length === 0 && wrong.length === 0 && fixture.length === cases.length, missing, wrong, checked: observed.length };
}
