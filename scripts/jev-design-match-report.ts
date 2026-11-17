import { mkdir, writeFile } from "node:fs/promises";
import { eligibility } from "../lib/vision/jev-experiment/collection";
import { runExperiment } from "../lib/vision/jev-experiment/experiment";
import { FIXTURE_EVIDENCE, FIXTURE_MANIFEST } from "../lib/vision/jev-experiment/fixture";
import { reviewPage } from "../lib/vision/jev-experiment/review-page";

async function main() {
  const report = runExperiment(FIXTURE_MANIFEST, FIXTURE_EVIDENCE);
  const html = reviewPage([{ id: "hold-exact", leftId: "hold-a1", rightId: "hold-a2" }]);
  await mkdir("benchmarks/jev-design-match", { recursive: true });
  await writeFile("benchmarks/jev-design-match/report.json", JSON.stringify(report, null, 2));
  await writeFile("benchmarks/jev-design-match/review.html", html);
  await writeFile("docs/vision/jev-design-match-report-v2.json", JSON.stringify({ kind: "synthetic_fixture_corrected_metrics", providerEvaluation: "blocked", realDataset: eligibility(), holdout: report.holdout }, null, 2));
  console.log(JSON.stringify({ wrote: "docs/vision/jev-design-match-report-v2.json", providerEvaluation: report.providerEvaluation, realPhotographs: report.realDataset.realPhotographs }));
}
main();
