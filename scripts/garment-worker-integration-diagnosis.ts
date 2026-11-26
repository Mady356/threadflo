/** Actual checked-in kurta worker + unchanged integration assertion, isolated native DB only. */
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { startCluster } from "./vision-real-schema-harness";
import { garmentProposals } from "../lib/smart-capture/garment-mapping";
import { registry, validateProfile } from "../lib/smart-capture/validation";
import { surfacePalettes } from "../lib/visual-decomposition/specialists";

async function main() {
  const cluster = await startCluster("garment_release_diagnosis");
  if (typeof cluster === "string") throw new Error(cluster);
  const store = await mkdtemp("/private/tmp/threadflo-release-garment-");
  const env: NodeJS.ProcessEnv = {
    ...process.env, PYTHONDONTWRITEBYTECODE: "1", THREADFLO_GARMENT_DATABASE_URL: `postgresql://postgres@127.0.0.1:${cluster.port}/garment_release_diagnosis`,
    THREADFLO_VISUAL_DATA: store, THREADFLO_VISION_PYTHON: `${process.cwd()}/.venv-vision/bin/python`, THREADFLO_PERSISTENT_MODELS: "0",
    THREADFLO_VISION_DEVICE: "mps", THREADFLO_DINO_SOURCE: "/Users/maadhavangupta/.cache/torch/hub/facebookresearch_dinov2_main",
    THREADFLO_DINO_CHECKPOINT: "/Users/maadhavangupta/.cache/torch/hub/checkpoints/dinov2_vits14_pretrain.pth",
  };
  delete env.THREADFLO_KURTA_TEST_BUSINESS;
  const tests: Array<{ command: string; exitCode: number | null; elapsedMs: number; stdout: string; stderr: string }> = [];
  const run = (script: string) => new Promise<number | null>((resolve, reject) => {
    const start = performance.now(), child = spawn(process.execPath, ["--import", "tsx", script], { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; process.stdout.write(chunk); });
    child.stderr.on("data", chunk => { stderr += chunk; process.stderr.write(chunk); });
    child.on("error", reject);
    child.on("close", exitCode => {
      tests.push({ command: `node --import tsx ${script}`, exitCode, elapsedMs: performance.now() - start, stdout, stderr });
      console.log(JSON.stringify({ script, exitCode, elapsedMs: performance.now() - start })); resolve(exitCode);
    });
  });
  try {
    if (await run("scripts/garment-local-db.ts") !== 0) throw new Error("Minimal fixture setup failed");
    if (await run("scripts/garment-kurta-local.ts") !== 0) throw new Error("Original kurta worker proof failed");
    const job = (await cluster.client.query("select id,status,attempts,stages,output from visual_pipeline_runs where job_input->>'businessId'='kurta-local-proof' order by created_at desc limit 1")).rows[0];
    const p = JSON.parse(await readFile("lib/smart-capture/contracts/examples/basic.no-photos.json", "utf8"));
    p.catalogue_kind = "kurta"; p.components[0].category = "kurta";
    p.assets = [{ asset_id: "diagnostic-fixture", kind: "image", origin: "store_upload", roles: ["front"], component_ids: ["main"], asset_version: "1" }];
    p.components[0].region_slots = registry.category_regions.kurta.map(kind => ({ region_id: kind, kind, label: kind })); validateProfile(p);
    const mapped = garmentProposals(job.output, p, "diagnostic-fixture");
    const exitCode = await run("scripts/garment-integration-tests.ts");
    const report = {
      measuredAt: new Date().toISOString(), commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), evidenceClass: "engineering-fixture",
      photograph: "fixtures/visual-decomposition/kurta_front.png", photographSha256: createHash("sha256").update(await readFile("fixtures/visual-decomposition/kurta_front.png")).digest("hex"),
      database: { version: (await cluster.client.query("select version()")).rows[0].version, fixture: "garment-local-db.ts minimal migration031", native: true, hostedWrites: false, disposedAfterRun: true },
      settings: { device: "mps", persistentModels: false, semanticTimeoutMs: 180000, semanticTimeoutChanged: false, python: env.THREADFLO_VISION_PYTHON, modelFilesReadOnly: true },
      tests, job: { id: job.id, status: job.status, attempts: job.attempts, stages: job.stages, runtime: job.output.runtime, semantic: job.output.semantic, regions: job.output.regions.length },
      palettes: surfacePalettes(job.output).map(row => ({ regionId: row.regionId, family: row.value.primaryFamily, candidateCoverage: row.value.candidateCoverage })),
      mappedAttributes: mapped.observations.map(row => ({ field: row.attribute_key, value: row.value })),
      originalGreenAssertionSatisfied: mapped.observations.some(row => row.attribute_key === "colour.primary" && row.value === "green"),
      integrationStatus: exitCode === 0 ? "PASS" : "FAIL", laterIntegrationAssertions: exitCode === 0 ? "RUN" : "NOT_RUN — original green assertion fails first",
      empiricalTesting: "NOT_RUN", sareeAccuracy: "NOT_EVALUATED", note: "Actual unchanged worker and original integration script. No assertion bypass, timeout increase, private photograph, accepted attribute or model training.",
    };
    await writeFile("docs/integration/garment-integration-diagnosis.json", JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify({ report: "docs/integration/garment-integration-diagnosis.json", integrationStatus: report.integrationStatus, originalGreenAssertionSatisfied: report.originalGreenAssertionSatisfied }));
  } finally { await cluster.stop(); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
