import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HQ_BRANCHES, HQ_PROJECT_ID, shouldBuild } from "./vercel-ignore-build.mjs";

const merchant = "prj_VZdXFhj6SAqKhp5uQNrq1XUnxfvu";
test("a push to main never deploys the merchant app: Git builds of main stay off in vercel.json", () => {
  const { git } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(git.deploymentEnabled.main, false);
  assert.equal(git.deploymentEnabled["hq-production"], false);
  for (const branch of HQ_BRANCHES) assert.notEqual(git.deploymentEnabled[branch], false, branch);
});
test("HQ builds only its own branch", () => {
  assert.equal(shouldBuild({ project: HQ_PROJECT_ID, branch: "claude/hq-worker-queue" }), true);
  for (const branch of ["main", "hq-production", "claude/some-feature"]) assert.equal(shouldBuild({ project: HQ_PROJECT_ID, branch }), false, branch);
});
test("the merchant app skips the HQ branch, builds other branches as before, and a production deploy made by hand is not skipped", () => {
  assert.equal(shouldBuild({ project: merchant, branch: "claude/hq-worker-queue", env: "preview" }), false);
  assert.equal(shouldBuild({ project: merchant, branch: "codex/new-work", env: "preview" }), true);
  assert.equal(shouldBuild({ project: merchant, branch: "main", env: "production" }), true);
});
test("the exit code is Vercel's: 1 builds, 0 skips", () => {
  const run = env => { try { execFileSync(process.execPath, ["scripts/vercel-ignore-build.mjs"], { env: { ...process.env, VERCEL_ENV: "preview", ...env }, stdio: "pipe" }); return 0; } catch (e) { return e.status; } };
  assert.equal(run({ VERCEL_PROJECT_ID: HQ_PROJECT_ID, VERCEL_GIT_COMMIT_REF: "claude/hq-worker-queue" }), 1);
  assert.equal(run({ VERCEL_PROJECT_ID: merchant, VERCEL_GIT_COMMIT_REF: "claude/hq-worker-queue" }), 0);
});
