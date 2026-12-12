#!/usr/bin/env node
// Threadflo local storage audit.
//
// Dry run by default. It reads the repository and its git worktrees, measures
// ignored and untracked files, and classifies each entry:
//
//   protected    never moved: models, datasets, virtualenvs, local databases,
//                backups, env files, evidence and research output, everything in
//                a protected worktree, and any untracked (uncommitted) work
//   regenerable  build output, test output, esbuild bundles, caches that the
//                repository's own scripts recreate (eligible for quarantine)
//   dependencies node_modules (eligible only with --include-deps)
//   review       everything else: reported, never moved. A regenerable entry is
//                also downgraded to review when anything about it is uncertain:
//                hand-written files inside it, test media, open files, a running
//                process in its worktree, another checkout linking into it, or a
//                check that could not run.
//
// Nothing is deleted. `--apply <plan.json> --yes` *moves* eligible entries into
// <worktree>/.storage-quarantine/<timestamp>/ on the same disk, re-checking every
// entry first, and writes a manifest so `--restore <dir>` can put them back.
// Deleting a quarantine folder is left to the person, by hand, once satisfied.
//
//   node scripts/storage-audit.mjs                     # report, all worktrees
//   node scripts/storage-audit.mjs --json plan.json    # also write a plan
//   node scripts/storage-audit.mjs --tracked           # add tracked-file and history report
//   node scripts/storage-audit.mjs --home-caches       # add report-only tool caches in $HOME
//   node scripts/storage-audit.mjs --apply plan.json   # show what would move (still a dry run)
//   node scripts/storage-audit.mjs --apply plan.json --yes
//   node scripts/storage-audit.mjs --restore <worktree>/.storage-quarantine/<timestamp>
//   node scripts/storage-audit.mjs --protect <path|branch>   # repeatable; also read from .storage-protect
//   node scripts/storage-audit.mjs --health [--record ~/.threadflo-storage.jsonl]   # read-only health report
//   node scripts/storage-audit.mjs --link-scan <dir>   # also look for symlinks into the repo from <dir>

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PLAN_VERSION = 1;
const QUARANTINE_DIR = ".storage-quarantine";
const PROTECT_FILE = ".storage-protect";

// ---------------------------------------------------------------- rules

// Any path segment matching one of these makes the entry protected, wherever it is.
const PROTECTED_SEGMENTS = [
  /^models?$/i,
  /^datasets?$/i,
  /^external$/,
  /^\.venv/,
  /^venv$/,
  /^\.data$/,
  /^\.threadflo-local$/,
  /^benchmarks$/,
  /^backups?$/i,
  /^\.git$/,
  /^\.ssh$/,
  /^weights$/i,
  /^checkpoints?$/i,
  /^\.?supabase-backups?$/i,
  /^\.research-local$/,
  /^\.?(pg|postgres|postgresql)[-_]?data$/i,
];

// Evidence and research output, matched on the audited entry's own path only (a
// build folder may legitimately contain a route called "evidence").
const EVIDENCE_SEGMENTS = [
  /^(evidence|proofs?|acceptance|receipts?|screenshots?|recordings?|artifacts?)$/i,
  /^research([-_.].*)?$/i,
  /^(inference|predictions?|results?)([-_.].*)?$/i,
  /^(deploy(ment)?s?|releases?|provenance|rollback)([-_.].*)?$/i,
  /^\.test-diagnostics$/, // kept by scripts/lib/temp-workspace.mjs after a failed run
];

// Files with these names or extensions are protected wherever they appear,
// including inside an otherwise regenerable folder.
const PROTECTED_FILE = [
  /^\.env(\..*)?$/,
  /^env\.local\./,
  /\.(db|sqlite|sqlite3|db-wal|db-shm|duckdb)$/i,
  /\.(dump|backup|bak|pgdump)$/i,
  /\.sql\.gz$/i,
  /\.(pt|pth|onnx|safetensors|ckpt|gguf|h5|tflite|mlmodel|pkl|joblib|npz|npy)$/i,
  /\.(parquet|feather|arrow|csv|tsv|jsonl)$/i,
  /\.(key|pem|p12|pfx)$/i,
  /^(PG_VERSION|postmaster\.pid|postgresql\.conf)$/, // a Postgres data folder
  // Deployment and release evidence: provenance, published hashes, release manifests.
  /(provenance|published-file-hashes|release-manifest|deployment-(record|manifest|evidence))[^/]*\.json$/i,
  /\.(sig|asc|sbom|intoto\.jsonl)$/i,
];

// Files a build never writes: their presence inside generated output means a person
// or agent put them there (e.g. acceptance scripts kept in a .next-* folder).
const HANDWRITTEN_FILE = /\.(sh|bash|zsh|md|mdx|py|ipynb|sql|ya?ml|toml|txt|cjs|mjs|ts|tsx)$/i;
// Folders inside a Next.js dist dir where generated code legitimately lives.
const NEXT_GENERATED_SUBTREES = /^(cache|server|static|types|dev|build|standalone|turbopack|diagnostics)(\/|$)/;
// Top-level names a Next.js dist dir is known to contain.
const NEXT_TOP_LEVEL = new Set([
  "app-build-manifest.json", "app-path-routes-manifest.json", "build-manifest.json", "BUILD_ID", "cache", "server",
  "static", "types", "trace", "trace-build", "package.json", "prerender-manifest.json", "routes-manifest.json",
  "react-loadable-manifest.json", "export-marker.json", "images-manifest.json", "next-server.js.nft.json",
  "next-minimal-server.js.nft.json", "diagnostics", "required-server-files.json", "required-server-files.js",
  "fallback-build-manifest.json", "build", "dev", "turbopack", "middleware-manifest.json", "middleware-build-manifest.js",
  "middleware-react-loadable-manifest.js", "next-font-manifest.json", "next-font-manifest.js",
  "interception-route-rewrite-manifest.js", "prefetch-hints.json", "server-reference-manifest.json", "standalone", "lock",
]);
// Test media and traces: often the only copy of a run's evidence.
const TEST_EVIDENCE_FILE = /\.(png|jpe?g|webp|gif|webm|mp4|mov|zip|har|trace)$/i;
// Scripts and notes: never written by Next.js anywhere in a dist dir, nor by test runners.
const SCRIPT_OR_NOTE_FILE = /\.(sh|bash|zsh|md|mdx|py|ipynb|sql|ya?ml|toml)$/i;

