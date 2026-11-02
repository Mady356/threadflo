/**
 * Onboarding policy tests. No SMS provider is called.
 * Run: npx tsx scripts/onboarding-tests.ts
 */
import assert from "node:assert/strict";
import { phonesMatch, toE164 } from "../lib/onboarding/phone";
import {
  assertMemberRemoval,
  assertRoleChange,
  invitationIsOpen,
  resendAllowed,
} from "../lib/onboarding/policy";

assert.equal(toE164("91", "98765 43210"), "+919876543210");
assert.equal(toE164("91", "09876543210"), "+919876543210");
assert.equal(toE164("91", "12345"), null);
assert.equal(toE164("971", "501234567"), "+971501234567");
assert.equal(phonesMatch("+919876543210", "919876543210"), true);
assert.equal(phonesMatch("+919876543210", "+919999999999"), false);

const now = Date.parse("2026-09-26T00:00:00.000Z");
assert.equal(resendAllowed(null, 0, now).ok, true);
assert.equal(resendAllowed(new Date(now - 5000).toISOString(), 1, now).ok, false);
assert.equal(resendAllowed(new Date(now - 31000).toISOString(), 1, now).ok, true);
assert.equal(resendAllowed(null, 5, now).ok, false);

assert.equal(invitationIsOpen("pending", new Date(now + 1000).toISOString(), now), true);
assert.equal(invitationIsOpen("pending", new Date(now - 1000).toISOString(), now), false);
assert.equal(invitationIsOpen("revoked", new Date(now + 1000).toISOString(), now), false);

assert.equal(assertRoleChange({
  actorRole: "sales",
  targetRole: "purchase",
  nextRole: "admin",
  ownerCount: 1,
  targetIsSelf: true,
}).ok, false);

assert.equal(assertRoleChange({
  actorRole: "admin",
  targetRole: "sales",
  nextRole: "owner",
  ownerCount: 1,
  targetIsSelf: false,
}).ok, false);

assert.equal(assertRoleChange({
  actorRole: "admin",
  targetRole: "owner",
  nextRole: "admin",
  ownerCount: 1,
  targetIsSelf: false,
}).ok, false);

assert.equal(assertRoleChange({
  actorRole: "owner",
  targetRole: "sales",
  nextRole: "production",
  ownerCount: 1,
  targetIsSelf: false,
}).ok, true);

assert.equal(assertMemberRemoval({
  actorRole: "owner",
  targetRole: "owner",
  ownerCount: 1,
  targetIsSelf: true,
}).ok, false);

assert.equal(assertMemberRemoval({
  actorRole: "admin",
  targetRole: "sales",
  ownerCount: 1,
  targetIsSelf: false,
}).ok, true);

console.log("onboarding policy tests passed");
