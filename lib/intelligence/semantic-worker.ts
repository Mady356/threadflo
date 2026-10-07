import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateSemanticPayload, type SemanticReading } from "@/lib/intelligence/semantic";
import {runtimeFailure} from '@/lib/visual-decomposition/runtime-error';
import {runPersistentModel} from '@/lib/server/model-process';
import {visualOnlyRequest,validateSurfaceSemantics} from '@/lib/visual-decomposition/visual-only';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';

const PYTHON = process.env.THREADFLO_VISION_PYTHON || path.join(process.cwd(), ".venv-vision", "bin", "python");
const WORKER = path.join(process.cwd(), "scripts", "vision_semantic.py");

export async function readSemanticAttributes(image: Buffer, extension = "png", signal?: AbortSignal, result?:Decomposition): Promise<SemanticReading> {
  const dir = await mkdtemp(path.join(tmpdir(), "threadflo-semantic-"));
  const file = path.join(dir, `input.${['png','jpg','webp'].includes(extension)?extension:'png'}`);
  const request=path.join(dir,'request.json');
  try {
    await writeFile(file, image);
    await writeFile(request,JSON.stringify(visualOnlyRequest(result)));
    const stdout = process.env.THREADFLO_PERSISTENT_MODELS==='1' ? await runPersistentModel('semantic',[file,request],signal) : await new Promise<string>((resolve, reject) => {
      signal?.throwIfAborted();
      const child = spawn(PYTHON, [WORKER, file,request], { stdio: ["ignore", "pipe", "pipe"], signal, killSignal:'SIGKILL' });
      let out = "";
      let err = "";
      const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Semantic worker timed out")); }, 180_000);
      child.stdout.on("data", (chunk) => { out += chunk; });
      child.stderr.on("data", (chunk) => { err += chunk; });
      child.on("error", (error) => { clearTimeout(timer); reject(error); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0 && !out.trim()) reject(new Error(err.slice(0, 400) || `Semantic worker exited ${code}`));
        else resolve(out);
      });
    });
    const parsed = JSON.parse(stdout.trim().split("\n").at(-1) || "{}");
    const validated={...validateSemanticPayload({...parsed,proposals:[],modelOutput:null}),mode:'VISUAL_ONLY' as const,surfaceProposals:validateSurfaceSemantics(parsed.surfaceProposals,result)};
    return validated.error?{...validated,error:runtimeFailure(validated.error).message}:validated;
  } catch (error) {
    return validateSemanticPayload({ status: "unavailable", error: runtimeFailure(error instanceof Error ? error.message : "Semantic worker unavailable").message });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
