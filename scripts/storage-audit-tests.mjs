// Tests for scripts/storage-audit.mjs. Builds throwaway git repositories in the OS
// temp folder and always removes them, even on failure.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { activitySnapshot, applyPlan as realApplyPlan, audit as realAudit, classify, restoreQuarantine, storageHealth } from "./storage-audit.mjs";

// Deterministic process activity: a complete snapshot with nothing open. Tests that
// exercise lsof itself pass their own runner or activity.
const act = (o = {}) => ({ complete: true, problems: [], cwds: [], files: [], processes: 1, ...o });
const CLEAN = act();
const audit = (o) => realAudit({ activity: CLEAN, ...o });
const applyPlan = (plan, o = {}) => realApplyPlan(plan, { activity: CLEAN, ...o });

const DAY = 24 * 3600_000;
const OLD = new Date(Date.now() - 3 * DAY);
let passed = 0;
const tmpRoots = [];

function sh(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function write(root, rel, content = "x", { old = true } = {}) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  if (old) ageTree(root, rel);
}

// Back-date a path and its parents up to the root so the "recently changed" guard passes.
function ageTree(root, rel) {
  let cur = rel;
  while (cur && cur !== ".") {
    fs.utimesSync(path.join(root, cur), OLD, OLD);
    cur = path.dirname(cur);
  }
}

function ageAll(dir) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) ageAll(p);
    fs.utimesSync(p, OLD, OLD);
  }
}

function snapshot(dir) {
  const out = [];
  const walk = (d) => {
    for (const n of fs.readdirSync(d).sort()) {
      if (n === ".git") continue;
      const p = path.join(d, n);
      const st = fs.lstatSync(p);
      out.push(`${path.relative(dir, p)}:${st.isDirectory() ? "d" : st.size}:${st.mtimeMs}`);
      if (st.isDirectory() && !st.isSymbolicLink()) walk(p);
    }
  };
  walk(dir);
  return out.join("\n");
}

function makeRepo() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "tf-storage-audit-"));
  tmpRoots.push(base);
  const root = path.join(base, "repo");
  fs.mkdirSync(root);
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.email", "test@example.invalid");
  sh(root, "config", "user.name", "Test");
  write(root, ".gitignore", [".next/", ".next-*/", "test-results/", "node_modules/", "models/", ".env*.local", "scripts/.*.bundle.cjs", "*.tsbuildinfo", ".storage-quarantine/", "local.sqlite", "tracked-but-ignored.bundle/", "deployments/", "bridge-agent/src-tauri/target/"].join("\n"));
  write(root, "src/app.ts", "export {}\n");
  sh(root, "add", ".");
  sh(root, "commit", "-q", "-m", "init");
  return { base, root };
}

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`not ok - ${name}`);
    throw e;
  }
}

