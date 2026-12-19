// Tests for scripts/lib/temp-workspace.mjs: runs child processes that pass, fail,
// throw and get SIGTERM, and checks what is removed and what is kept.
import assert from "node:assert/strict";
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), "lib", "temp-workspace.mjs");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "tf-temp-workspace-tests-"));
let passed = 0;

function child(body) {
  const file = path.join(work, `child-${passed}-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(file, `import { makeTempDir } from ${JSON.stringify(lib)};\nconst dir = await makeTempDir("tf-tw-");\nconsole.log(dir);\nconst fs = await import("node:fs");\n${body}\n`);
  return file;
}
function run(body, env = {}) {
  const r = spawnSync(process.execPath, [child(body)], { cwd: work, encoding: "utf8", env: { ...process.env, ...env } });
  return { ...r, dir: r.stdout.trim().split("\n")[0] };
}
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}
const diag = (dir) => path.join(work, ".test-diagnostics", path.basename(dir));

try {
  test("passing run removes the folder and keeps nothing", () => {
    const r = run(`fs.writeFileSync(dir + "/shot.png", "png"); fs.writeFileSync(dir + "/big.bin", "x".repeat(1000));`);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!fs.existsSync(r.dir));
    assert.ok(!fs.existsSync(diag(r.dir)));
  });

  test("failing run keeps diagnostics, drops bulk files, removes the folder", () => {
    const r = run(`fs.mkdirSync(dir + "/run"); fs.writeFileSync(dir + "/run/shot.png", "png"); fs.writeFileSync(dir + "/manifest.json", "{}"); fs.writeFileSync(dir + "/db.bin", "x"); process.exitCode = 1;`);
    assert.equal(r.status, 1);
    assert.ok(!fs.existsSync(r.dir));
    assert.equal(fs.readFileSync(path.join(diag(r.dir), "run/shot.png"), "utf8"), "png");
    assert.ok(fs.existsSync(path.join(diag(r.dir), "manifest.json")));
    assert.ok(!fs.existsSync(path.join(diag(r.dir), "db.bin")));
    assert.match(r.stderr, /kept 2 diagnostic file/);
  });

  test("uncaught error counts as a failure", () => {
    const r = run(`fs.writeFileSync(dir + "/error.log", "boom"); throw new Error("boom");`);
    assert.notEqual(r.status, 0);
    assert.ok(!fs.existsSync(r.dir));
    assert.ok(fs.existsSync(path.join(diag(r.dir), "error.log")));
  });

  test("if diagnostics cannot be copied the whole folder is kept", () => {
    // A file where the .test-diagnostics folder should be makes the copy fail.
    const cwd = path.join(work, "blocked");
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, ".test-diagnostics"), "not a folder");
    const r = spawnSync(process.execPath, [child(`fs.writeFileSync(dir + "/a.log", "a"); process.exitCode = 2;`)], { cwd, encoding: "utf8" });
    const dir = r.stdout.trim();
    assert.equal(r.status, 2);
    assert.ok(fs.existsSync(path.join(dir, "a.log")), "kept whole");
    assert.match(r.stderr, /kept the whole temp folder/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("THREADFLO_KEEP_TEMP=1 keeps the folder", () => {
    const r = run(`fs.writeFileSync(dir + "/a", "a");`, { THREADFLO_KEEP_TEMP: "1" });
    assert.equal(r.status, 0);
    assert.ok(fs.existsSync(r.dir));
    fs.rmSync(r.dir, { recursive: true, force: true });
  });

} catch (e) {
  fs.rmSync(work, { recursive: true, force: true });
  throw e;
}

// SIGTERM mid-run (async, so outside the synchronous tests above).
const sigterm = await new Promise((resolve) => {
  const p = spawn(process.execPath, [child(`fs.writeFileSync(dir + "/progress.log", "half"); setInterval(() => {}, 1000);`)], { cwd: work });
  let out = "";
  p.stdout.on("data", (d) => {
    out += d;
    if (out.includes("\n")) p.kill("SIGTERM");
  });
  p.on("close", (code) => resolve({ code, dir: out.trim() }));
});
try {
  assert.equal(sigterm.code, 143);
  assert.ok(!fs.existsSync(sigterm.dir));
  assert.ok(fs.existsSync(path.join(diag(sigterm.dir), "progress.log")));
  passed++;
  console.log("ok - SIGTERM during a run keeps diagnostics and removes the folder");
} finally {
  fs.rmSync(work, { recursive: true, force: true });
  const left = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("tf-tw-"));
  if (left.length) {
    console.error(`temp folders left behind: ${left.join(", ")}`);
    process.exitCode = 1;
  }
}
console.log(`\n${passed} temp workspace tests passed`);