// Regenerable entries: [category, test(relativePosixPath, isDir)].
const REGENERABLE = [
  ["build output", (p, d) => d && /^(.*\/)?\.next(-[^/]+)?$/.test(p)],
  ["build output", (p, d) => d && /^bridge-agent\/src-tauri\/(target|gen)$/.test(p)],
  ["build output", (p, d) => d && /^scripts\/\.bridge-test-build$/.test(p)],
  ["test output", (p, d) => d && /^(.*\/)?(test-results(-[^/]+)?|playwright-report|blob-report)$/.test(p)],
  ["test bundle", (p, d) => !d && /^scripts\/\.[^/]+\.bundle\.(c|m)?js$/.test(p)],
  ["test bundle", (p, d) => !d && /\.accounting-test\.bundle\.cjs$/.test(p)],
  ["cache", (p, d) => d && /(^|\/)(__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.turbo|\.eslintcache)$/.test(p)],
  ["cache", (p, d) => !d && /(\.tsbuildinfo|\.eslintcache|\.pyc)$/.test(p)],
  ["log", (p, d) => !d && /^(npm-debug\.log.*|\.satvaseekr-dev\.log)$/.test(p)],
];

const DEPENDENCIES = (p, d) => d && /(^|\/)node_modules$/.test(p);

// Download caches and local tool state: large but not recreated by repo scripts alone.
const REVIEW_HINTS = [
  [/^\.playwright-browsers$/, "browser download cache; `npx playwright install` recreates it"],
  [/^\.playwright-mcp$/, "browser automation scratch; check for evidence first"],
  [/^\.vision-tests-/, "vision test worktree data; may hold unique evidence"],
  [/^\.satvaseekr/, "local demo state"],
  [/^\.vercel$/, "Vercel project link"],
  [new RegExp(`^${QUARANTINE_DIR.replace(".", "\\.")}$`), "earlier quarantine; delete by hand once nothing is missed"],
];

export function segmentsOf(rel) {
  return rel.split("/").filter(Boolean);
}

export function isProtectedFile(rel) {
  return PROTECTED_FILE.some((r) => r.test(path.basename(rel)));
}

export function isProtectedPath(rel) {
  if (segmentsOf(rel).some((s) => PROTECTED_SEGMENTS.some((r) => r.test(s)))) return true;
  return isProtectedFile(rel);
}

export function classify(rel, isDir, { includeDeps = false } = {}) {
  const clean = rel.replace(/\/+$/, "");
  if (isProtectedPath(clean)) return { cls: "protected", category: "model, data, database, backup or secret" };
  if (segmentsOf(clean).some((s) => EVIDENCE_SEGMENTS.some((r) => r.test(s)))) return { cls: "protected", category: "evidence or research output" };
  for (const [category, test] of REGENERABLE) if (test(clean, isDir)) return { cls: "regenerable", category };
  if (DEPENDENCIES(clean, isDir)) return { cls: includeDeps ? "regenerable" : "dependencies", category: "dependencies" };
  for (const [r, note] of REVIEW_HINTS) if (r.test(clean)) return { cls: "review", category: note };
  return { cls: "review", category: "unclassified ignored file" };
}

// ---------------------------------------------------------------- git helpers

function git(cwd, args, opts = {}) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], ...opts });
}

// Exit code of a git command, or null when git could not run at all.
function gitCode(cwd, args) {
  const r = spawnSync("git", args, { cwd, stdio: "ignore" });
  return r.error || r.signal ? null : r.status;
}

function gitOk(cwd, args) {
  try {
    git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

export function repoRoot(start) {
  return git(start, ["rev-parse", "--show-toplevel"]).trim();
}

export function listWorktrees(root) {
  const out = git(root, ["worktree", "list", "--porcelain"]);
  const trees = [];
  let cur = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) {
      cur = { path: line.slice(9), branch: null, head: null, locked: false, prunable: false, bare: false };
      trees.push(cur);
    } else if (!cur) continue;
    else if (line.startsWith("HEAD ")) cur.head = line.slice(5);
    else if (line.startsWith("branch ")) cur.branch = line.slice(7).replace("refs/heads/", "");
    else if (line === "detached") cur.branch = "(detached)";
    else if (line.startsWith("locked")) cur.locked = true;
    else if (line.startsWith("prunable")) cur.prunable = true;
    else if (line === "bare") cur.bare = true;
  }
  return trees;
}

function nulList(s) {
  return s.split("\0").filter(Boolean);
}

export function worktreeState(wt) {
  const state = { exists: fs.existsSync(wt.path), dirtyTracked: 0, untracked: 0, unpushed: null, upstream: null };
  if (!state.exists || wt.bare) return state;
  const porcelain = nulList(git(wt.path, ["status", "--porcelain=v1", "-z", "--untracked-files=normal"]));
  for (const e of porcelain) {
    if (e.startsWith("?? ")) state.untracked++;
    else if (/^[ MADRCU?!]{2} /.test(e)) state.dirtyTracked++;
  }
  try {
    state.upstream = git(wt.path, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).trim();
    state.unpushed = Number(git(wt.path, ["rev-list", "--count", "@{u}..HEAD"]).trim());
  } catch {
    // No upstream: count commits that are on no remote-tracking branch.
    try {
      state.unpushed = Number(git(wt.path, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).trim());
    } catch {
      state.unpushed = null;
    }
  }
  return state;
}

// ---------------------------------------------------------------- activity, sharing, protection

// One lsof call for the whole user: process working directories and open files.
// Fails closed: the snapshot is complete only when lsof ran, exited 0, was not
// stopped or timed out, was not cut off by the buffer, ended on a whole record and
// listed at least one process (it always lists itself). Anything else returns
// { complete: false } and every regenerable entry goes to review. This matters on
// macOS, where lsof exits 1 with partial output when it cannot read some processes.
export const LSOF_ARGS = ["-nP", "-w", "-Fpftn", "-u", String(os.userInfo().uid)];

export function runLsof({ timeoutMs = 120_000 } = {}) {
  return spawnSync("lsof", LSOF_ARGS, {
    encoding: "utf8", maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs, killSignal: "SIGKILL",
  });
}

export function activitySnapshot({ run = runLsof, timeoutMs } = {}) {
  let r;
  try {
    r = run({ timeoutMs });
  } catch (e) {
    r = { error: e, status: null, signal: null, stdout: "" };
  }
  const out = r.stdout == null ? "" : String(r.stdout);
  const problems = [];
  const code = r.error?.code;
  if (r.error) {
    problems.push(
      code === "ETIMEDOUT" ? "lsof timed out" :
      code === "ENOENT" ? "lsof is not installed" :
      code === "ENOBUFS" || /maxBuffer/i.test(r.error.message || "") ? "lsof output was truncated" :
      `lsof failed (${code || r.error.message})`,
    );
  }
  if (r.signal) problems.push(`lsof was stopped by ${r.signal}`);
  if (typeof r.status === "number" && r.status !== 0) problems.push(`lsof exited ${r.status}`);
  if (r.status == null && !r.signal && !r.error) problems.push("lsof exit status unknown");
  if (out && !out.endsWith("\n")) problems.push("lsof output ended mid-record");
  const parsed = activityFrom(out);
  if (!problems.length && parsed.processes === 0) problems.push("lsof listed no processes");
  return { complete: problems.length === 0, problems, ...parsed };
}

