import assert from "node:assert/strict";
import { FULL_PROFILE, parseCapabilityProfile, visibleModules, readCapabilityProfile } from "../../lib/business/capability-profile";
import { ATTRIBUTE_SCHEMAS, validateAttributes } from "../../lib/products/attribute-schemas";
import { transitionTrackingMode, trackingModeForLegacyKind } from "../../lib/canonical";

const MODULES = [{ href: "/purchase" }, { href: "/production" }, { href: "/sales" }, { href: "/more" }] as const;

async function main() {
  // Palki: no row -> today's four tabs.
  assert.deepEqual(parseCapabilityProfile(null), FULL_PROFILE);
  assert.deepEqual(visibleModules(FULL_PROFILE, MODULES), MODULES);
  // Palitu-like retailer without job workers.
  const retail = parseCapabilityProfile({ version: 1, capabilities: { production: false, ecommerce: true }, trackingDefault: "quantity" });
  assert.deepEqual(visibleModules(retail, MODULES).map(m => m.href), ["/purchase", "/sales", "/more"]);
  assert.equal(retail.capabilities.purchase, true);
  assert.equal(retail.trackingDefault, "quantity");
  for (const bad of [{ version: 2, capabilities: {} }, { version: 1, capabilities: { shipping: true } }, { version: 1, capabilities: { sales: "yes" } },
    { version: 1, capabilities: { inventory: false } }, { version: 1, capabilities: {}, trackingDefault: "batch" }, [], "on"])
    assert.throws(() => parseCapabilityProfile(bad));
  parseCapabilityProfile({ version: 1, capabilities: { inventory: false, purchase: false, sales: false, production: false } });
  console.log("PASS capability profile: absent = full (Palki unchanged), production can be hidden, inventory required by stock modules, malformed rejected");

  const stub = (value: unknown, error: unknown = null) => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: value === undefined ? null : { setting_value: value }, error }) }) }) }) }) });
  assert.deepEqual(await readCapabilityProfile(stub(undefined), "g"), FULL_PROFILE);
  await assert.rejects(readCapabilityProfile(stub({ version: 9 }), "g"));
  await assert.rejects(readCapabilityProfile(stub(undefined, Error("db")), "g"));
  console.log("PASS stored profile read: missing row = full, malformed or failed read is an error");

  assert.deepEqual(validateAttributes("headwear.cap.v1", "product", { material: "Cotton twill", closure: "snapback", panels: 6, visor_curve: "flat" }), []);
  assert.deepEqual(validateAttributes("headwear.cap.v1", "product", { closure: "zip", panels: "6" }), ["invalid:closure", "invalid:panels"]);
  assert.deepEqual(validateAttributes("apparel.saree.v1", "variant", { colour: "Rani pink" }), []);
  assert.deepEqual(validateAttributes("apparel.saree.v1", "product", {}), [], "missing values are not errors and are not defaulted");
  assert.deepEqual(validateAttributes("nope.v1", "product", {}), ["unknown_schema:nope.v1"]);
  assert.deepEqual(validateAttributes(null, "product", { anything: 1 }), []);
  for (const id of Object.keys(ATTRIBUTE_SCHEMAS)) assert.match(id, /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+\.v[0-9]+$/, "id fits P01 check");
  console.log("PASS attribute schemas: one shape for saree and cap, merchant options kept, missing values never invented, ids satisfy the DB check");

  // The SQL guards mirror the canonical contract (Agent 2) rather than redefine it.
  assert.equal(trackingModeForLegacyKind("legacy_lot"), "quantity");
  assert.equal(transitionTrackingMode("quantity", "serialized", BigInt(5)).ok, false);
  console.log("PASS canonical tracking contract consumed unchanged");
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
