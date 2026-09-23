/**
 * Security unit checks for operational authz helpers (no live DB required).
 * Run: npm run test:ops-security
 */
import assert from "node:assert/strict";
import { hashPayload } from "../lib/server/operational/authz";

function main() {
  const a = hashPayload({ product_id: "p1", quantity: 2 });
  const b = hashPayload({ product_id: "p1", quantity: 2 });
  const c = hashPayload({ product_id: "p1", quantity: 3 });
  assert.equal(a, b);
  assert.notEqual(a, c);
  console.log(JSON.stringify({ ok: true, hashStable: true }));
}

main();
