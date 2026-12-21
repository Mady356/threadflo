import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { HQ_PROJECT_ID, shouldBuild } from "./vercel-ignore-build.mjs";

const merchant = "prj_VZdXFhj6SAqKhp5uQNrq1XUnxfvu";
test("HQ builds main and its own branch, nothing else", () => {
  assert.equal(shouldBuild({ project: HQ_PROJECT_ID, branch: "main" }), true);
  assert.equal(shouldBuild({ project: HQ_PROJECT_ID, branch: "claude/hq-worker-queue" }), true);
  assert.equal(shouldBuild({ project: HQ_PROJECT_ID, branch: "claude/some-feature" }), false);
});
test("the merchant app still never builds main or the HQ branch from Git, and builds other branches as before", () => {
  assert.equal(shouldBuild({ project: merchant, branch: "main" }), false);
  assert.equal(shouldBuild({ project: merchant, branch: "claude/hq-worker-queue" }), false);
  assert.equal(shouldBuild({ project: merchant, branch: "codex/new-work" }), true);
  // A production deploy of the merchant app, made by hand from main, is never skipped.
  assert.equal(shouldBuild({ project: merchant, branch: "main", env: "production" }), true);
});
test("the exit code is Vercel's: 1 builds, 0 skips", () => {
  const run = env => { try { execFileSync(process.execPath, ["scripts/vercel-ignore-build.mjs"], { env: { ...process.env, ...env }, stdio: "pipe" }); return 0; } catch (e) { return e.status; } };
  assert.equal(run({ VERCEL_PROJECT_ID: HQ_PROJECT_ID, VERCEL_GIT_COMMIT_REF: "main" }), 1);
  assert.equal(run({ VERCEL_PROJECT_ID: merchant, VERCEL_GIT_COMMIT_REF: "main" }), 0);
});
