import assert from "node:assert/strict";
import { validPlanHistory } from "../lib/production/plan-history";
const row = {
  id: "20000000-0000-4000-8000-000000000001",
  reference: "JI-501",
  status: "active",
};
assert(validPlanHistory({ jobs: [], next: null }, 0));
assert(validPlanHistory({ jobs: [row], next: 25 }, 0));
assert(
  validPlanHistory({ jobs: [{ ...row, status: "completed" }], next: 50 }, 25),
);
for (const body of [
  null,
  {},
  { jobs: null, next: null },
  { jobs: [null], next: null },
  { jobs: [{ ...row, id: "foreign-format" }], next: null },
  { jobs: [{ ...row, status: "draft" }], next: null },
  { jobs: [{ ...row, reference: "" }], next: null },
  { jobs: [row, row], next: null },
  { jobs: [], next: 1 },
  { jobs: [], next: 0 },
  { jobs: Array(26).fill(row), next: 25 },
])
  assert(!validPlanHistory(body, 0));
console.log(
  "PASS exact linked plan history: real saved job IDs/references/status, bounded monotonic paging; malformed/failed source cannot infer no Job Issue.",
);
