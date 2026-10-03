import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { emptyPhotoProfile } from "../lib/server/product-photo-finalization";
import {
  applyPassportReview,
  type PassportEdit,
} from "../lib/server/passport-review";
import {
  resolveProductKnowledge,
  productFactsText,
} from "../lib/passport/resolved";
import { passportDetails, detailKey } from "../lib/passport/shared";
import {
  catalogueSelections,
  appendVisual,
} from "../lib/smart-capture/profile";
import {
  analysisViews,
  currentViews,
  selectPhoto,
} from "../lib/smart-capture/views";
import {
  captureMedia,
  legacyMediaReferences,
  validateProductMedia,
} from "../lib/passport/media";
import { compactPassportProfile } from "../lib/passport/compact";
let p = emptyPhotoProfile(randomUUID(), randomUUID(), randomUUID(), "kurta");
const target = { component_id: "main", region_id: "neckline" };
let at = Date.parse("2026-10-03T12:00:00Z");
const review = (edit: PassportEdit) => {
  const body = {
    operationId: randomUUID(),
    revision: p.revision,
    edits: [edit],
  };
  p = applyPassportReview(
    p,
    body,
    "reviewer",
    new Date((at += 1000)).toISOString(),
  ).document;
  return body;
};
const body = review({
  action: "set",
  target,
  attribute: "neckline.shape",
  value: "v_neck",
});
assert.equal(
  applyPassportReview(p, body, "reviewer", "2026-10-03T10:00:00Z").replay,
  true,
);
assert.throws(
  () =>
    applyPassportReview(
      p,
      { ...body, operationId: randomUUID() },
      "reviewer",
      "2026-10-03T10:00:00Z",
    ),
  /changed/,
);
const selected = resolveProductKnowledge(p).fields.find(
  (f) => f.attribute === "neckline.shape",
)!.selected!;
assert.equal(selected.value, "v_neck");
assert.equal(
  passportDetails(p).selected.get(detailKey(target, "neckline.shape"))!.value,
  selected.value,
);
assert.equal(
  catalogueSelections(p).find((f) => f.attribute === "neckline.shape")!.value,
  selected.value,
);
assert.match(
  productFactsText("Exact kurta", resolveProductKnowledge(p)),
  /V neck/,
);
p.assets.push({
  asset_id: "front",
  kind: "image",
  origin: "store_upload",
  roles: ["front"],
  component_ids: ["main"],
  asset_version: "1",
});
p = appendVisual(
  p,
  {
    schema_version: "1.0.0",
    category_suggestion: null,
    evidence: [
      {
        evidence_id: "source",
        kind: "image_region",
        asset_id: "front",
        page_number: null,
        bbox: null,
        description: "Whole front photo",
      },
    ],
    observations: [
      {
        target,
        attribute_key: "neckline.shape",
        availability: "value",
        value: "round",
        confidence_band: "low",
        raw_text: "Candidate",
        evidence_ids: ["source"],
      },
    ],
    requested_views: [],
  },
  {
    id: "late-model",
    model: "fixture",
    assetIds: ["front"],
    at: "2026-10-03T11:00:00Z",
  },
);
assert.equal(resolveProductKnowledge(p).fields[0].selected?.value, "v_neck");
review({
  action: "reject",
  target,
  attribute: "neckline.shape",
  observationId: "late-model:o0",
});
assert.equal(resolveProductKnowledge(p).fields[0].selected?.value, "v_neck");
review({
  action: "set",
  target,
  attribute: "neckline.shape",
  availability: "unknown",
});
assert.equal(
  resolveProductKnowledge(p).fields[0].selected?.availability,
  "unknown",
);
review({
  action: "set",
  target,
  attribute: "neckline.shape",
  availability: "not_visible",
  evidenceIds: ["late-model:e0"],
});
assert.equal(
  resolveProductKnowledge(p).fields[0].selected?.availability,
  "not_visible",
);
review({ action: "clear", target, attribute: "neckline.shape" });
assert.equal(resolveProductKnowledge(p).fields[0].selected, null);
assert.equal(resolveProductKnowledge(p).fields[0].suggestions.length, 0);
review({
  action: "set",
  target: { component_id: "main", region_id: null },
  attribute: "colour.primary",
  value: "green",
});
const whole = resolveProductKnowledge(p).fields.find(
  (f) => f.attribute === "colour.primary",
)!;
assert.equal(whole.target.region_id, null);
const compact = compactPassportProfile(p);
assert.equal(
  resolveProductKnowledge(compact).fields.find(
    (f) => f.attribute === "colour.primary",
  )?.selected?.value,
  "green",
);
assert(
  compact.observations.length < p.observations.length,
  "Initial response omits superseded historical proposals",
);
assert.equal(
  resolveProductKnowledge(p).fields.filter(
    (f) => f.attribute === "colour.primary",
  ).length,
  1,
);
for (let i = 0; i < 10; i++) {
  p.assets.push({ ...p.assets[0], asset_id: `extra-${i}` });
  p = selectPhoto(p, `extra-${i}`);
}
assert.equal(currentViews(p).length, 11);
assert.equal(analysisViews(p).length, 8);
const gallery = validateProductMedia(captureMedia(p.subject.item_id, p));
assert.equal(gallery.length, 11);
assert.equal(gallery.filter((a) => a.main).length, 1);
assert.equal(
  validateProductMedia(
    legacyMediaReferences(p.subject.item_id, [{ id: "legacy-only" }]),
  )[0].source,
  "legacy",
);
console.log(
  "PASS shared review/projection helpers: exact neckline in Product/catalogue/Ask formatter; late model preserved; reject/clear/unknown/not-visible; replay/CAS; component colour; bounded analysis separate from gallery; legacy references. HTTP/hosted integration not exercised.",
);