try {
  test("classify rules", () => {
    assert.equal(classify(".next", true).cls, "regenerable");
    assert.equal(classify(".next-preview", true).cls, "regenerable");
    assert.equal(classify("apps/web/.next", true).cls, "regenerable");
    assert.equal(classify("scripts/.owner-test.bundle.cjs", false).cls, "regenerable");
    assert.equal(classify("test-results", true).cls, "regenerable");
    assert.equal(classify("node_modules", true).cls, "dependencies");
    assert.equal(classify("node_modules", true, { includeDeps: true }).cls, "regenerable");
    for (const p of ["models", "datasets", ".venv-vision", ".data", ".threadflo-local", "benchmarks", "external", ".env.local", "env.local.staging", "backup/x", "a/weights.onnx", "x.sqlite", "dump.sql.gz", ".next/models"]) {
      assert.equal(classify(p, !/\./.test(path.basename(p))).cls, "protected", p);
    }
    assert.equal(classify(".playwright-browsers", true).cls, "review");
    assert.equal(classify("mystery", true).cls, "review");
  });

  test("dry run reports and changes nothing", () => {
    const { root } = makeRepo();
    write(root, ".next/cache/big", "b".repeat(50_000));
    write(root, ".next-preview/server/page.js", "p");
    write(root, "test-results/run/trace.zip", "t");
    write(root, "scripts/.owner-test.bundle.cjs", "bundle");
    write(root, "models/sam.onnx", "weights");
    write(root, ".env.local", "SECRET=1");
    write(root, "local.sqlite", "db");
    write(root, "node_modules/react/index.js", "r");
    write(root, "notes/draft.md", "uncommitted work");
    const before = snapshot(root);
    const plan = audit({ root });
    assert.equal(snapshot(root), before, "audit must not change the tree");
    const cls = Object.fromEntries(plan.items.map((i) => [i.path, i.cls]));
    assert.equal(cls[".next"], "regenerable");
    assert.equal(cls[".next-preview"], "regenerable");
    assert.equal(cls["test-results"], "review", "a trace.zip may be the only copy of a run's evidence");
    assert.equal(cls["scripts/.owner-test.bundle.cjs"], "regenerable");
    assert.equal(cls["models"], "protected");
    assert.equal(cls[".env.local"], "protected");
    assert.equal(cls["local.sqlite"], "protected");
    assert.equal(cls["node_modules"], "dependencies");
    assert.equal(cls["notes"], "protected", "untracked work is protected");
    assert.ok(plan.items.find((i) => i.path === ".next").bytes >= 50_000);
    assert.equal(plan.worktrees[0].untracked, 1);
  });

  test("guards downgrade risky regenerable folders to review", () => {
    const { root } = makeRepo();
    write(root, ".next/recent.js", "r", { old: false });
    write(root, "test-results/a/evidence.sqlite", "db");
    write(root, "scripts/x", "target");
    write(root, ".next-linked/keep", "k");
    fs.symlinkSync(path.join(root, "scripts"), path.join(root, ".next-linked", "link"));
    ageTree(root, ".next-linked");
    const plan = audit({ root });
    const by = Object.fromEntries(plan.items.map((i) => [i.path, i]));
    assert.equal(by[".next"].cls, "review");
    assert.match(by[".next"].reasons.join(), /changed within/);
    assert.equal(by["test-results"].cls, "review");
    assert.match(by["test-results"].reasons.join(), /protected files/);
    assert.equal(by[".next-linked"].cls, "review");
    assert.match(by[".next-linked"].reasons.join(), /symlink/);
  });

  test("apply without --yes is a dry run; with --yes it quarantines only eligible entries", () => {
    const { root } = makeRepo();
    write(root, ".next/cache/a", "aaa");
    write(root, "scripts/.demo.bundle.cjs", "bundle");
    write(root, "models/w.onnx", "w");
    write(root, "node_modules/x/i.js", "i");
    const plan = audit({ root });
    const before = snapshot(root);
    const logs = [];
    const dry = applyPlan(plan, { log: (l) => logs.push(l) });
    assert.equal(snapshot(root), before, "apply without --yes must not change the tree");
    assert.deepEqual(dry.map((r) => r.action).sort(), ["would-move", "would-move"]);

    const res = applyPlan(plan, { yes: true, log: () => {} });
    assert.deepEqual(res.filter((r) => r.action === "moved").map((r) => r.path).sort(), [".next", "scripts/.demo.bundle.cjs"]);
    assert.ok(!fs.existsSync(path.join(root, ".next")));
    assert.ok(fs.existsSync(path.join(root, "models/w.onnx")), "models untouched");
    assert.ok(fs.existsSync(path.join(root, "node_modules/x/i.js")), "deps untouched without --include-deps");
    const q = fs.readdirSync(path.join(root, ".storage-quarantine"));
    assert.equal(q.length, 1);
    const qDir = path.join(root, ".storage-quarantine", q[0]);
    assert.equal(fs.readFileSync(path.join(qDir, ".next/cache/a"), "utf8"), "aaa", "contents preserved");
    assert.equal(sh(root, "status", "--porcelain"), "", "quarantine is ignored and tree stays clean");

    restoreQuarantine(qDir, { log: () => {} });
    assert.equal(fs.readFileSync(path.join(root, ".next/cache/a"), "utf8"), "aaa", "restored");
    assert.equal(fs.readFileSync(path.join(root, "scripts/.demo.bundle.cjs"), "utf8"), "bundle");
  });

  test("apply re-checks: changed, newly tracked or vanished entries are skipped", () => {
    const { root } = makeRepo();
    write(root, ".next/a", "a");
    write(root, "test-results/r", "r");
    write(root, "scripts/.gone.bundle.cjs", "g");
    const plan = audit({ root });
    // Changed after the plan.
    write(root, ".next/b", "new", { old: false });
    // Tracked after the plan (forced add of an ignored file).
    sh(root, "add", "-f", "test-results/r");
    sh(root, "commit", "-q", "-m", "track evidence");
    // Removed after the plan.
    fs.rmSync(path.join(root, "scripts/.gone.bundle.cjs"));
    const res = applyPlan(plan, { yes: true, log: () => {} });
    assert.ok(res.every((r) => r.action === "skipped"), JSON.stringify(res.map((r) => [r.path, r.action, r.problems])));
    assert.ok(fs.existsSync(path.join(root, ".next/a")));
    assert.ok(fs.existsSync(path.join(root, "test-results/r")));
  });

  test("tampered plans cannot reach outside the worktree or protected paths", () => {
    const { base, root } = makeRepo();
    write(base, "outside/.next/x", "x");
    write(root, "models/.next/w", "w");
    const plan = audit({ root });
    plan.items.push(
      { worktree: root, path: "../outside/.next", cls: "regenerable", topMtimeMs: fs.lstatSync(path.join(base, "outside/.next")).mtimeMs, bytes: 1 },
      { worktree: root, path: "models/.next", cls: "regenerable", topMtimeMs: fs.lstatSync(path.join(root, "models/.next")).mtimeMs, bytes: 1 },
      { worktree: root, path: "src", cls: "regenerable", topMtimeMs: fs.lstatSync(path.join(root, "src")).mtimeMs, bytes: 1 },
    );
    const res = applyPlan(plan, { yes: true, log: () => {} });
    assert.ok(res.every((r) => r.action === "skipped"));
    assert.ok(fs.existsSync(path.join(base, "outside/.next/x")));
    assert.ok(fs.existsSync(path.join(root, "models/.next/w")));
    assert.ok(fs.existsSync(path.join(root, "src/app.ts")));
  });

  test("worktrees: each audited, unpushed and dirty state reported", () => {
    const { base, root } = makeRepo();
    const wt = path.join(base, "wt-feature");
    sh(root, "worktree", "add", "-q", "-b", "feature", wt);
    write(wt, "feature.txt", "f");
    sh(wt, "add", ".");
    sh(wt, "commit", "-q", "-m", "local only");
    write(wt, "src/app.ts", "changed\n");
    write(wt, ".next/cache/c", "c");
    ageAll(path.join(wt, ".next"));
    fs.utimesSync(path.join(wt, ".next"), OLD, OLD);
    const plan = audit({ root });
    assert.equal(plan.worktrees.length, 2);
    const f = plan.worktrees.find((w) => w.branch === "feature");
    assert.equal(f.dirtyTracked, 1);
    assert.ok(f.unpushed >= 1);
    assert.ok(plan.items.some((i) => i.worktree === f.path && i.path === ".next" && i.cls === "regenerable"));
  });

  test("tracked report finds duplicates and tracked generated files", () => {
    const { root } = makeRepo();
    write(root, "a/font.ttf", "same-bytes");
    write(root, "b/font.ttf", "same-bytes");
    write(root, ".DS_Store", "ds");
    sh(root, "add", "-f", ".");
    sh(root, "commit", "-q", "-m", "dups");
    const plan = audit({ root, tracked: true });
    assert.equal(plan.tracked.duplicateGroups, 1);
    assert.ok(plan.tracked.generatedLike.some((f) => f.path === ".DS_Store"));
  });

  test("hand-written files, test media and database files inside generated folders force review", () => {
    const { root } = makeRepo();
    write(root, ".next-staff-diagnostics/BUILD_ID", "b");
    write(root, ".next-staff-diagnostics/run-acceptance.sh", "#!/bin/sh");
    write(root, ".next-notes/server/app/page.js", "p");
    write(root, ".next-notes/README.md", "kept by hand");
    write(root, ".next-pg/cache/PG_VERSION", "16");
    write(root, ".next-ok/server/app/evidence/page.js", "a route called evidence is fine");
    write(root, ".next-ok/static/chunks/a.js", "a");
    write(root, "test-results/run/screenshot.png", "png");
    write(root, ".next-route/types/app/api/vision/dataset/route.ts", "compiled route mirror");
    write(root, ".next-route/server/app/models/page.js", "compiled route");
    write(root, ".next-weights/cache/model.safetensors", "w");
    const by = Object.fromEntries(audit({ root, activity: CLEAN }).items.map((i) => [i.path, i]));
    assert.equal(by[".next-staff-diagnostics"].cls, "review");
    assert.match(by[".next-staff-diagnostics"].reasons.join(), /would not write.*run-acceptance\.sh/);
    assert.equal(by[".next-notes"].cls, "review");
    assert.equal(by[".next-pg"].cls, "review");
    assert.match(by[".next-pg"].reasons.join(), /protected files/);
    assert.equal(by["test-results"].cls, "review");
    assert.equal(by[".next-ok"].cls, "regenerable", JSON.stringify(by[".next-ok"].reasons));
    assert.equal(by[".next-route"].cls, "regenerable", "route names like dataset/models inside compiled output are not data");
    assert.equal(by[".next-weights"].cls, "review", "weights are caught anywhere");
  });

  test("evidence, research output and local databases are protected", () => {
    for (const p of ["evidence", "docs/acceptance", ".research-local", "research-output", "inference-results", "pgdata", "tmp/postgres-data", "screenshots"])
      assert.equal(classify(p, true).cls, "protected", p);
    assert.equal(classify(".next", true).cls, "regenerable");
  });

  test("open files, running processes and failed checks force review", () => {
    const { root } = makeRepo();
    write(root, ".next/cache/a", "a");
    write(root, ".next-busy/cache/a", "a");
    const realRoot = fs.realpathSync(root);
    const run = (activity) => Object.fromEntries(audit({ root, activity }).items.map((i) => [i.path, i]));
    let by = run(act({ files: [path.join(realRoot, ".next-busy/cache/a")] }));
    assert.equal(by[".next"].cls, "regenerable");
    assert.equal(by[".next-busy"].cls, "review");
    assert.match(by[".next-busy"].reasons.join(), /open file/);
    by = run(act({ cwds: [path.join(realRoot, "src")] }));
    assert.equal(by[".next"].cls, "review");
    assert.match(by[".next"].reasons.join(), /process is running/);
    by = run(null);
    assert.equal(by[".next"].cls, "review");
    assert.match(by[".next"].reasons.join(), /process inspection did not run/);
    by = run({ cwds: [], files: [] });
    assert.equal(by[".next"].cls, "review", "a snapshot not marked complete is not trusted");
  });

  test("dependencies another worktree links to are never eligible", () => {
    const { base, root } = makeRepo();
    write(root, "node_modules/react/index.js", "r");
    const wt = path.join(base, "wt-linked");
    sh(root, "worktree", "add", "-q", "-b", "linked", wt);
    fs.symlinkSync(path.join(root, "node_modules"), path.join(wt, "node_modules"));
    const plan = audit({ root, includeDeps: true, activity: CLEAN });
    const nm = plan.items.find((i) => i.worktree === fs.realpathSync(root) && i.path === "node_modules");
    assert.equal(nm.cls, "review");
    assert.match(nm.reasons.join(), /shared: 1 symlink/);
  });

  test("protected worktrees: by --protect and by .storage-protect", () => {
    const { base, root } = makeRepo();
    write(root, ".next/cache/a", "a");
    const wt = path.join(base, "wt-keep");
    sh(root, "worktree", "add", "-q", "-b", "keep", wt);
    write(wt, ".next/cache/a", "a");
    let plan = audit({ root, protect: ["keep"], activity: CLEAN });
    const keep = (p) => p.items.find((i) => i.worktree === fs.realpathSync(wt) && i.path === ".next");
    assert.equal(keep(plan).cls, "protected");
    assert.ok(plan.worktrees.find((w) => w.branch === "keep").protectedWorktree);
    assert.equal(plan.items.find((i) => i.worktree === fs.realpathSync(root) && i.path === ".next").cls, "regenerable");
    const release = path.join(base, ".research-local", "web", "abc123");
    sh(root, "worktree", "add", "-q", "-b", "release", release);
    write(release, ".next/cache/a", "a");
    plan = audit({ root, activity: CLEAN });
    assert.equal(plan.items.find((i) => i.worktree === fs.realpathSync(release) && i.path === ".next").cls, "protected", "worktrees under research folders");
    fs.writeFileSync(path.join(root, ".storage-protect"), "# keep this one\n" + wt + "\n");
    plan = audit({ root, activity: CLEAN });
    assert.equal(keep(plan).cls, "protected");
  });

  test("apply re-checks activity and protection at move time", () => {
    const { root } = makeRepo();
    write(root, ".next/cache/a", "a");
    write(root, ".next-two/cache/a", "a");
    const plan = audit({ root, activity: CLEAN });
    assert.equal(plan.items.filter((i) => i.cls === "regenerable").length, 2);
    const open = path.join(fs.realpathSync(root), ".next/cache/a");
    let res = applyPlan(plan, { yes: true, log: () => {}, activity: CLEAN, protect: ["main"] });
    assert.ok(res.every((r) => r.action === "skipped"), "protected after the plan was made");
    assert.ok(fs.existsSync(path.join(root, ".next-two/cache/a")));
    res = applyPlan(plan, { yes: true, log: () => {}, activity: act({ files: [open] }) });
    assert.equal(res.find((r) => r.path === ".next").action, "skipped", "opened after the plan was made");
    assert.ok(fs.existsSync(path.join(root, ".next/cache/a")));
    assert.equal(res.find((r) => r.path === ".next-two").action, "moved");
  });
  // ------------------------------------------------------------ fail-closed process inspection (V2)

  // A fake lsof on PATH, so the real spawn, exit code, timeout and buffering paths run.
  function fakeLsof(base, script) {
    const bin = path.join(base, "fakebin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "lsof"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return bin;
  }
  function withPath(bin, fn) {
    const prev = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${prev}`;
    try {
      return fn();
    } finally {
      process.env.PATH = prev;
    }
  }

  test("partial lsof output with an unsuccessful exit is never trusted", () => {
    const { base, root } = makeRepo();
    write(root, ".next/cache/a", "a");
    const bin = fakeLsof(base, `printf 'p123\\nfcwd\\nn/elsewhere\\n'; exit 1`);
    const snap = withPath(bin, () => activitySnapshot());
    assert.equal(snap.complete, false);
    assert.match(snap.problems.join(), /exited 1/);
    assert.deepEqual(snap.cwds, ["/elsewhere"], "partial data is kept for the report");
    const plan = withPath(bin, () => realAudit({ root }));
    const next = plan.items.find((i) => i.path === ".next");
    assert.equal(next.cls, "review");
    assert.match(next.reasons.join(), /process inspection incomplete \(lsof exited 1\)/);
    assert.match(plan.checks.processInspection, /incomplete/);
    // Even a plan made while lsof worked cannot move anything when lsof fails at apply time.
    const good = audit({ root });
    assert.equal(good.items.find((i) => i.path === ".next").cls, "regenerable");
    const res = withPath(bin, () => realApplyPlan(good, { yes: true, log: () => {} }));
    assert.equal(res[0].action, "skipped");
    assert.ok(fs.existsSync(path.join(root, ".next/cache/a")));
  });

  test("lsof timeout after partial output, truncation, missing lsof and empty output all fail closed", () => {
    const { base } = makeRepo();
    const bin = fakeLsof(base, `printf 'p1\\nfcwd\\nn/x\\n'; exec sleep 5`);
    const t0 = Date.now();
    const timed = withPath(bin, () => activitySnapshot({ timeoutMs: 300 }));
    assert.ok(Date.now() - t0 < 4000, "the timeout is enforced");
    assert.equal(timed.complete, false);
    assert.match(timed.problems.join(), /timed out|stopped by SIGKILL/);
    const cases = {
      "lsof output ended mid-record": { status: 0, stdout: "p1\nfcwd\nn/x" },
      "lsof output was truncated": { status: null, stdout: "p1\n", error: Object.assign(new Error("stdout maxBuffer length exceeded"), { code: "ENOBUFS" }) },
      "lsof is not installed": { status: null, stdout: null, error: Object.assign(new Error("spawn lsof ENOENT"), { code: "ENOENT" }) },
      "lsof listed no processes": { status: 0, stdout: "" },
      "lsof was stopped by SIGTERM": { status: null, signal: "SIGTERM", stdout: "p1\n" },
      "lsof failed (boom)": { throws: true },
    };
    for (const [expect, r] of Object.entries(cases)) {
      const snap = activitySnapshot({ run: () => { if (r.throws) throw new Error("boom"); return r; } });
      assert.equal(snap.complete, false, expect);
      assert.ok(snap.problems.some((p) => p.startsWith(expect.replace(/ \(.*/, ""))), `${expect}: ${snap.problems}`);
    }
    const ok = activitySnapshot({ run: () => ({ status: 0, stdout: "p1\nfcwd\nn/x\n" }) });
    assert.equal(ok.complete, true);
  });

  test("files opened after the audit block the move", () => {
    const { root } = makeRepo();
    write(root, ".next/cache/deep/chunk.pack", "c");
    const plan = audit({ root });
    assert.equal(plan.items[0].cls, "regenerable");
    const open = path.join(fs.realpathSync(root), ".next/cache/deep/chunk.pack");
    const res = applyPlan(plan, { yes: true, log: () => {}, activity: act({ files: [open] }) });
    assert.equal(res[0].action, "skipped");
    assert.match(res[0].problems.join(), /1 open file/);
    assert.ok(fs.existsSync(open));
  });

  test("a process that starts between the audit and the move blocks it", () => {
    const { root } = makeRepo();
    write(root, ".next/cache/a", "a");
    const plan = audit({ root });
    let calls = 0;
    const provider = () => (++calls === 1 ? CLEAN : act({ cwds: [path.join(fs.realpathSync(root), "src")] }));
    const res = realApplyPlan(plan, { yes: true, log: () => {}, activityProvider: provider });
    assert.equal(calls, 2, "activity is read again right before the move");
    assert.equal(res[0].action, "skipped");
    assert.match(res[0].problems.join(), /process is running/);
    assert.ok(fs.existsSync(path.join(root, ".next/cache/a")));
  });

  test("symlinks from outside the repository force review where they can be seen", () => {
    const { base, root } = makeRepo();
    write(root, ".next-shared/cache/a", "a");
    write(root, ".next-pointing-out/cache/a", "a");
    fs.mkdirSync(path.join(base, "other-tool"));
    fs.symlinkSync(path.join(root, ".next-shared"), path.join(base, "other-tool", "build"));
    fs.symlinkSync(path.join(base, "other-tool"), path.join(root, ".next-pointing-out", "link"));
    ageTree(root, ".next-pointing-out");
    const by = Object.fromEntries(audit({ root }).items.map((i) => [i.path, i]));
    assert.equal(by[".next-shared"].cls, "review");
    assert.match(by[".next-shared"].reasons.join(), /outside the repository/);
    assert.equal(by[".next-pointing-out"].cls, "review");
    assert.match(by[".next-pointing-out"].reasons.join(), /symlink/);
    // --link-scan reaches folders that are not next to the repository.
    const far = fs.mkdtempSync(path.join(os.tmpdir(), "tf-storage-audit-far-"));
    tmpRoots.push(far);
    fs.mkdirSync(path.join(far, "tool"));
    write(root, ".next-far/cache/a", "a");
    fs.symlinkSync(path.join(root, ".next-far"), path.join(far, "tool", "out"));
    const plain = audit({ root }).items.find((i) => i.path === ".next-far");
    assert.equal(plain.cls, "regenerable", "not visible without --link-scan");
    const scanned = audit({ root, linkScanExtra: [far] }).items.find((i) => i.path === ".next-far");
    assert.equal(scanned.cls, "review");
  });

  test("unregistered clones inside ignored folders are protected", () => {
    const { root } = makeRepo();
    write(root, "test-results/copy/README", "r");
    sh(path.join(root, "test-results/copy"), "init", "-q");
    write(root, ".next-clone/cache/a", "a");
    fs.mkdirSync(path.join(root, ".next-clone/cache/repo/.git"), { recursive: true });
    ageAll(path.join(root, ".next-clone"));
    ageAll(path.join(root, "test-results"));
    const by = Object.fromEntries(audit({ root }).items.map((i) => [i.path, i]));
    assert.equal(by["test-results"].cls, "protected");
    assert.match(by["test-results"].category, /unregistered clone at copy/);
    assert.equal(by[".next-clone"].cls, "protected");
  });

  test("hand-written scripts and notes hidden in generated folders force review", () => {
    const { root } = makeRepo();
    write(root, ".next-a/server/app/page.js", "p");
    write(root, ".next-a/server/fix-prod.sh", "#!/bin/sh");
    write(root, ".next-b/cache/notes.md", "notes");
    write(root, "test-results/run/verdict.md", "passed after manual check");
    write(root, "bridge-agent/src-tauri/target/release/sign-and-upload.sh", "#!/bin/sh");
    write(root, "bridge-agent/src-tauri/target/release/build/foo/out/x.toml", "generated by cargo");
    const by = Object.fromEntries(audit({ root }).items.map((i) => [i.path, i]));
    for (const p of [".next-a", ".next-b", "test-results"]) assert.equal(by[p].cls, "review", p);
    assert.match(by[".next-a"].reasons.join(), /fix-prod\.sh/);
    assert.equal(by["bridge-agent/src-tauri/target"].cls, "review");
    assert.match(by["bridge-agent/src-tauri/target"].reasons.join(), /sign-and-upload\.sh/);
  });

  test("deployment and release evidence is protected", () => {
    const { root } = makeRepo();
    write(root, "deployments/2026-12-12/vercel.json", "{}");
    write(root, ".next-staging/server/release-manifest.json", "{}");
    write(root, "test-results/run/deployment-record.json", "{}");
    write(root, ".next-signed/cache/bundle.sig", "sig");
    const by = Object.fromEntries(audit({ root }).items.map((i) => [i.path, i]));
    assert.equal(by["deployments"].cls, "protected");
    for (const p of [".next-staging", "test-results", ".next-signed"]) {
      assert.equal(by[p].cls, "review", p);
      assert.match(by[p].reasons.join(), /protected files/, p);
    }
    for (const p of ["releases", "release-2026-12", "provenance", "rollback-builds"]) assert.equal(classify(p, true).cls, "protected", p);
  });

  test("a worktree that changes after the audit is not touched", () => {
    const { root } = makeRepo();
    write(root, ".next/cache/a", "aaaa");
    write(root, ".next-two/cache/b", "b");
    let plan = audit({ root });
    // Change a file deep inside without touching the folder's own mtime.
    fs.writeFileSync(path.join(root, ".next/cache/a"), "aaaaaaaa-changed");
    ageTree(root, ".next/cache/a");
    let res = applyPlan(plan, { yes: true, log: () => {} });
    assert.equal(res.find((r) => r.path === ".next").action, "skipped");
    assert.match(res.find((r) => r.path === ".next").problems.join(), /contents changed/);
    assert.equal(res.find((r) => r.path === ".next-two").action, "moved");
    // New branch checked out after the audit: everything in that worktree is held.
    write(root, ".next-three/cache/c", "c");
    plan = audit({ root });
    sh(root, "checkout", "-q", "-b", "other");
    res = applyPlan(plan, { yes: true, log: () => {} });
    assert.ok(res.every((r) => r.action === "skipped"));
    assert.ok(res.every((r) => /worktree changed since the plan \(branch changed\)/.test(r.problems.join())), JSON.stringify(res.map((r) => r.problems)));
    // New uncommitted file after the audit: also held.
    plan = audit({ root });
    write(root, "notes/new.md", "n");
    res = applyPlan(plan, { yes: true, log: () => {} });
    assert.ok(res.every((r) => r.action === "skipped" && /working tree status changed/.test(r.problems.join())));
    assert.ok(fs.existsSync(path.join(root, ".next-three/cache/c")));
  });

  test("health report is read only and projects free space", () => {
    const { base, root } = makeRepo();
    write(root, ".next/cache/old", "o".repeat(20_000));
    write(root, "test-results/r/log.txt", "l", { old: false });
    const before = snapshot(root);
    const GiB = 1024 ** 3;
    const history = path.join(base, "health.jsonl");
    const h1 = storageHealth({ root, activity: CLEAN, disk: { freeBytes: 60 * GiB, totalBytes: 500 * GiB }, tmpArtifacts: [], nowMs: Date.now() - 2 * 86_400_000, record: history, home: base });
    assert.equal(snapshot(root), before, "health must not change the tree");
    assert.equal(h1.state, "healthy");
    assert.ok(h1.byCategory["build output"].bytes >= 20_000);
    assert.equal(h1.worktrees.length, 1);
    const h2 = storageHealth({ root, activity: CLEAN, disk: { freeBytes: 48 * GiB, totalBytes: 500 * GiB }, tmpArtifacts: [{ path: "/tmp/threadflo-x", bytes: 5, ageDays: 9 }], record: history, home: base });
    assert.equal(Math.round(h2.growth.measuredDailyBytes / GiB), 6, "12 GiB used over 2 days");
    assert.equal(h2.projection.daysUntilWarn, 1);
    assert.equal(h2.projection.daysUntilCritical, 5);
    assert.equal(h2.state, "watch");
    assert.ok(h2.warnings.some((w) => /temp folder/.test(w)));
    assert.equal(fs.readFileSync(history, "utf8").trim().split("\n").length, 2, "only --record writes, and only its own file");
    const h3 = storageHealth({ root, activity: null, disk: null, tmpArtifacts: [], home: base });
    assert.ok(h3.warnings.some((w) => /Process inspection/.test(w)));
  });
} finally {
  for (const r of tmpRoots) fs.rmSync(r, { recursive: true, force: true });
  const left = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("tf-storage-audit-"));
  if (left.length) console.error(`warning: temp folders left behind: ${left.join(", ")}`);
}

console.log(`\n${passed} storage audit tests passed`);
