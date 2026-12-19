/**
 * Run a competitor study offline from its capture files.
 *
 *   node --import tsx scripts/competitor-study.ts --study fixtures/competitor-intelligence/studies/caps.json
 *     [--run-file out.json]   write an External Intelligence run file (validated with parseRunFile)
 *     [--report out.md]       write the markdown report (default: print it)
 *     [--compare <dir>]       diff against captures with the same file names in <dir> (a later collection)
 *     [--captures <dir>]      read captures from another collection date (missing ones count as not run)
 *     [--json]                print the full study result as JSON
 *
 * No network calls. Captures come from lib/intelligence/competitor/browser-capture.js
 * run on the public product page.
 */
import { existsSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { parseRunFile } from "@/lib/intelligence/external-research/import";
import { normalizeCapture } from "@/lib/intelligence/competitor/normalize";
import { diffObservations, type ListingDiff } from "@/lib/intelligence/competitor/diff";
import { studyToRunFile } from "@/lib/intelligence/competitor/export-run";
import { loadCapture, loadStudy } from "@/lib/intelligence/competitor/files";
import { studyReport } from "@/lib/intelligence/competitor/report";

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const studyPath = opt("--study");
if (!studyPath) {
  console.error("Usage: competitor-study.ts --study <study.json> [--run-file out.json] [--report out.md] [--compare <dir>] [--captures <dir>] [--json]");
  process.exit(2);
}
const result = loadStudy(studyPath, opt("--captures"));

const diffs: ListingDiff[] = [];
const compareDir = opt("--compare");
if (compareDir) {
  for (const l of [result.anchor, ...result.competitors]) {
    const p = l.candidate.capture;
    if (!p || !l.observation) continue;
    const later = resolve(compareDir, basename(dirname(p)), basename(p));
    if (existsSync(later)) diffs.push(diffObservations(l.observation, normalizeCapture(loadCapture(later), { category: result.spec.category })));
  }
}

const runOut = opt("--run-file");
if (runOut) {
  const run = parseRunFile(studyToRunFile(result));
  writeFileSync(runOut, `${JSON.stringify(run, null, 2)}\n`);
  console.error(`Run file ${run.run.id}: ${run.catalogue_baseline.length} baseline, ${run.retrievals.length} retrievals, ${run.evidence.length} evidence items → ${runOut}`);
}
const report = studyReport(result, diffs);
const reportOut = opt("--report");
if (reportOut) writeFileSync(reportOut, `${report}\n`);
if (args.includes("--json")) console.log(JSON.stringify({ ...result, diffs }, null, 2));
else if (!reportOut) console.log(report);
