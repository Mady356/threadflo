/**
 * One photo through the background step: orient → cut out (one or two open-source models) → mask checks →
 * backdrop (white, solid, or a scene) → composite with the product-pixel check. Produces a candidate image
 * for staff review; it never publishes, stores or overwrites the original photo.
 */
import sharp from "sharp";
import type { ImagePlan } from "../image-qa";
import {
  composeOnBackdrop,
  maskBox,
  type Backdrop,
  type ProductPixelCheck,
} from "./compose";
import { checkMask, type Mask, type MaskQa } from "./mask-qa";
import {
  checkScene,
  sceneBrief,
  type SceneIssue,
  type SceneProvider,
} from "./scene";
import type { Segmenter, SegmentResult } from "./segmenter";

/** Below this share of canvas height the product looks lost in the frame. */
export const MIN_FILL = 0.6;

export type RenderRequest = {
  photoId: string;
  photo: Buffer;
  plan: Pick<ImagePlan, "background" | "outputSize">;
  segmenters: Segmenter[];
  scene?: { provider: SceneProvider; presetId: string; seed: number } | null;
  shadow?: boolean;
  format?: "jpeg" | "png";
};

export type RenderResult = {
  photoId: string;
  status:
    | "candidate_ready"
    | "candidate_needs_review"
    | "blocked"
    | "not_needed"
    | "needs_segmenter"
    | "needs_scene_provider";
  maskQa: MaskQa | null;
  sceneIssues: SceneIssue[];
  /** e.g. the photo is too small to fill the frame without enlarging (which would invent detail). */
  layoutIssues: {
    code: "product_small_in_frame";
    severity: "warning";
    detail: string;
  }[];
  check: ProductPixelCheck | null;
  image: Buffer | null;
  provenance: {
    segmenters: {
      id: string;
      sha256: string;
      license: string;
      seconds: number;
    }[];
    scene: {
      provider: string;
      model: string;
      version: string;
      license: string;
      presetId: string;
      seed: number;
      aiGenerated: boolean;
    } | null;
    /** Shown to staff and kept with the image; an AI background must be disclosed where the merchant requires it. */
    disclosure: string;
  };
  /** Every candidate needs a person to accept it; nothing here is an approval. */
  requiresReview: true;
  authorizedActions: [];
};

/** Mean colour of opaque pixels on the cut-out's outline. */
function edgeColour(rgb: Buffer, m: Mask): [number, number, number] | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const { width: w, height: h, alpha } = m;
  for (let y = 1; y < h - 1; y += 2)
    for (let x = 1; x < w - 1; x += 2) {
      const i = y * w + x;
      if (alpha[i] < 250) continue;
      if (
        alpha[i - 1] > 128 &&
        alpha[i + 1] > 128 &&
        alpha[i - w] > 128 &&
        alpha[i + w] > 128
      )
        continue;
      r += rgb[i * 3];
      g += rgb[i * 3 + 1];
      b += rgb[i * 3 + 2];
      n++;
    }
  return n ? [r / n, g / n, b / n] : null;
}

export async function renderListingPhoto(
  req: RenderRequest,
): Promise<RenderResult> {
  const base: Omit<RenderResult, "status"> = {
    photoId: req.photoId,
    maskQa: null,
    sceneIssues: [],
    layoutIssues: [],
    check: null,
    image: null,
    provenance: {
      segmenters: [],
      scene: null,
      disclosure: "Original photo background.",
    },
    requiresReview: true,
    authorizedActions: [],
  };
  if (req.plan.background === "keep") return { ...base, status: "not_needed" };
  if (!req.segmenters.length) return { ...base, status: "needs_segmenter" };
  if (req.plan.background === "lifestyle_scene" && !req.scene)
    return { ...base, status: "needs_scene_provider" };

  const photo = await sharp(req.photo, {
    limitInputPixels: 40_000_000,
    failOn: "error",
  })
    .rotate()
    .removeAlpha()
    .png()
    .toBuffer();
  const meta = await sharp(photo).metadata();
  const masks: SegmentResult[] = [];
  for (const s of req.segmenters) masks.push(await s.segment(photo));
  const provenanceSeg = masks.map((m) => ({
    id: m.model.id,
    sha256: m.model.sha256,
    license: m.model.license,
    seconds: m.seconds,
  }));
  const maskQa = checkMask(
    masks[0],
    { width: meta.width!, height: meta.height! },
    masks[1] ?? null,
  );
  const withMask = {
    ...base,
    maskQa,
    provenance: { ...base.provenance, segmenters: provenanceSeg },
  };
  if (maskQa.verdict === "blocked") return { ...withMask, status: "blocked" };

  let backdrop: Backdrop = { kind: "studio_white" };
  let sceneIssues: SceneIssue[] = [];
  let sceneProv: RenderResult["provenance"]["scene"] = null;
  let disclosure =
    "Background removed and replaced with plain white; product as photographed.";
  if (req.plan.background === "lifestyle_scene" && req.scene) {
    // Dry placement to learn where the product will sit, then brief the scene around that space.
    const dry = await composeOnBackdrop({
      photo,
      mask: masks[0],
      outputSize: req.plan.outputSize,
      backdrop: { kind: "studio_white" },
      format: "png",
    });
    const brief = sceneBrief(
      req.scene.presetId,
      req.plan.outputSize,
      dry.check.placed,
      req.scene.seed,
    );
    const scene = await req.scene.provider.generate(brief);
    const rgb = await sharp(photo).raw().toBuffer();
    sceneIssues = await checkScene(scene, brief, edgeColour(rgb, masks[0]));
    const m = req.scene.provider.model;
    sceneProv = {
      provider: req.scene.provider.id,
      model: m.id,
      version: m.version,
      license: m.license,
      presetId: req.scene.presetId,
      seed: req.scene.seed,
      aiGenerated: m.aiGenerated,
    };
    disclosure = m.aiGenerated
      ? `Background generated by ${m.id} ${m.version}; product as photographed.`
      : "Background is a plain studio colour sweep; product as photographed.";
    if (sceneIssues.some((i) => i.severity === "blocking"))
      return {
        ...withMask,
        sceneIssues,
        provenance: { ...withMask.provenance, scene: sceneProv, disclosure },
        status: "blocked",
      };
    backdrop = { kind: "image", bytes: scene };
  }
  const { bytes, check } = await composeOnBackdrop({
    photo,
    mask: masks[0],
    outputSize: req.plan.outputSize,
    backdrop,
    shadow: req.shadow,
    format: req.format,
  });
  const layoutIssues: RenderResult["layoutIssues"] =
    check.fill < MIN_FILL
      ? [
          {
            code: "product_small_in_frame",
            severity: "warning",
            detail: `The photo is too small to fill the frame (product fills ${Math.round(check.fill * 100)}% of the height) without enlarging it; retake closer or at full camera resolution.`,
          },
        ]
      : [];
  const clean =
    maskQa.verdict === "ready" &&
    !sceneIssues.length &&
    !layoutIssues.length &&
    !sceneProv?.aiGenerated;
  return {
    ...withMask,
    sceneIssues,
    layoutIssues,
    check,
    image: bytes,
    provenance: { ...withMask.provenance, scene: sceneProv, disclosure },
    status: clean ? "candidate_ready" : "candidate_needs_review",
  };
}

export { maskBox };
