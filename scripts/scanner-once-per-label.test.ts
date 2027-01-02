// The label camera sees the same label many times a second. It is read once, and again only after it has gone or when asked.
import assert from "node:assert/strict";
import test from "node:test";
import { oncePerLabel } from "../lib/scanner/once-per-label";

/** Plays what the camera sees, a frame every 100 ms from `from`, and returns the time and code of every read. */
function watch(labels: ReturnType<typeof oncePerLabel>, from: number, frames: (string | undefined)[]) {
  return frames.flatMap((code, index) => {
    const now = from + index * 100, read = labels.see(code, now);
    return read ? [[now, read]] : [];
  });
}
const frames = (code: string | undefined, count: number) => Array<string | undefined>(count).fill(code);

test("a label held in view is read once", () => {
  assert.deepEqual(watch(oncePerLabel(), 1000, frames("A", 50)), [[1000, "A"]]);
});

test("another label is read at once", () => {
  assert.deepEqual(watch(oncePerLabel(), 1000, ["A", "A", "B", "B", "A"]), [[1000, "A"], [1200, "B"], [1400, "A"]]);
});

test("the same label counts as new only after it has been out of view", () => {
  // A blurred moment is not enough.
  assert.deepEqual(watch(oncePerLabel(), 1000, ["A", ...frames(undefined, 3), "A"]), [[1000, "A"]]);
  assert.deepEqual(watch(oncePerLabel(), 1000, ["A", ...frames(undefined, 5), "A", "A"]), [[1000, "A"], [1600, "A"]]);
});

test("Scan again reads the label still in view once more, after a moment to move the phone", () => {
  const labels = oncePerLabel();
  assert.deepEqual(watch(labels, 1000, frames("A", 10)), [[1000, "A"]]);
  labels.again(2000);
  assert.deepEqual(watch(labels, 2000, frames("A", 60)), [[3200, "A"]]);
  labels.again(9000);
  assert.deepEqual(watch(labels, 9000, frames("A", 60)), [[10200, "A"]]);
});

test("after Scan again another label is read at once, and the press is used up", () => {
  const labels = oncePerLabel();
  watch(labels, 1000, ["A"]);
  labels.again(2000);
  assert.deepEqual(watch(labels, 2000, ["A", "A", ...frames("B", 40)]), [[2200, "B"]]);
});

test("after Scan again a label that went and came back is read at once, and only once", () => {
  const labels = oncePerLabel();
  watch(labels, 1000, ["A"]);
  labels.again(2000);
  assert.deepEqual(watch(labels, 2000, [...frames(undefined, 5), ...frames("A", 40)]), [[2500, "A"]]);
});
