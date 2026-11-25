import assert from "node:assert/strict";
import {
  validDraftOperation,
  clearDraftRejection,
} from "../lib/threadflo/sales-draft-recovery";
const entity = "97000000-0000-4000-8000-000000000001",
  request = {
    entity,
    id: "97000000-0000-4000-8000-000000000002",
    operation: "97000000-0000-4000-8000-000000000003",
    revision: 2,
    action: "rename",
    name: "Actual customer draft",
  };
assert(validDraftOperation(request, entity));
for (const invalid of [
  null,
  [],
  { ...request, revision: -1 },
  { ...request, revision: "2" },
  { ...request, revision: 2.5 },
  { ...request, operation: "bad" },
  { ...request, entity: "different" },
  { ...request, name: " " },
  { ...request, name: "x".repeat(121) },
  { ...request, action: "confirm" },
])
  assert.equal(validDraftOperation(invalid, entity), false);
assert(
  validDraftOperation({ ...request, action: "restore", name: "" }, entity),
);
for (const status of [400, 401, 403, 409]) {
  assert.equal(clearDraftRejection(false, status), true);
  assert.equal(clearDraftRejection(true, status), false);
}
for (const status of [200, 408, 500, 503])
  assert.equal(clearDraftRejection(false, status), false);
console.log(
  "PASS draft recovery: exact scoped operation/revision; malformed recovery fails closed; first known rejection can clear, but unknown503→later403 never drops the original identity.",
);
