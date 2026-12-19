#!/usr/bin/env node
// Restores evidence archives listed in docs/evidence-archives/manifest.json from
// git history and checks each SHA-256. Read-only for git; writes only the listed
// paths, which are ignored so they are not committed again.
//   node scripts/restore-evidence-archives.mjs [--check]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const manifest = JSON.parse(fs.readFileSync("docs/evidence-archives/manifest.json", "utf8"));
const checkOnly = process.argv.includes("--check");
const sha = (b) => createHash("sha256").update(b).digest("hex");
let bad = 0;
for (const a of manifest.archives) {
  if (fs.existsSync(a.path)) {
    const ok = sha(fs.readFileSync(a.path)) === a.sha256;
    console.log(`${ok ? "present" : "MISMATCH"}  ${a.path}`);
    if (!ok) bad++;
    continue;
  }
  let buf;
  try {
    buf = execFileSync("git", ["show", `${a.gitCommit}:${a.path}`], { maxBuffer: 512 * 1024 * 1024 });
  } catch {
    console.log(`unavailable in this clone (fetch ${a.gitCommit.slice(0, 8)} or use the project files copy)  ${a.path}`);
    bad++;
    continue;
  }
  if (sha(buf) !== a.sha256) {
    console.log(`MISMATCH from git  ${a.path}`);
    bad++;
    continue;
  }
  if (checkOnly) {
    console.log(`restorable  ${a.path}`);
    continue;
  }
  fs.mkdirSync(path.dirname(a.path), { recursive: true });
  fs.writeFileSync(a.path, buf);
  console.log(`restored  ${a.path} (${(a.bytes / 1048576).toFixed(1)} MB, sha256 verified)`);
}
process.exit(bad ? 1 : 0);
