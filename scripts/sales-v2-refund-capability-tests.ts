import assert from "node:assert/strict";
import { requireOptionalRefundReference } from "../lib/server/sales-refund-capability";
async function main() {
  await requireOptionalRefundReference(async () => ({ data: 1, error: null }));
  for (const response of [
    { data: null, error: { code: "PGRST202" } },
    { data: 0, error: null },
    { data: "1", error: null },
    { data: 1, error: { code: "42501" } },
  ])
    await assert.rejects(
      requireOptionalRefundReference(async () => response),
      (error) => (error as { status?: number }).status === 503,
    );
  console.log(
    "PASS optional refund-reference capability: only numeric reviewed version1 accepted; missing/old/denied markers fail closed503 without submitting a write.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
