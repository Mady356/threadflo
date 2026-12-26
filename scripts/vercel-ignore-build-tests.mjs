import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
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
test("a build takes half of its machine's memory: HQ builds on 8 GB, the merchant app on 16 GB", () => {
  const { build } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts;
  const [, sum] = build.match(/^NODE_OPTIONS=--max-old-space-size=\$\(node -p '([^']+)'\) next build$/);
  const gb = 2 ** 30, on = (machine, box) => runInNewContext(sum, { os: { totalmem: () => machine * gb }, process: { constrainedMemory: () => box && box * gb }, console: { error() {} } });
  assert.deepEqual([on(8), on(16), on(64), on(64, 8)], [4096, 8192, 8192, 4096]);
  const real = execFileSync("sh", ["-c", build.replace(/next build$/, "node -p process.env.NODE_OPTIONS")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  assert.match(real, /^--max-old-space-size=\d{3,4}\n$/);
});
test("a build on HQ's 8 GB machine leaves webpack's saved cache alone; the merchant app's 16 GB machine uses it as before", async () => {
  const { smallMachine } = await import("../next.config.mjs"), gb = 2 ** 30;
  assert.deepEqual([smallMachine(8 * gb, 0), smallMachine(16 * gb, 0), smallMachine(15.3 * gb, null), smallMachine(64 * gb, 8 * gb)], [true, false, false, true]);
  // The config read by itself on a machine of each size: a fresh process, so nothing else in this file is affected.
  const settings = box => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `process.constrainedMemory = () => ${box * gb};
    const { default: config } = await import("./next.config.mjs"), old = { cache: { type: "filesystem" }, name: "server" };
    console.log(JSON.stringify([config.experimental ?? null, config.webpack?.(old, { dev: false }).cache ?? null, config.webpack?.(old, { dev: true }).cache.type ?? null]));`],
    { encoding: "utf8", env: { ...process.env, NEXT_DIST_DIR: "a-folder-that-is-not-there" } }));
  assert.deepEqual(settings(8), [{ webpackBuildWorker: true }, false, "filesystem"]);
  if (!smallMachine()) assert.deepEqual(settings(16), [null, null, null]);
});
