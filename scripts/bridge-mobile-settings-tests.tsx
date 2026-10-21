import assert from "node:assert/strict";
import { BRIDGE_PERMISSION_MESSAGE } from "../components/bridge/MobileBridgeSettings";
import { bridgeContextForUser } from "../lib/bridge/context";
import { legacyRouteDestination } from "../lib/threadflo/routes";
import type { AuthSessionUser } from "../lib/auth-types";

const user = (role: AuthSessionUser["role"], businessId: string | null = "business-a"): AuthSessionUser => ({
  id: `user-${role}`,
  email: `${role}@example.test`,
  name: String(role),
  businessId,
  businessName: "Test business",
  role,
  source: "supabase",
});

assert.equal(bridgeContextForUser(user("owner"))?.canManage, true);
assert.equal(bridgeContextForUser(user("admin"))?.canManage, true);
assert.equal(bridgeContextForUser(user("sales"))?.canManage, false);
assert.equal(bridgeContextForUser(user("viewer"))?.canManage, false);
assert.equal(bridgeContextForUser(user("owner", null)), null);

assert.equal(BRIDGE_PERMISSION_MESSAGE, "Only an owner or admin can connect a shop computer.");
assert.doesNotMatch(BRIDGE_PERMISSION_MESSAGE, /Page not found/i);

assert.equal(legacyRouteDestination("/settings/bridge"), "/more/settings/bridge");
assert.equal(legacyRouteDestination("/more/settings/bridge"), null);

console.log("PASS: Bridge mobile role gating, permission screen and canonical redirect");
