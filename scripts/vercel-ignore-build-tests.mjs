import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HQ_BRANCHES, HQ_PROJECT_ID, isJobBranch, shouldBuild } from "./vercel-ignore-build.mjs";

const merchant = "prj_VZdXFhj6SAqKhp5uQNrq1XUnxfvu";
test("vercel.json runs this script, lets HQ's branches reach it and never builds the placeholder production branch", () => {
  const { git, ignoreCommand } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(ignoreCommand, "node scripts/vercel-ignore-build.mjs");
  assert.equal(git.deploymentEnabled["hq-production"], false);
  for (const branch of HQ_BRANCHES) assert.notEqual(git.deploymentEnabled[branch], false, branch);
});
test("no project ever builds a branch an HQ job made", () => {
  const { git } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(git.deploymentEnabled["hq/**"], false);
  // Vercel deploys when any matching rule is true, so no rule may switch a branch on.
  assert.ok(Object.values(git.deploymentEnabled).every(value => value === false));
  for (const project of [merchant, HQ_PROJECT_ID, ""]) for (const branch of ["hq/job-1a2b3c4d", "hq/job-1a2b3c4d-2", "HQ/job-1a2b3c4d"]) {
    assert.equal(shouldBuild({ project, branch }), false, branch);
  }
  assert.equal(isJobBranch("hq-production"), false);
  assert.equal(shouldBuild({ project: merchant, branch: "codex/hq/thing" }), true);
});
test("HQ builds only the branches it follows", () => {
  for (const branch of HQ_BRANCHES) assert.equal(shouldBuild({ project: HQ_PROJECT_ID, branch }), true, branch);
  for (const branch of ["hq-production", "claude/some-feature"]) assert.equal(shouldBuild({ project: HQ_PROJECT_ID, branch }), false, branch);
});
test("a push to main never builds the merchant app, even if Vercel calls it production; other branches build as before", () => {
  const run = env => { try { execFileSync(process.execPath, ["scripts/vercel-ignore-build.mjs"], { env: { ...process.env, ...env }, stdio: "pipe" }); return 0; } catch (e) { return e.status; } };
  for (const VERCEL_ENV of ["production", "preview"]) for (const VERCEL_GIT_COMMIT_REF of HQ_BRANCHES) {
    assert.equal(run({ VERCEL_PROJECT_ID: merchant, VERCEL_GIT_COMMIT_REF, VERCEL_ENV }), 0);
    assert.equal(run({ VERCEL_PROJECT_ID: HQ_PROJECT_ID, VERCEL_GIT_COMMIT_REF, VERCEL_ENV }), 1);
  }
  assert.equal(run({ VERCEL_PROJECT_ID: merchant, VERCEL_GIT_COMMIT_REF: "codex/new-work", VERCEL_ENV: "preview" }), 1);
});
