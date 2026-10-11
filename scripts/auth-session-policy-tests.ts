import assert from "node:assert/strict";
import { isTemporaryAuthError, sessionResponseKind } from "../lib/auth/session-policy";

for (const status of [429, 500, 502, 503, 504]) {
  assert.equal(sessionResponseKind(status), "unavailable");
  assert.equal(isTemporaryAuthError({ status }), true);
}
assert.equal(isTemporaryAuthError({ name: "AuthRetryableFetchError", status: 0 }), true);
assert.equal(isTemporaryAuthError(null), false);
for (const status of [400, 401, 403]) assert.equal(isTemporaryAuthError({ status }), false);
assert.equal(sessionResponseKind(401), "expired");
assert.equal(sessionResponseKind(403), "blocked");
assert.equal(sessionResponseKind(200), "valid");
console.log("Auth session policy: temporary failures, expiry, and access denial passed");
