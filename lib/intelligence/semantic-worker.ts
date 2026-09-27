import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateSemanticPayload, type SemanticReading } from "@/lib/intelligence/semantic";

const PYTHON = process.env.THREADFLO_VISION_PYTHON || path.join(process.cwd(), ".venv-vision", "bin", "python");
const WORKER = path.join(process.cwd(), "scripts", "vision_semantic.py");

export async function readSemanticAttributes(image: Buffer, extension = "png"): Promise<SemanticReading> {
  const dir = await mkdtemp(path.join(tmpdir(), "threadflo-semantic-"));
  const file = path.join(dir, `garment.${extension.replace(/^\./, "")}`);
  try {
    await writeFile(file, image);
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(PYTHON, [WORKER, file], { stdio: ["ignore", "pipe", "pipe"] });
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
    return validateSemanticPayload(parsed);
  } catch (error) {
    return validateSemanticPayload({ status: "unavailable", error: error instanceof Error ? error.message : "Semantic worker unavailable" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
