import assert from "node:assert/strict";
import { photoProgress } from "../lib/passport/photo-progress";
const run = { id: "run", status: "queued", stage: "waiting_for_worker" };
assert.match(
  photoProgress(run, "uploading").detail,
  /Analysis has not started/,
);
assert.match(
  photoProgress({ ...run, workerAvailable: false }).title,
  /worker offline/,
);
assert.match(photoProgress(run).title, /queued/);
assert.equal(
  photoProgress({ ...run, status: "processing", stage: "region_detection" })
    .title,
  "Analysing photo",
);
assert.match(
  photoProgress({ ...run, status: "processing", stage: "region_detection" })
    .detail,
  /region detection/,
);
assert.match(photoProgress({ ...run, status: "completed" }).title, /finished/);
assert.match(
  photoProgress({
    ...run,
    status: "completed",
    result: { stages: [{ id: "colour", status: "failed" }] },
  }).title,
  /attention/,
);
assert.match(photoProgress({ ...run, status: "cancelled" }).title, /stopped/);
assert.match(photoProgress({ ...run, status: "stale" }).title, /changed/);
console.log(
  "PASS upload, queued, offline-worker, running, partial, completed, stopped and stale labels",
);
