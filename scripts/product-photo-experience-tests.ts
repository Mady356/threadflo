import assert from "node:assert/strict";
import fixture from "../lib/smart-capture/contracts/examples/saree.partial-profile.json";
import { validateProfile } from "../lib/smart-capture/validation";
import {
  currentViews,
  mainPhoto,
  selectPhoto,
} from "../lib/smart-capture/views";
import { applyPassportReview } from "../lib/server/passport-review";
const original = validateProfile(structuredClone(fixture));
let p = structuredClone(original);
const first = currentViews(p)[0];
p.photo_selection = {
  active_ids: currentViews(p)
    .filter((a) => a.kind === "image")
    .map((a) => a.asset_id),
  main_id: first.asset_id,
};
p.assets.push({ ...first, asset_id: "second-same-role" });
p = selectPhoto(p, "second-same-role");
assert(currentViews(p).some((a) => a.asset_id === first.asset_id));
assert.equal(mainPhoto(p)?.asset_id, first.asset_id);
p = selectPhoto(p, "second-same-role", undefined, true);
assert.equal(mainPhoto(p)?.asset_id, "second-same-role");
p.assets.push({ ...first, asset_id: "exact-replacement" });
p = selectPhoto(p, "exact-replacement", first.asset_id);
assert(!currentViews(p).some((a) => a.asset_id === first.asset_id));
assert(p.assets.some((a) => a.asset_id === first.asset_id));
assert(currentViews(p).some((a) => a.asset_id === "second-same-role"));
assert.equal(mainPhoto(p)?.asset_id, "second-same-role");
assert.throws(() => selectPhoto(p, "exact-replacement", "not-this-photo"));
validateProfile(p);
const invalid = structuredClone(p);
invalid.photo_selection!.main_id = "missing";
assert.throws(() => validateProfile(invalid));
assert.deepEqual(p.observations, original.observations);
assert.deepEqual(p.evidence, original.evidence);
const target = {
  component_id: p.components[0].component_id,
  region_id: p.components[0].region_slots.find((r) => r.kind === "body")!
    .region_id,
};
const reviewed = applyPassportReview(
  p,
  {
    operationId: crypto.randomUUID(),
    revision: p.revision,
    edits: [
      {
        action: "set",
        target,
        attribute: "colour.shade_label",
        value: "#65734b",
      },
    ],
  },
  "staff",
  "2026-10-02T23:00:00Z",
).document;
assert.deepEqual(reviewed.assets, p.assets);
assert.deepEqual(reviewed.photo_selection, p.photo_selection);
assert.equal(
  reviewed.review_events.at(-1)?.attribute_key,
  "colour.shade_label",
);
console.log(
  "PASS additive same-role photos, exact replacement, stable main, retained evidence, scoped shade review, invalid photo identity rejection.",
);
