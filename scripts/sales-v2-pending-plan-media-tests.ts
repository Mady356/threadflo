import assert from "node:assert/strict";
import {
  readPendingPlanOriginal,
  samePlanOriginal,
  validPlanExecutionAttachments,
} from "../lib/production/pending-plan-media";
const id = (n: number) =>
  `75000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = { entity: id(1), order: id(2), line: id(3), revision: 4 },
  attachment = {
    id: id(4),
    kind: "photo" as const,
    name: "fictional.png",
    mime: "image/png",
    size: 12,
  };
const retained = {
  ...scope,
  version: 1 as const,
  attachment,
  sha256: "a".repeat(64),
  status: "pending" as const,
};
assert.equal(readPendingPlanOriginal(retained, scope), retained);
assert.equal(
  readPendingPlanOriginal({ ...retained, status: "stored" }, scope).attachment
    .id,
  attachment.id,
);
for (const bad of [
  null,
  {},
  { ...retained, entity: id(5) },
  { ...retained, order: id(5) },
  { ...retained, line: id(5) },
  { ...retained, revision: 5 },
  { ...retained, sha256: "bad" },
  { ...retained, status: "discarded" },
  { ...retained, attachment: { ...attachment, size: 0 } },
])
  assert.throws(() => readPendingPlanOriginal(bad, scope));
assert(samePlanOriginal(retained, attachment, "a".repeat(64)));
for (const changed of [
  { ...attachment, id: id(5) },
  { ...attachment, name: "other.png" },
  { ...attachment, mime: "image/jpeg" },
  { ...attachment, size: 13 },
])
  assert.equal(samePlanOriginal(retained, changed, "a".repeat(64)), false);
assert.equal(samePlanOriginal(retained, attachment, "b".repeat(64)), false);
assert(validPlanExecutionAttachments([]));
assert(validPlanExecutionAttachments([attachment]));
for (const invalid of [
  null,
  {},
  [attachment, attachment],
  [{ ...attachment, kind: "other" }],
  Array.from({ length: 17 }, (_, i) => ({ ...attachment, id: id(i + 10) })),
])
  assert.equal(validPlanExecutionAttachments(invalid), false);
assert.equal(
  JSON.stringify(retained),
  JSON.stringify({
    ...scope,
    version: 1,
    attachment,
    sha256: "a".repeat(64),
    status: "pending",
  }),
);
console.log(
  "PASS pending plan media exact original UUID/hash/metadata, store/source/revision isolation, corrupt-cache fail closed, stored-then-stage recovery and16 unique supported attachment cap; no upload or command executed.",
);
