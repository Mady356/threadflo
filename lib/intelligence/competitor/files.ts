/** File-system loading for studies and captures (scripts and tests only; the app never reads these). */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ListingCapture, StudySpec } from "./contracts";
import { captureProblems } from "./normalize";
import { runStudy, type StudyResult } from "./study";

export function loadCapture(path: string): ListingCapture {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const problems = captureProblems(raw);
  if (problems.length) throw new Error(`${path}: ${problems.join("; ")}`);
  return raw;
}

/**
 * Load a study file and run it. Captures resolve against `capturesDir`
 * (default: ../captures next to the study). With a later collection's
 * directory, a listing that was not recollected counts as "not run" and is
 * never silently filled from the earlier capture.
 */
export function loadStudy(studyPath: string, capturesDir?: string): StudyResult {
  const spec = JSON.parse(readFileSync(studyPath, "utf8")) as StudySpec;
  const root = resolve(capturesDir ?? resolve(dirname(studyPath), "../captures"));
  if (capturesDir)
    for (const c of [spec.anchor, ...spec.candidates])
      if (c.capture && !existsSync(join(root, c.capture))) {
        c.capture = null;
        delete c.capture_failure;
      }
  return runStudy(spec, (p) => loadCapture(join(root, p)));
}
