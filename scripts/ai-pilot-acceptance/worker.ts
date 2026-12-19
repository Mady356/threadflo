import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { createVisualJob } from "../../lib/server/visual-decomposition-jobs";
import { closeGarmentDB, getGarmentJob, retryGarment } from "../../lib/server/garment-queue";

// Generated for runtime evidence. This drawing is not evidence of garment accuracy.
const drawing = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640">
<rect width="640" height="640" fill="#ded8c9"/>
<path fill="#246747" stroke="#204f42" stroke-width="5" d="M245 88 285 76Q320 142 355 76L395 88 487 181 445 241 405 197 443 552H197L235 197 195 241 153 181Z"/>
<path fill="none" stroke="#ddb543" stroke-width="11" d="M282 81Q320 151 358 81M203 533H437"/>
<path fill="#d5ac4a" d="M320 217l18 22-18 22-18-22Zm-46 68 17 20-17 20-17-20Zm92 0 17 20-17 20-17-20Zm-46 67 18 22-18 22-18-22Z"/>
</svg>`);

async function main() {
  const db = new URL(process.env.THREADFLO_GARMENT_DATABASE_URL || "");
  assert.equal(db.hostname, "127.0.0.1");
  assert.equal(db.pathname, "/garment_ai_pilot");
  assert.equal(process.env.HF_HUB_OFFLINE, "1");
  assert.equal(process.env.TRANSFORMERS_OFFLINE, "1");
  assert(!process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.SUPABASE_URL && !process.env.OPENAI_API_KEY);

  const store = await mkdtemp("/private/tmp/threadflo-pilot-synthetic-");
  process.env.THREADFLO_VISUAL_DATA = store;
  const samples = [];
  try {
    const bytes = await sharp(drawing).png().toBuffer();
    const businessId = randomUUID();
    const job = await createVisualJob(bytes, { name: "synthetic-garment.png", type: "image/png" }, { businessId });
    assert(job && !job.reused);
    const injectFault = process.argv.includes("--inject-semantic-failure");
    const python = resolve(process.env.THREADFLO_VISION_PYTHON || ".venv-vision/bin/python");
    const wrapper = resolve(store, "simulate-semantic-failure");
    if (injectFault) {
      await writeFile(wrapper, '#!/bin/sh\ncase "$1" in */vision_semantic.py) exit 27 ;; esac\nexec "$THREADFLO_PILOT_REAL_PYTHON" "$@"\n', { mode: 0o700 });
    }
    let previous: Awaited<ReturnType<typeof getGarmentJob>> = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const start = performance.now();
      await new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, ["--import", "tsx", "scripts/garment-worker.ts", "--once"], {
          env: {
            ...process.env, THREADFLO_GARMENT_JOB_ID: job.id, THREADFLO_WORKER_KIND: "garment",
            THREADFLO_VISION_PYTHON: injectFault && attempt === 1 ? wrapper : python,
            THREADFLO_PERSISTENT_MODELS: "0", THREADFLO_PILOT_REAL_PYTHON: python,
          },
          stdio: ["ignore", "inherit", "inherit"],
        });
        child.once("error", reject);
        child.once("exit", code => code === 0 ? resolve() : reject(new Error(`Worker process exit ${code}`)));
      });
      const run = await getGarmentJob(job.id);
      assert(run && run.completed_at && run.attempts === attempt, "Worker did not complete the expected attempt");
      const stageTiming = run.output?.visionUsage?.find((sample: { attempt: number }) => sample.attempt === attempt) ?? null;
      const reused = [];
      if (previous) {
        for (const model of ["sam2", "dinov2"]) {
          if (previous.output?.runtime?.[model] && !previous.output.runtime[model].error) {
            assert.deepEqual(run.output.runtime[model], previous.output.runtime[model]);
            reused.push(model);
          }
        }
      }
      samples.push({
        attempt, injectedSemanticFailure: injectFault && attempt === 1, status: run.status, wallMs: Math.round(performance.now() - start),
        queueWaitMs: attempt === 1 ? new Date(run.started_at).getTime() - new Date(run.created_at).getTime() : null,
        stageTiming, reused, semanticStatus: run.output?.semantic?.status ?? null,
        semanticError: run.output?.semantic?.error ?? null, segmentationError: run.output?.runtime?.sam2?.error ?? null,
        embeddingError: run.output?.runtime?.dinov2?.error ?? null, segments: run.output?.regions?.length ?? null,
      });
      console.log(JSON.stringify(samples.at(-1)));
      if (attempt === 2 || run.output?.semantic?.status === "ready") break;
      if (!await retryGarment(businessId, job.id)) break;
      previous = run;
      await new Promise(resolve => setTimeout(resolve, 2200));
    }
    if (injectFault) {
      assert.equal(samples.length, 2);
      assert.deepEqual(samples[1].reused, ["sam2", "dinov2"]);
      assert.equal(samples[1].semanticStatus, "ready");
    }
    console.log(JSON.stringify({ syntheticImageSha256: createHash("sha256").update(bytes).digest("hex"), samples }, null, 2));
  } finally {
    await rm(store, { recursive: true, force: true });
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeGarmentDB);
