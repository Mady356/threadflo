// Temporary folders for test harnesses that clean up after themselves without
// losing diagnostics.
//
//   const dir = await makeTempDir("threadflo-surface-tests-");
//
// When the process exits with code 0 the folder is removed. When it fails (non-zero
// exit, uncaught error, Ctrl-C or SIGTERM), diagnostic files in it (screenshots,
// videos, traces, logs, JSON, SQL, HTML, Markdown) are first copied to
// .test-diagnostics/<folder name>/ in the current directory (git-ignored), then the
// folder is removed. If that copy fails for any reason the folder is kept whole and
// its path printed: diagnostics are never deleted to save space.
// THREADFLO_KEEP_TEMP=1 keeps every folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DIAGNOSTIC_FILE = /\.(png|jpe?g|webp|gif|svg|webm|mp4|zip|trace|har|log|txt|json|jsonl|sql|html?|md|csv|err|out)$/i;
const MAX_DIAGNOSTIC_BYTES = 200 * 1024 * 1024;
const registered = new Map();
let installed = false;

function walk(dir, fn) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const st = fs.lstatSync(p);
    if (st.isDirectory()) walk(p, fn);
    else if (st.isFile()) fn(p, st);
  }
}

// Returns the folder diagnostics were copied to, "kept" if the folder was left in
// place, or null when it was removed with nothing to keep.
export function cleanupTempDir(dir, { failed, diagnosticsRoot = path.join(process.cwd(), ".test-diagnostics"), log = (m) => process.stderr.write(m + "\n") } = {}) {
  if (!fs.existsSync(dir)) return null;
  if (process.env.THREADFLO_KEEP_TEMP === "1") {
    log(`kept temp folder (THREADFLO_KEEP_TEMP=1): ${dir}`);
    return "kept";
  }
  let saved = null;
  if (failed) {
    try {
      const files = [];
      let total = 0;
      walk(dir, (p, st) => {
        if (DIAGNOSTIC_FILE.test(p)) {
          files.push(p);
          total += st.size;
        }
      });
      if (total > MAX_DIAGNOSTIC_BYTES) throw new Error(`diagnostics are ${Math.round(total / 1048576)} MB`);
      if (files.length) {
        saved = path.join(diagnosticsRoot, path.basename(dir));
        for (const f of files) {
          const to = path.join(saved, path.relative(dir, f));
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.copyFileSync(f, to);
        }
        log(`run failed: kept ${files.length} diagnostic file(s) in ${saved}`);
      }
    } catch (e) {
      log(`run failed: could not copy diagnostics (${e.message}); kept the whole temp folder ${dir}`);
      return "kept";
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return saved;
}

function install() {
  if (installed) return;
  installed = true;
  process.on("exit", (code) => {
    for (const [dir, opts] of registered) {
      try {
        cleanupTempDir(dir, { ...opts, failed: code !== 0 });
      } catch (e) {
        process.stderr.write(`could not clean ${dir}: ${e.message}\n`);
      }
    }
  });
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
    process.once(sig, () => process.exit(code));
  }
}

export function registerTempDir(dir, opts = {}) {
  install();
  registered.set(dir, opts);
  return dir;
}

export async function makeTempDir(prefix, opts = {}) {
  const dir = await fs.promises.mkdtemp(path.join(opts.parent || os.tmpdir(), prefix));
  return registerTempDir(dir, opts);
}
