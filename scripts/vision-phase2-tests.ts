import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { captureBoard, coverageBoard, failedSave, foldRequest, recordShot, samePurchase } from "../lib/vision/guided-flow";
import { guidedCaptureEnabled } from "../lib/vision/guided-capture";
import { geometryError, pointerToNormalized, translateGeometry } from "../lib/vision/region-geometry";
import { saveRegion } from "../lib/server/vision-regions";
import type { SessionAsset } from "../lib/vision/capture-session";

assert.equal(guidedCaptureEnabled(), false);
const small = pointerToNormalized({ x: 25, y: 50 }, { left: 0, top: 0, width: 100, height: 200 });
const large = pointerToNormalized({ x: 100, y: 400 }, { left: 0, top: 0, width: 400, height: 800 });
assert.deepEqual(small, { x: 0.25, y: 0.25 });
assert.deepEqual(large, { x: 0.25, y: 0.5 });
assert.equal(pointerToNormalized({ x: 1, y: 1 }, { left: 0, top: 0, width: 0, height: 10 }), null);
const rectangle = { kind: "rectangle" as const, x: 0.1, y: 0.1, width: 0.2, height: 0.3 };
assert.equal(geometryError(rectangle), null);
assert.equal(geometryError({ ...rectangle, width: 0.95 }), "invalid_geometry");
assert.equal(geometryError({ kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.2, y: 0.8 }] }), null);
assert.equal(geometryError({ kind: "polygon", points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }] }), "invalid_geometry");
assert.equal(translateGeometry(rectangle, 0.9, 0), null);

const shot = (view: SessionAsset["view"], generation = 1): SessionAsset => ({ assetId: view, view, stored: true, active: true, originalSha256: `sha-${view}`, generation, version: 1 });
const required = (["overview", "body_detail", "border_detail", "pallu_detail"] as const).map(view => shot(view));
let assets = required;
const board = captureBoard(assets);
assert.deepEqual(board.missing, []);
assert.equal(board.wholeLayoutVerified, false);
assert.equal(board.canSubmit, true);
assert.equal(board.taskStatuses.motif_similarity, "not_applicable");
assert.equal(board.taskStatuses.whole_layout, "not_assessed");
assets = recordShot(assets, shot("overview", 2));
assert.equal(assets.filter(asset => asset.view === "overview" && !asset.active).length, 1);
assert.equal(assets.find(asset => asset.view === "overview" && asset.active)?.generation, 2);
const withMotif = captureBoard([...required, shot("motif_detail")]);
assert.equal(withMotif.taskStatuses.motif_similarity, "not_assessed");
assert.equal(withMotif.wholeLayoutVerified, false);
assert.equal(foldRequest(0).action, "prompt");
assert.equal(foldRequest(1).action, "review");
assert.equal(failedSave("overview.jpg").stored, false);
assert.equal(samePurchase({ draftId: "draft", lineId: "line", entityId: "entity" }, { draftId: "draft", lineId: "line", entityId: "entity" }), true);
const covered = coverageBoard(required, []);
assert.equal(covered.attributesAccepted, false);
assert.equal(covered.wholeLayoutVerified, false);
assert.equal(covered.requiredViews, "satisfied");

async function main() {
  const prior = process.env.THREADFLO_GUIDED_CAPTURE;
  delete process.env.THREADFLO_GUIDED_CAPTURE;
  await assert.rejects(saveRegion({ businessId: "b", userId: "u", role: "purchase" } as never, "session", {
    assetId: "asset", generation: 1, version: 1, sha256: "sha", regionType: "body", geometry: rectangle, width: 800, height: 1200, orientation: 1, idempotencyKey: "region-key-1",
  }), /not enabled/);
  if (prior === undefined) delete process.env.THREADFLO_GUIDED_CAPTURE; else process.env.THREADFLO_GUIDED_CAPTURE = prior;
  const purchase = readFileSync("components/threadflo/purchase-entry/PurchaseEntry.tsx", "utf8");
  const camera = readFileSync("components/vision/GuidedProductCamera.tsx", "utf8").replace(/\s+/g, "");
  const screen = readFileSync("components/vision/saree-capture/SareeCapture.tsx", "utf8");
  assert.match(purchase, /specialistOn/);
  assert.match(purchase, /Return to purchase|SareeCapture/);
  assert.match(screen, /Return to purchase/);
  assert.match(screen, /Retry save/);
  assert.match(screen, /attributesAccepted: false/);
  assert(camera.includes("getTracks()") && camera.includes("t.stop()"));
  assert(!camera.includes("captureJSON"));
  console.log("PASS guided capture policy, geometry, flag, and purchase return");
}
main().catch(error => { console.error(error); process.exit(1); });