function activityFrom(out) {
  const cwds = [];
  const files = [];
  let fd = "";
  let processes = 0;
  for (const line of String(out).split("\n")) {
    if (line[0] === "p") processes++;
    else if (line[0] === "f") fd = line.slice(1);
    else if (line[0] === "n" && line[1] === "/") (fd === "cwd" ? cwds : files).push(line.slice(1));
  }
  return { cwds, files, processes };
}

// Activity is trusted only when it says so. A bare { cwds, files } (older callers,
// tests) is not enough: complete must be true.
export function activityIncomplete(activity) {
  if (!activity) return "process inspection did not run";
  if (activity.complete !== true) return `process inspection incomplete (${(activity.problems || []).join(", ") || "not marked complete"})`;
  return null;
}

const within = (p, dir) => p === dir || p.startsWith(dir + path.sep);

function real(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

// Symlinks among every worktree's untracked and ignored entries (e.g. node_modules -> ../../node_modules),
// resolved, so an entry another checkout depends on is never treated as disposable.
// Also scans, two levels deep, the folders next to the repository and any --link-scan
// folder, which catches unregistered clones and other tools' checkouts that link in.
// Returns { links, complete, problems }; an incomplete scan forces review.
export function collectLinks(worktrees, { scanRoots = [], maxScan = 50_000 } = {}) {
  const links = [];
  const problems = [];
  const wtPaths = worktrees.map((w) => real(w.path));
  for (const wt of worktrees) {
    if (!fs.existsSync(wt.path) || wt.bare) continue;
    let names = [];
    try {
      // Ignored and untracked alike: a "node_modules/" ignore rule does not match a symlink.
      names = nulList(git(wt.path, ["ls-files", "-z", "--others", "--directory"]));
    } catch (e) {
      problems.push(`could not list files in ${wt.path}`);
      continue;
    }
    for (const raw of names) {
      const abs = path.join(wt.path, raw.replace(/\/$/, ""));
      try {
        if (fs.lstatSync(abs).isSymbolicLink()) links.push({ from: abs, to: real(abs) });
      } catch {
        problems.push(`could not read ${abs}`);
      }
    }
  }
  let scanned = 0;
  const skip = new Set(["Library", ".Trash", "Applications", ".git"]);
  for (const rootDir of scanRoots) {
    const stack = [[rootDir, 0]];
    while (stack.length) {
      const [dir, depth] = stack.pop();
      let names;
      try {
        names = fs.readdirSync(dir);
      } catch {
        if (depth === 0) problems.push(`could not read ${dir}`);
        continue;
      }
      for (const n of names) {
        if (skip.has(n)) continue;
        const abs = path.join(dir, n);
        if (++scanned > maxScan) {
          problems.push(`external symlink scan stopped after ${maxScan} entries`);
          stack.length = 0;
          break;
        }
        const r = real(abs);
        if (wtPaths.some((w) => within(r, w) && !within(abs, w))) {
          // abs is (or resolves to) something inside a worktree while living outside it.
          let st;
          try {
            st = fs.lstatSync(abs);
          } catch {
            continue;
          }
          if (st.isSymbolicLink()) links.push({ from: abs, to: r, external: true });
          continue;
        }
        if (depth < 1 && !wtPaths.some((w) => within(r, w))) {
          try {
            if (fs.lstatSync(abs).isDirectory()) stack.push([abs, depth + 1]);
          } catch {}
        }
      }
    }
  }
  return { links, complete: problems.length === 0, problems };
}

export function readProtectList(root, extra = []) {
  const list = [...extra];
  try {
    for (const l of fs.readFileSync(path.join(root, PROTECT_FILE), "utf8").split("\n")) {
      const t = l.replace(/#.*/, "").trim();
      if (t) list.push(t);
    }
  } catch {}
  return list;
}

export function isProtectedWorktree(wt, protectList) {
  // A worktree that lives inside research, evidence or data folders (e.g. release
  // builds under .research-local/web/<commit>) belongs to that folder.
  const segs = segmentsOf(real(wt.path));
  if (segs.some((x) => PROTECTED_SEGMENTS.some((r) => r.test(x)) || EVIDENCE_SEGMENTS.some((r) => r.test(x)))) return true;
  return protectList.some((x) => (x.startsWith("/") ? within(real(wt.path), real(x)) : wt.branch === x || path.basename(wt.path) === x));
}

// Reasons an entry that looks regenerable must still be reviewed by a person.
export function activityReasons(abs, wtPath, { activity, links = [], linksComplete = true, linkProblems = [] } = {}) {
  const reasons = [];
  const r = real(abs);
  const incomplete = activityIncomplete(activity);
  if (incomplete) reasons.push(incomplete);
  if (activity) {
    if ((activity.cwds || []).some((c) => within(c, real(wtPath)))) reasons.push("a process is running in this worktree");
    const open = (activity.files || []).filter((f) => within(f, r)).length;
    if (open) reasons.push(`${open} open file(s) inside`);
  }
  if (!linksComplete) reasons.push(`symlink scan incomplete (${linkProblems[0] || "unknown"})`);
  const users = links.filter((l) => within(l.to, r) && !within(l.from, r));
  if (users.length) reasons.push(`shared: ${users.length} symlink(s) point into it, e.g. ${users[0].from}${users[0].external ? " (outside the repository)" : ""}`);
  return reasons;
}

// ---------------------------------------------------------------- size walk

// Walks without following symlinks. Records protected files found inside, symlinks,
// and the newest mtime, so a regenerable folder that holds anything unexpected is
// downgraded to review.
export function measure(abs, { maxEntries = 2_000_000, category = null } = {}) {
  const r = { bytes: 0, entries: 0, newestMtimeMs: 0, symlinks: 0, protectedInside: [], unexpectedInside: [], nestedRepos: [], unreadable: 0, recentBytes7d: 0, recentBytes30d: 0, logicalBytes: 0, newestCtimeMs: 0, truncated: false };
  const nowMs = Date.now();
  const note = (rel) => r.unexpectedInside.length < 5 && r.unexpectedInside.push(rel);
  const isNext = category === "build output" && /(^|\/)\.next(-[^/]+)?$/.test(abs);
  if (isNext) {
    try {
      for (const n of fs.readdirSync(abs)) if (!NEXT_TOP_LEVEL.has(n)) note(n);
    } catch {}
  }
  const stack = [abs];
  while (stack.length) {
    const p = stack.pop();
    let st;
    try {
      st = fs.lstatSync(p);
    } catch (e) {
      if (e.code !== "ENOENT") r.unreadable++;
      continue;
    }
    r.entries++;
    if (r.entries > maxEntries) {
      r.truncated = true;
      break;
    }
    if (st.mtimeMs > r.newestMtimeMs) r.newestMtimeMs = st.mtimeMs;
    if (st.ctimeMs > r.newestCtimeMs) r.newestCtimeMs = st.ctimeMs; // ctime cannot be set back by touch/utimes
    if (st.isSymbolicLink()) {
      r.symlinks++;
      continue;
    }
    if (p !== abs && path.basename(p) === ".git") {
      // A repository inside the entry (a clone nobody registered as a worktree).
      if (r.nestedRepos.length < 5) r.nestedRepos.push(path.relative(abs, path.dirname(p)) || ".");
      continue;
    }
    if (st.isDirectory()) {
      let names = [];
      try {
        names = fs.readdirSync(p);
      } catch (e) {
        if (e.code !== "ENOENT") r.unreadable++;
        continue;
      }
      for (const n of names) stack.push(path.join(p, n));
    } else {
      // Allocated blocks when available (sparse files, APFS clones still count once per file).
      const b = typeof st.blocks === "number" && st.blocks > 0 ? st.blocks * 512 : st.size;
      r.bytes += b;
      r.logicalBytes += st.size;
      if (nowMs - st.mtimeMs < 7 * 86_400_000) r.recentBytes7d += b;
      if (nowMs - st.mtimeMs < 30 * 86_400_000) r.recentBytes30d += b;
      const rel = path.relative(abs, p);
      const relPosix = rel.split(path.sep).join("/");
      // Compiled route mirrors (.next/types/app/api/dataset/...) and package folders
      // (node_modules/x/benchmarks/...) reuse protected folder names; there only the
      // file itself (weights, databases, secrets) decides.
      const generatedTree = (isNext && NEXT_GENERATED_SUBTREES.test(relPosix)) || category === "dependencies";
      if (rel && r.protectedInside.length < 5 && (generatedTree ? isProtectedFile(rel) : isProtectedPath(rel))) r.protectedInside.push(rel);
      if (rel && isNext && HANDWRITTEN_FILE.test(rel) && !NEXT_GENERATED_SUBTREES.test(relPosix)) note(rel);
      if (rel && isNext && SCRIPT_OR_NOTE_FILE.test(rel) && NEXT_GENERATED_SUBTREES.test(relPosix)) note(rel);
      if (rel && category === "test output" && (TEST_EVIDENCE_FILE.test(rel) || SCRIPT_OR_NOTE_FILE.test(rel))) note(rel);
      if (rel && category === "build output" && !isNext && SCRIPT_OR_NOTE_FILE.test(rel) && !/(^|\/)(build|deps|\.fingerprint|incremental)\//.test(relPosix)) note(rel);
    }
  }
  return r;
}

// ---------------------------------------------------------------- audit

export function auditWorktree(wt, opts) {
  const items = [];
  const nowMs = opts.nowMs ?? Date.now();
  const minAgeMs = (opts.minAgeHours ?? 24) * 3600_000;
  const ignored = nulList(git(wt.path, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"]));
  const untracked = nulList(git(wt.path, ["ls-files", "-z", "--others", "--exclude-standard", "--directory"]));

  // Nested git worktrees inside this one are audited on their own; skip them here.
  const nested = new Set(
    (opts.allWorktrees || [])
      .map((w) => path.relative(wt.path, w.path))
      .filter((r) => r && !r.startsWith("..") && !path.isAbsolute(r))
      .map((r) => r.split(path.sep).join("/")),
  );

  for (const [list, kind] of [[ignored, "ignored"], [untracked, "untracked"]]) {
    for (const raw of list) {
      const rel = raw.replace(/\/$/, "");
      if (nested.has(rel)) continue;
      const abs = path.join(wt.path, rel);
      let st;
      try {
        st = fs.lstatSync(abs);
      } catch {
        continue;
      }
      const isDir = st.isDirectory();
      let { cls, category } = kind === "untracked"
        ? { cls: "protected", category: "uncommitted work (untracked, not ignored)" }
        : opts.protectedWorktree
          ? { cls: "protected", category: "in a protected worktree" }
          : classify(rel, isDir, opts);
      const m = measure(abs, { category });
      const reasons = [];
      if (m.nestedRepos.length && cls !== "protected") {
        cls = "protected";
        category = `contains a git repository (unregistered clone at ${m.nestedRepos[0]})`;
      }
      if (cls === "regenerable") {
        if (m.unreadable) reasons.push(`could not read ${m.unreadable} entr${m.unreadable === 1 ? "y" : "ies"} inside`);
        if (st.isSymbolicLink()) reasons.push("is a symlink");
        if (m.symlinks) reasons.push(`contains ${m.symlinks} symlink(s)`);
        if (m.protectedInside.length) reasons.push(`contains protected files, e.g. ${m.protectedInside[0]}`);
        if (m.unexpectedInside.length) reasons.push(`contains files a build would not write, e.g. ${m.unexpectedInside[0]}`);
        reasons.push(...activityReasons(abs, wt.path, opts));
        if (nowMs - m.newestMtimeMs < minAgeMs) reasons.push(`changed within ${opts.minAgeHours ?? 24}h (may be in use)`);
        if (m.truncated) reasons.push("too many entries to verify");
        if (wt.locked) reasons.push("worktree is locked");
        if (reasons.length) cls = "review";
      }
      if (m.bytes < (opts.minBytes ?? 0) && cls !== "protected") continue;
      items.push({
        worktree: wt.path,
        branch: wt.branch,
        path: rel,
        isDir,
        kind,
        cls,
        category,
        reasons,
        bytes: m.bytes,
        entries: m.entries,
        newestMtimeMs: m.newestMtimeMs,
        topMtimeMs: st.mtimeMs,
        logicalBytes: m.logicalBytes,
        newestCtimeMs: m.newestCtimeMs,
        recentBytes7d: m.recentBytes7d,
        recentBytes30d: m.recentBytes30d,
      });
    }
  }
  return items;
}

// Folders next to the repository (other clones, tools' checkouts) plus --link-scan folders.
export function linkScanRoots(root, opts = {}) {
  if (opts.linkScan === false) return [];
  return [...(opts.linkScanRoots || [path.dirname(root)]), ...(opts.linkScanExtra || [])];
}

export function audit(opts = {}) {
  const root = repoRoot(opts.root || process.cwd());
  const allWorktrees = listWorktrees(root);
  const protectList = readProtectList(root, opts.protect);
  const activity = "activity" in opts ? opts.activity : activitySnapshot(opts);
  const linkScan = collectLinks(allWorktrees, { scanRoots: linkScanRoots(root, opts) });
  const links = linkScan.links;
  const linksComplete = linkScan.complete;
  const linkProblems = linkScan.problems;
  const worktrees = [];
  const items = [];
  for (const wt of allWorktrees) {
    const state = worktreeState(wt);
    const protectedWorktree = isProtectedWorktree(wt, protectList);
    worktrees.push({ ...wt, ...state, protectedWorktree });
    if (!state.exists || wt.bare) continue;
    items.push(...auditWorktree(wt, { ...opts, allWorktrees, protectedWorktree, activity, links, linksComplete, linkProblems }));
  }
  const checks = {
    processInspection: activity && activity.complete === true ? "complete" : activityIncomplete(activity),
    symlinkScan: linksComplete ? "complete" : `incomplete: ${linkProblems.join("; ")}`,
  };
  const plan = { version: PLAN_VERSION, generatedAt: new Date(opts.nowMs ?? Date.now()).toISOString(), root, checks, worktrees, items };
  if (opts.tracked) plan.tracked = trackedReport(root, opts);
  if (opts.homeCaches) plan.homeCaches = homeCacheReport(opts.home || os.homedir());
  return plan;
}

// ---------------------------------------------------------------- tracked report (read only)

export function trackedReport(root, { top = 25 } = {}) {
  const lines = git(root, ["ls-tree", "-r", "-l", "-z", "HEAD"]).split("\0").filter(Boolean);
  const files = lines.map((l) => {
    const [meta, p] = l.split("\t");
    const [, , hash, size] = meta.split(/\s+/);
    return { path: p, hash, bytes: Number(size) || 0 };
  });
  const byHash = new Map();
  for (const f of files) (byHash.get(f.hash) || byHash.set(f.hash, []).get(f.hash)).push(f);
  const duplicates = [...byHash.values()]
    .filter((g) => g.length > 1)
    .map((g) => ({ bytes: g[0].bytes, copies: g.length, extraBytes: (g.length - 1) * g[0].bytes, paths: g.map((f) => f.path) }))
    .sort((a, b) => b.extraBytes - a.extraBytes);
  const generatedLike = files.filter((f) =>
    /(^|\/)\.DS_Store$|^scripts\/\.[^/]+\.bundle\.(c|m)?js$|\.tsbuildinfo$|(^|\/)(node_modules|\.next)\//.test(f.path),
  );
  let pack = null;
  try {
    pack = Object.fromEntries(
      git(root, ["count-objects", "-v"]).trim().split("\n").map((l) => l.split(": ")).map(([k, v]) => [k, Number(v)]),
    );
  } catch {}
  return {
    files: files.length,
    bytes: files.reduce((s, f) => s + f.bytes, 0),
    largest: [...files].sort((a, b) => b.bytes - a.bytes).slice(0, top),
    duplicateGroups: duplicates.length,
    duplicateExtraBytes: duplicates.reduce((s, d) => s + d.extraBytes, 0),
    duplicates: duplicates.slice(0, top),
    generatedLike,
    packKiB: pack ? (pack["size-pack"] || 0) + (pack.size || 0) : null,
  };
}

// ---------------------------------------------------------------- home caches (read only, never moved)

export function homeCacheReport(home) {
  const candidates = [
    ["npm cache", ".npm/_cacache"],
    ["Playwright browsers (macOS)", "Library/Caches/ms-playwright"],
    ["Playwright browsers (Linux)", ".cache/ms-playwright"],
    ["pip cache (macOS)", "Library/Caches/pip"],
    ["pip cache (Linux)", ".cache/pip"],
    ["Hugging Face (models: protected)", ".cache/huggingface"],
    ["Torch hub (models: protected)", ".cache/torch"],
    ["Cargo registry", ".cargo/registry"],
    ["Xcode DerivedData", "Library/Developer/Xcode/DerivedData"],
    ["Electron cache (macOS)", "Library/Caches/electron"],
    ["Next.js SWC cache", ".cache/next-swc"],
  ];
  const out = [];
  for (const [label, rel] of candidates) {
    const abs = path.join(home, rel);
    if (!fs.existsSync(abs)) continue;
    const m = measure(abs, { maxEntries: 500_000 });
    out.push({ label, path: abs, bytes: m.bytes, truncated: m.truncated, note: /protected/.test(label) ? "protected: do not remove" : "report only; use the tool's own clean command" });
  }
  return out;
}

// ---------------------------------------------------------------- apply (quarantine) and restore

function stamp(nowMs) {
  return new Date(nowMs).toISOString().replace(/[:.]/g, "-");
}

// Every check runs again at apply time: the plan is only a proposal.
export function verifyForMove(item, opts = {}) {
  const problems = [];
  const wtAbs = path.resolve(item.worktree);
  const abs = path.resolve(wtAbs, item.path);
  if (!abs.startsWith(wtAbs + path.sep)) problems.push("outside its worktree");
  if (item.path.split("/").includes(QUARANTINE_DIR)) problems.push("is a quarantine folder");
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return ["no longer exists"];
  }
  if (st.isSymbolicLink()) problems.push("is a symlink");
  if (Math.abs(st.mtimeMs - item.topMtimeMs) > 1) problems.push("changed since the plan was made");
  const tracked = gitCode(wtAbs, ["ls-files", "--error-unmatch", "--", item.path]);
  if (tracked === 0) problems.push("is tracked by git");
  else if (tracked !== 1) problems.push("could not check whether git tracks it");
  const ignored = gitCode(wtAbs, ["check-ignore", "-q", "--", item.path]);
  if (ignored === 1) problems.push("is no longer ignored by git");
  else if (ignored !== 0) problems.push("could not check git ignore rules");
  const again = classify(item.path, st.isDirectory(), opts);
  if (again.cls !== "regenerable") problems.push(`now classifies as ${again.cls}`);
  const m = measure(abs, { category: again.category });
  if (m.truncated) problems.push("too many entries to verify");
  if (m.unreadable) problems.push(`could not read ${m.unreadable} entries inside`);
  if (m.nestedRepos.length) problems.push(`contains a git repository (${m.nestedRepos[0]})`);
  if (typeof item.entries === "number" && (m.entries !== item.entries || m.bytes !== item.bytes || m.logicalBytes !== item.logicalBytes || m.newestMtimeMs !== item.newestMtimeMs || m.newestCtimeMs !== item.newestCtimeMs)) {
    problems.push("contents changed since the plan was made");
  }
  if (m.symlinks) problems.push("contains symlinks");
  if (m.protectedInside.length) problems.push(`contains protected files (${m.protectedInside[0]})`);
  if (m.unexpectedInside.length) problems.push(`contains files a build would not write (${m.unexpectedInside[0]})`);
  const wt = { path: wtAbs, branch: item.branch };
  if (isProtectedWorktree(wt, opts.protectList || [])) problems.push("worktree is protected");
  problems.push(...activityReasons(abs, wtAbs, opts));
  const minAgeMs = (opts.minAgeHours ?? 24) * 3600_000;
  if ((opts.nowMs ?? Date.now()) - m.newestMtimeMs < minAgeMs) problems.push("changed recently (may be in use)");
  return problems;
}

// Worktrees whose branch, HEAD or status differ from the plan. Every entry in them is skipped.
export function changedWorktrees(plan) {
  const out = new Map();
  for (const w of plan.worktrees || []) {
    if (!w.exists || w.bare) continue;
    let now;
    try {
      now = { ...listWorktrees(plan.root).find((x) => real(x.path) === real(w.path)) };
      if (!now.path) {
        out.set(w.path, "no longer registered");
        continue;
      }
      Object.assign(now, worktreeState(now));
    } catch {
      out.set(w.path, "could not read its state");
      continue;
    }
    const diffs = [];
    if (now.head !== w.head) diffs.push("HEAD moved");
    if (now.branch !== w.branch) diffs.push("branch changed");
    if (now.dirtyTracked !== w.dirtyTracked || now.untracked !== w.untracked) diffs.push("working tree status changed");
    if (diffs.length) out.set(w.path, diffs.join(", "));
  }
  return out;
}

export function applyPlan(plan, { yes = false, nowMs = Date.now(), log = console.log, ...opts } = {}) {
  if (plan.version !== PLAN_VERSION) throw new Error(`plan version ${plan.version} is not ${PLAN_VERSION}`);
  const eligible = plan.items.filter((i) => i.cls === "regenerable");
  const ts = stamp(nowMs);
  // Activity, links and the protect list are read fresh: the plan may be hours old.
  const provider = opts.activityProvider || (() => ("activity" in opts ? opts.activity : activitySnapshot(opts)));
  opts.activity = provider();
  if (!opts.links) {
    const scan = collectLinks(listWorktrees(plan.root), { scanRoots: linkScanRoots(plan.root, opts) });
    opts.links = scan.links;
    opts.linksComplete = scan.complete;
    opts.linkProblems = scan.problems;
  }
  if (!opts.protectList) opts.protectList = readProtectList(plan.root, opts.protect);
  const changed = changedWorktrees(plan);
  const results = [];
  for (const item of eligible) {
    const problems = verifyForMove(item, { ...opts, nowMs });
    if (changed.has(item.worktree)) problems.push(`worktree changed since the plan (${changed.get(item.worktree)})`);
    if (yes && !problems.length) {
      // A process may have started since the snapshot: look again right before moving.
      const fresh = provider();
      problems.push(...activityReasons(path.join(item.worktree, item.path), item.worktree, { activity: fresh, links: [] }));
    }
    if (problems.length) {
      results.push({ ...item, action: "skipped", problems });
      log(`skip  ${item.worktree}/${item.path}: ${problems.join("; ")}`);
      continue;
    }
    const qRoot = path.join(item.worktree, QUARANTINE_DIR, ts);
    const dest = path.join(qRoot, item.path);
    if (!yes) {
      results.push({ ...item, action: "would-move", dest });
      log(`would move  ${item.worktree}/${item.path}  ->  ${path.relative(item.worktree, dest)}  (${fmt(item.bytes)})`);
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try {
      fs.renameSync(path.join(item.worktree, item.path), dest); // same disk only; never copy-and-delete
    } catch (e) {
      results.push({ ...item, action: "skipped", problems: [`move failed: ${e.code || e.message}`] });
      log(`skip  ${item.worktree}/${item.path}: move failed (${e.code || e.message})`);
      continue;
    }
    results.push({ ...item, action: "moved", dest });
    const manifest = path.join(qRoot, "manifest.json");
    const prev = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, "utf8")) : { createdAt: new Date(nowMs).toISOString(), worktree: item.worktree, moved: [] };
    prev.moved.push({ path: item.path, bytes: item.bytes, category: item.category });
    fs.writeFileSync(manifest, JSON.stringify(prev, null, 2));
    log(`moved ${item.worktree}/${item.path}  ->  ${path.relative(item.worktree, dest)}  (${fmt(item.bytes)})`);
  }
  if (!yes && eligible.length) log("\nDry run: nothing moved. Add --yes to move these into the quarantine folder.");
  return results;
}

export function restoreQuarantine(qDir, { log = console.log } = {}) {
  const manifestPath = path.join(qDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const restored = [];
  for (const m of manifest.moved) {
    const from = path.join(qDir, m.path);
    const to = path.join(manifest.worktree, m.path);
    if (!fs.existsSync(from)) {
      log(`missing in quarantine: ${m.path}`);
      continue;
    }
    if (fs.existsSync(to)) {
      log(`not restored, something exists at ${m.path} again (left in quarantine)`);
      continue;
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    restored.push(m.path);
    log(`restored ${m.path}`);
  }
  return restored;
}

// ---------------------------------------------------------------- health report (read only)

const GiB = 1024 ** 3;
// Thresholds from docs/storage/storage-retention-policy.md.
export const FREE_SPACE_TARGETS = { watch: 50 * GiB, warn: 40 * GiB, low: 25 * GiB, critical: 15 * GiB };
const TMP_PREFIXES = /^(threadflo-|release-runner-|tf-|playwright|vision-|surface-|next-|esbuild-|tsx-)/;

function diskOf(dir) {
  try {
    const st = fs.statfsSync(dir);
    return { freeBytes: st.bavail * st.bsize, totalBytes: st.blocks * st.bsize };
  } catch {
    return null;
  }
}

function lastCommitMs(wtPath) {
  try {
    return Number(git(wtPath, ["log", "-1", "--format=%ct"]).trim()) * 1000;
  } catch {
    return null;
  }
}

function mergedInto(wtPath, ref) {
  const c = gitCode(wtPath, ["merge-base", "--is-ancestor", "HEAD", ref]);
  return c === 0 ? true : c === 1 ? false : null;
}

export function tempArtifacts(tmp = os.tmpdir(), nowMs = Date.now()) {
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(tmp);
  } catch {
    return out;
  }
  for (const n of names) {
    if (!TMP_PREFIXES.test(n)) continue;
    const abs = path.join(tmp, n);
    const m = measure(abs, { maxEntries: 200_000 });
    out.push({ path: abs, bytes: m.bytes, ageDays: Math.floor((nowMs - m.newestMtimeMs) / 86_400_000), truncated: m.truncated });
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

// Read-only. Writes nothing unless `record` names a history file to append to.
export function storageHealth(opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const plan = opts.plan || audit({ ...opts, homeCaches: true });
  const disk = opts.disk === undefined ? diskOf(plan.root) : opts.disk;
  const base = opts.mainRef || "origin/main";
  const worktrees = plan.worktrees.map((w) => {
    const mine = plan.items.filter((i) => i.worktree === w.path);
    return {
      path: w.path, branch: w.branch, exists: w.exists, protectedWorktree: w.protectedWorktree,
      dirtyTracked: w.dirtyTracked, untracked: w.untracked, unpushed: w.unpushed,
      lastCommitAgeDays: w.exists ? Math.floor((nowMs - (lastCommitMs(w.path) ?? nowMs)) / 86_400_000) : null,
      mergedIntoMain: w.exists ? mergedInto(w.path, base) : null,
      ignoredBytes: mine.reduce((s, i) => s + i.bytes, 0),
    };
  });
  const byCategory = {};
  for (const i of plan.items) {
    const k = i.cls === "protected" ? `protected: ${i.category}` : i.category;
    const c = (byCategory[k] ||= { bytes: 0, entries: 0, recentBytes7d: 0, recentBytes30d: 0 });
    c.bytes += i.bytes;
    c.entries++;
    c.recentBytes7d += i.recentBytes7d || 0;
    c.recentBytes30d += i.recentBytes30d || 0;
  }
  const tmp = opts.tmpArtifacts ?? tempArtifacts(opts.tmpDir, nowMs);
  const testOutput = plan.items.filter((i) => i.category === "test output");
  const recent7 = plan.items.reduce((s, i) => s + (i.recentBytes7d || 0), 0);
  const recent30 = plan.items.reduce((s, i) => s + (i.recentBytes30d || 0), 0);
  // Upper-bound estimate: bytes written recently that still exist, as if nothing is
  // ever cleaned. The larger of the 7- and 30-day rates, to stay conservative.
  const estimatedDaily = Math.max(recent7 / 7, recent30 / 30);
  let measuredDaily = null;
  let history = [];
  if (opts.record) {
    try {
      history = fs.readFileSync(opts.record, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch {}
    const prev = history.filter((h) => h.root === plan.root && h.freeBytes != null).at(-1);
    if (prev && disk && nowMs - prev.atMs > 3600_000) measuredDaily = (prev.freeBytes - disk.freeBytes) / ((nowMs - prev.atMs) / 86_400_000);
  }
  const daily = measuredDaily ?? estimatedDaily;
  const daysUntil = (threshold) => (!disk ? null : disk.freeBytes <= threshold ? 0 : daily > 0 ? Math.floor((disk.freeBytes - threshold) / daily) : null);
  const state = !disk ? "unknown" : disk.freeBytes < FREE_SPACE_TARGETS.critical ? "critical" : disk.freeBytes < FREE_SPACE_TARGETS.low ? "low" : disk.freeBytes < FREE_SPACE_TARGETS.warn ? "warn" : disk.freeBytes < FREE_SPACE_TARGETS.watch ? "watch" : "healthy";
  const warnings = [];
  if (plan.checks?.processInspection !== "complete") warnings.push(`Process inspection: ${plan.checks?.processInspection}. Every regenerable entry is held for review.`);
  if (plan.checks?.symlinkScan !== "complete") warnings.push(`Symlink scan: ${plan.checks?.symlinkScan}.`);
  const stale = worktrees.filter((w) => w.exists && w.mergedIntoMain && !w.dirtyTracked && !w.untracked && !w.unpushed && w.lastCommitAgeDays >= 14);
  if (stale.length) warnings.push(`${stale.length} worktree(s) are merged, clean and idle for 14+ days. Review them; this tool never removes worktrees.`);
  const oldTmp = tmp.filter((t) => t.ageDays >= 3);
  if (oldTmp.length) warnings.push(`${oldTmp.length} test temp folder(s) older than 3 days in ${opts.tmpDir || os.tmpdir()} (${fmt(oldTmp.reduce((s, t) => s + t.bytes, 0))}).`);
  const report = {
    generatedAt: new Date(nowMs).toISOString(), root: plan.root, checks: plan.checks, disk, state,
    worktrees, byCategory, testOutput: { bytes: testOutput.reduce((s, i) => s + i.bytes, 0), entries: testOutput.length },
    tempArtifacts: tmp, homeCaches: plan.homeCaches || [],
    growth: { recentBytes7d: recent7, recentBytes30d: recent30, estimatedDailyBytes: estimatedDaily, measuredDailyBytes: measuredDaily, basis: measuredDaily != null ? "measured free-space change since the last --record" : "files written in the last 7/30 days that still exist (upper bound)" },
    projection: { daysUntilWarn: daysUntil(FREE_SPACE_TARGETS.warn), daysUntilCritical: daysUntil(FREE_SPACE_TARGETS.critical) },
    warnings,
  };
  if (opts.record) {
    fs.appendFileSync(opts.record, JSON.stringify({ atMs: nowMs, root: plan.root, freeBytes: disk?.freeBytes ?? null, ignoredBytes: plan.items.reduce((s, i) => s + i.bytes, 0) }) + "\n");
  }
  return report;
}

export function renderHealth(h) {
  const o = [];
  o.push(`Threadflo storage health (read only) - ${h.generatedAt}`);
  o.push(`Repository: ${h.root}`);
  o.push(h.disk ? `Disk: ${fmt(h.disk.freeBytes)} free of ${fmt(h.disk.totalBytes)} - ${h.state}` : "Disk: unknown");
  o.push(`Checks: process inspection ${h.checks?.processInspection}; symlink scan ${h.checks?.symlinkScan}`);
  o.push("");
  o.push(`Worktrees (${h.worktrees.length})`);
  for (const w of [...h.worktrees].sort((a, b) => b.ignoredBytes - a.ignoredBytes)) {
    const f = [];
    if (!w.exists) f.push("missing (prunable)");
    if (w.protectedWorktree) f.push("protected");
    if (w.mergedIntoMain === true) f.push("merged");
    if (w.dirtyTracked) f.push(`${w.dirtyTracked} modified`);
    if (w.untracked) f.push(`${w.untracked} untracked`);
    if (w.unpushed) f.push(`${w.unpushed} unpushed`);
    if (w.lastCommitAgeDays != null) f.push(`last commit ${w.lastCommitAgeDays}d ago`);
    o.push(`  ${fmt(w.ignoredBytes).padStart(9)} generated/ignored  ${w.path} [${w.branch || "?"}]  ${f.join(", ")}`);
  }
  o.push("");
  o.push("Ignored and generated files by kind (size, written in last 7 days)");
  for (const [k, c] of Object.entries(h.byCategory).sort((a, b) => b[1].bytes - a[1].bytes)) o.push(`  ${fmt(c.bytes).padStart(9)}  ${fmt(c.recentBytes7d).padStart(9)}  ${k} (${c.entries})`);
  o.push("");
  o.push(`Test artifacts: ${fmt(h.testOutput.bytes)} in ${h.testOutput.entries} test output folder(s); ${fmt(h.tempArtifacts.reduce((s, t) => s + t.bytes, 0))} in ${h.tempArtifacts.length} temp folder(s)`);
  for (const t of h.tempArtifacts.slice(0, 8)) o.push(`  ${fmt(t.bytes).padStart(9)}  ${t.ageDays}d old  ${t.path}`);
  if (h.homeCaches.length) {
    o.push("Tool caches");
    for (const c of h.homeCaches) o.push(`  ${fmt(c.bytes).padStart(9)}  ${c.label}`);
  }
  o.push("");
  const g = h.growth;
  o.push(`Growth: ${fmt(g.measuredDailyBytes ?? g.estimatedDailyBytes)}/day (${g.basis})`);
  const d = (n) => (n == null ? "not projected (no growth measured)" : n === 0 ? "already reached" : `about ${n} days`);
  o.push(`Projection: below 40 GiB free in ${d(h.projection.daysUntilWarn)}; below 15 GiB in ${d(h.projection.daysUntilCritical)}`);
  if (h.warnings.length) {
    o.push("");
    for (const w of h.warnings) o.push(`! ${w}`);
  }
  o.push("");
  o.push("Read only: nothing was moved or deleted.");
  return o.join("\n");
}

// ---------------------------------------------------------------- report

export function fmt(b) {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

export function render(plan, { top = 15 } = {}) {
  const out = [];
  out.push(`Threadflo storage audit (dry run) - ${plan.generatedAt}`);
  out.push(`Repository: ${plan.root}`);
  if (plan.checks) out.push(`Checks: process inspection ${plan.checks.processInspection}; symlink scan ${plan.checks.symlinkScan}`);
  out.push("");
  out.push("Worktrees");
  for (const w of plan.worktrees) {
    const flags = [];
    if (!w.exists) flags.push("missing on disk (prunable)");
    if (w.locked) flags.push("locked");
    if (w.protectedWorktree) flags.push("protected");
    if (w.dirtyTracked) flags.push(`${w.dirtyTracked} modified tracked file(s)`);
    if (w.untracked) flags.push(`${w.untracked} untracked entr${w.untracked === 1 ? "y" : "ies"}`);
    if (w.unpushed) flags.push(`${w.unpushed} unpushed commit(s)`);
    out.push(`  ${w.path}  [${w.branch || "?"}]  ${flags.length ? flags.join(", ") : "clean, pushed"}`);
  }
  const order = ["regenerable", "dependencies", "review", "protected"];
  const titles = {
    regenerable: "Regenerable (eligible for quarantine with --apply)",
    dependencies: "Dependencies (eligible only with --include-deps)",
    review: "Review by hand (never moved)",
    protected: "Protected (never moved)",
  };
  const names = plan.worktrees.map((w) => path.basename(w.path));
  const dupNames = new Set(names.filter((n, k) => names.indexOf(n) !== k));
  for (const cls of order) {
    const xs = plan.items.filter((i) => i.cls === cls).sort((a, b) => b.bytes - a.bytes);
    const total = xs.reduce((s, i) => s + i.bytes, 0);
    out.push("");
    out.push(`${titles[cls]}: ${fmt(total)} in ${xs.length} entr${xs.length === 1 ? "y" : "ies"}`);
    for (const i of xs.slice(0, top)) {
      const base = path.basename(i.worktree);
      const where = plan.worktrees.length <= 1 ? "" : `${dupNames.has(base) ? i.worktree : base}:`;
      const why = i.reasons.length ? `  (${i.reasons.join("; ")})` : "";
      out.push(`  ${fmt(i.bytes).padStart(9)}  ${where}${i.path}${i.isDir ? "/" : ""}  - ${i.category}${why}`);
    }
    if (xs.length > top) out.push(`  ... ${xs.length - top} more (see --json)`);
  }
  if (plan.tracked) {
    const t = plan.tracked;
    out.push("");
    out.push(`Tracked at HEAD: ${t.files} files, ${fmt(t.bytes)}; git object store ${t.packKiB == null ? "?" : fmt(t.packKiB * 1024)}`);
    out.push(`  Identical content tracked more than once: ${t.duplicateGroups} groups, ${fmt(t.duplicateExtraBytes)} of extra copies`);
    for (const d of t.duplicates.slice(0, Math.min(top, 8))) out.push(`    ${fmt(d.extraBytes).padStart(9)}  x${d.copies}  ${d.paths[0]}`);
    out.push("  Largest tracked files:");
    for (const f of t.largest.slice(0, top)) out.push(`    ${fmt(f.bytes).padStart(9)}  ${f.path}`);
    if (t.generatedLike.length) {
      out.push("  Generated-looking files tracked by git (untrack with `git rm --cached` after review):");
      for (const f of t.generatedLike) out.push(`    ${fmt(f.bytes).padStart(9)}  ${f.path}`);
    }
  }
  if (plan.homeCaches) {
    out.push("");
    out.push("Tool caches in your home folder (report only, never moved by this tool)");
    for (const c of plan.homeCaches) out.push(`  ${fmt(c.bytes).padStart(9)}  ${c.label}  ${c.path}  - ${c.note}`);
  }
  out.push("");
  out.push("Nothing was moved or deleted.");
  return out.join("\n");
}

// ---------------------------------------------------------------- cli

function parseArgs(argv) {
  const a = { top: 15, minAgeHours: 24, minBytes: 0 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i];
    if (k === "--root") a.root = next();
    else if (k === "--json") a.json = next();
    else if (k === "--tracked") a.tracked = true;
    else if (k === "--home-caches") a.homeCaches = true;
    else if (k === "--include-deps") a.includeDeps = true;
    else if (k === "--apply") a.apply = next();
    else if (k === "--restore") a.restore = next();
    else if (k === "--yes") a.yes = true;
    else if (k === "--protect") (a.protect ||= []).push(next());
    else if (k === "--health") a.health = true;
    else if (k === "--record") a.record = next();
    else if (k === "--link-scan") (a.linkScanExtra ||= []).push(next());
    else if (k === "--lsof-timeout") a.timeoutMs = Number(next());
    else if (k === "--top") a.top = Number(next());
    else if (k === "--min-age-hours") a.minAgeHours = Number(next());
    else if (k === "--min-size") a.minBytes = parseSize(next());
    else if (k === "-h" || k === "--help") a.help = true;
    else throw new Error(`unknown option ${k}`);
  }
  return a;
}

function parseSize(s) {
  const m = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i.exec(String(s).trim());
  if (!m) throw new Error(`bad size ${s}`);
  return Number(m[1]) * { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[(m[2] || "b").toLowerCase()];
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    const src = fs.readFileSync(new URL(import.meta.url), "utf8");
    console.log(src.split("\n").slice(1, 45).filter((l) => l.startsWith("//") && !l.includes("-----")).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
    return;
  }
  if (a.restore) {
    restoreQuarantine(path.resolve(a.restore));
    return;
  }
  if (a.apply) {
    const plan = JSON.parse(fs.readFileSync(a.apply, "utf8"));
    applyPlan(plan, { yes: !!a.yes, includeDeps: a.includeDeps, minAgeHours: a.minAgeHours, protect: a.protect });
    return;
  }
  if (a.health) {
    const h = storageHealth(a);
    console.log(renderHealth(h));
    if (a.json) fs.writeFileSync(a.json, JSON.stringify(h, null, 2));
    return;
  }
  const plan = audit(a);
  console.log(render(plan, a));
  if (a.json) {
    fs.writeFileSync(a.json, JSON.stringify(plan, null, 2));
    console.log(`Plan written to ${a.json}. Review it, then: node scripts/storage-audit.mjs --apply ${a.json}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("storage-audit.mjs")) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
