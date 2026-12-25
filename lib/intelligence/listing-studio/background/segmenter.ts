/**
 * Open-source cut-out models run on Threadflo's own machines (the AI worker's Python environment), offline,
 * with pinned weights. Off unless THREADFLO_LISTING_SEGMENT_MODEL_DIR is set. Photos never leave the host.
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import type { Mask } from "./mask-qa";

export type SegmentResult = Mask & {
  model: { id: string; sha256: string; license: string };
  seconds: number;
};

export interface Segmenter {
  readonly id: string;
  /** `photo` must already be oriented (sharp().rotate()); the mask matches its size. */
  segment(photo: Buffer): Promise<SegmentResult>;
}

/**
 * Pinned weights. ONNX exports as published in the rembg v0.0.0 GitHub release (rembg is MIT).
 * Peak CPU memory measured 19 Dec 2026 on a 2-core / 7 GB host with a 486×586 photo.
 */
export const SEGMENTATION_MODELS = {
  u2net: {
    file: "u2net.onnx",
    sha256: "8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491",
    license: "Apache-2.0 (U²-Net, xuebinqin/U-2-Net)",
    peakMemoryMb: 800,
  },
  "isnet-general-use": {
    file: "isnet-general-use.onnx",
    sha256: "60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a",
    license: "Apache-2.0 (IS-Net / DIS, xuebinqin/DIS)",
    peakMemoryMb: 1100,
  },
  "birefnet-general-lite": {
    file: "BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx",
    sha256: "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333",
    license: "MIT (BiRefNet, ZhengPeng7/BiRefNet)",
    /** Exceeded 6 GB on CPU and was killed; needs a GPU or a larger worker. */
    peakMemoryMb: null,
  },
} as const;
export type SegmentationModelId = keyof typeof SEGMENTATION_MODELS;

export function segmenterFromEnv(
  env: Record<string, string | undefined> = process.env,
): Segmenter[] {
  const dir = env.THREADFLO_LISTING_SEGMENT_MODEL_DIR;
  if (!dir) return [];
  const ids = (
    env.THREADFLO_LISTING_SEGMENT_MODELS || "u2net,isnet-general-use"
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.map((id) => {
    if (!(id in SEGMENTATION_MODELS))
      throw new Error(`unknown_segmentation_model:${id}`);
    return new OnnxSegmenter(
      id as SegmentationModelId,
      dir,
      env.THREADFLO_VISION_PYTHON || "python3",
    );
  });
}

export class OnnxSegmenter implements Segmenter {
  readonly id: string;
  constructor(
    private readonly model: SegmentationModelId,
    private readonly modelDir: string,
    private readonly python = "python3",
    private readonly script = resolve(
      process.cwd(),
      "scripts/listing_studio_segment.py",
    ),
    private readonly timeoutMs = 180_000,
  ) {
    this.id = `onnx:${model}`;
  }

  async segment(photo: Buffer): Promise<SegmentResult> {
    const spec = SEGMENTATION_MODELS[this.model];
    const dir = await mkdtemp(join(tmpdir(), "listing-segment-"));
    try {
      const src = join(dir, "photo.png");
      const out = join(dir, "mask.png");
      await writeFile(src, await sharp(photo).removeAlpha().png().toBuffer());
      const stdout = await run(
        this.python,
        [
          "-I",
          this.script,
          "--model",
          this.model,
          "--weights",
          join(this.modelDir, spec.file),
          "--sha256",
          spec.sha256,
          "--in",
          src,
          "--out",
          out,
        ],
        this.timeoutMs,
      );
      const info = JSON.parse(stdout.trim().split("\n").pop() || "{}");
      if (info.error) throw new Error(`segmenter_${info.error}`);
      const { data, info: m } = await sharp(await readFile(out))
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      return {
        width: m.width,
        height: m.height,
        alpha: new Uint8Array(data.buffer, data.byteOffset, m.width * m.height),
        model: { id: this.model, sha256: info.sha256, license: spec.license },
        seconds: info.seconds,
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

function run(cmd: string, args: string[], timeoutMs: number) {
  return new Promise<string>((ok, fail) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", fail);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) ok(out);
      else if (out.includes('"error"')) ok(out);
      else
        fail(
          new Error(
            signal === "SIGKILL"
              ? "segmenter_killed (timeout or out of memory)"
              : `segmenter_exit_${code}: ${err.trim().split("\n").pop() ?? ""}`,
          ),
        );
    });
  });
}
