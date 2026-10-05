import assert from "node:assert/strict";
import { photoProgress } from "../lib/passport/photo-progress";
const run = { id: "run", status: "queued", stage: "waiting_for_worker" };
assert.match(
  photoProgress(run, "uploading").detail,
  /Analysis has not started/,
);
assert.match(
  photoProgress({ ...run, workerAvailable: false }).title,
  /service unavailable/,
);
assert.match(photoProgress(run).title, /Waiting/);
assert.equal(
  photoProgress({ ...run, status: "processing", stage: "region_detection" })
    .title,
  "Finding details",
);
assert.match(
  photoProgress({ ...run, status: "processing", stage: "region_detection" })
    .detail,
  /Analysis is running/,
);
assert.match(photoProgress({ ...run, status: "completed" }).title, /No reliable details/);
assert.match(photoProgress({ ...run, status: "completed",suggestionCount:1 }).title, /Suggestions ready/);
assert.match(photoProgress({ ...run, status: "completed",reviewedCount:1 }).title, /Reviewed/);
assert.match(
  photoProgress({
    ...run,
    status: "completed",
    suggestionCount: 1,
    result: { stages: [{ id: "colour", status: "failed" }] },
  }).title,
  /Some suggestions/,
);
assert.match(photoProgress({ ...run, status: "cancelled" }).title, /stopped/);
assert.match(photoProgress({ ...run, status: "stale" }).title, /changed/);
console.log(
  "PASS upload, queued, offline-worker, running, partial, completed, stopped and stale labels",
);
