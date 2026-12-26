// Torch and zoom on the label camera: shown only when the phone's camera offers them.
import assert from "node:assert/strict";
import test from "node:test";
import { cameraConstraints, cameraControls, nextZoom, NO_CAMERA_CONTROLS, zoomLabel } from "../lib/scanner/camera-controls";

test("a camera that reports nothing gets no controls", () => {
  for (const nothing of [undefined, null, {}, { torch: false }, { torch: [false] }, { zoom: {} }, { zoom: { min: 1 } }, { zoom: { min: "1", max: "8" } }, { zoom: { min: 1, max: NaN } }, "torch"])
    assert.deepEqual(cameraControls(nothing), NO_CAMERA_CONTROLS);
});

test("torch is offered when the camera has a light", () => {
  assert.equal(cameraControls({ torch: true }).torch, true);
  assert.equal(cameraControls({ torch: [false, true] }).torch, true);
  assert.deepEqual(cameraControls({ torch: true }).zoomLevels, []);
});

test("zoom is offered as 1x and 2x only when the camera can double the normal view", () => {
  assert.deepEqual(cameraControls({ zoom: { min: 1, max: 8, step: 0.1 } }), { torch: false, zoomLevels: [1, 2] });
  assert.deepEqual(cameraControls({ zoom: { min: 1, max: 2 } }).zoomLevels, [1, 2]);
  assert.deepEqual(cameraControls({ zoom: { min: 1, max: 1.9 } }).zoomLevels, []);
  assert.deepEqual(cameraControls({ zoom: { min: 1, max: 1 } }).zoomLevels, []);
  // A wide-angle lens below the normal view is never called "1x".
  assert.deepEqual(cameraControls({ zoom: { min: 0.5, max: 10 } }).zoomLevels, [1, 2]);
  assert.deepEqual(cameraControls({ zoom: { min: 0.5, max: 1.5 } }).zoomLevels, []);
  // Some cameras count zoom on their own scale.
  const own = cameraControls({ zoom: { min: 100, max: 400 } });
  assert.deepEqual(own.zoomLevels, [100, 200]);
  assert.deepEqual([zoomLabel(own, 100), zoomLabel(own, 200)], ["1x", "2x"]);
});

test("the zoom button goes round: 1x, 2x, 1x", () => {
  const controls = cameraControls({ torch: true, zoom: { min: 1, max: 5 } });
  assert.equal(nextZoom(controls, 1), 2);
  assert.equal(nextZoom(controls, 2), 1);
  assert.equal(nextZoom(controls, 7), 2); // an unknown value counts as the normal view
  assert.equal(nextZoom(NO_CAMERA_CONTROLS, 1), 1);
  assert.deepEqual([zoomLabel(controls, 1), zoomLabel(controls, 2), zoomLabel(NO_CAMERA_CONTROLS, 1)], ["1x", "2x", "1x"]);
});

test("constraints are built only for what the camera offers", () => {
  const both = cameraControls({ torch: true, zoom: { min: 1, max: 5 } });
  assert.deepEqual(cameraConstraints(both, { torch: true }), { advanced: [{ torch: true }] });
  assert.deepEqual(cameraConstraints(both, { torch: false }), { advanced: [{ torch: false }] });
  assert.deepEqual(cameraConstraints(both, { zoom: 2 }), { advanced: [{ zoom: 2 }] });
  assert.deepEqual(cameraConstraints(both, { torch: true, zoom: 1 }), { advanced: [{ torch: true, zoom: 1 }] });
  assert.equal(cameraConstraints(both, { zoom: 3 }), null); // not a level that is offered
  assert.equal(cameraConstraints(both, {}), null);
  assert.equal(cameraConstraints(NO_CAMERA_CONTROLS, { torch: true, zoom: 2 }), null);
  assert.deepEqual(cameraConstraints(cameraControls({ torch: true }), { torch: true, zoom: 2 }), { advanced: [{ torch: true }] });
});
