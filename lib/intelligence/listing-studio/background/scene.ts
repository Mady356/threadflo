/**
 * Lifestyle scenes. A scene model only ever paints the *background*: it gets a fixed, reviewed preset and the
 * empty space where the product will stand, never the product photo, product facts or any merchant text.
 * The photographed product is then laid on top by composeOnBackdrop(), so garment colour, weave and
 * embroidery cannot be altered by the model. Every scene result is marked AI-generated and needs staff review.
 */
import sharp from "sharp";

export type ScenePreset = {
  id: string;
  label: string;
  /** Fixed prompt; no placeholders for merchant or product text (prompt-injection safe by construction). */
  prompt: string;
  negativePrompt: string;
  /** Used by the procedural (non-AI) provider and as a palette hint. */
  palette: { top: [number, number, number]; floor: [number, number, number] };
  categories: ("kurta" | "saree" | "dupatta" | "lehenga" | "cap" | "other")[];
};

const NO_SUBJECT =
  "people, person, mannequin, hands, clothing, garment, fabric draped, text, watermark, logo, signage";

/** Starting set. The owner adds or edits presets; the engine never builds a prompt from anything else. */
export const SCENE_PRESETS: ScenePreset[] = [
  {
    id: "warm_neutral_wall",
    label: "Warm neutral wall",
    prompt:
      "empty interior corner, warm off-white limewash wall, light oak floor, soft daylight from the left, product photography backdrop, shallow depth of field, nothing in the centre",
    negativePrompt: NO_SUBJECT,
    palette: { top: [236, 228, 216], floor: [205, 186, 160] },
    categories: ["kurta", "lehenga", "saree", "dupatta", "other"],
  },
  {
    id: "festive_drawing_room",
    label: "Festive drawing room",
    prompt:
      "empty Indian drawing room, carved wooden jharokha in soft focus far behind, brass diya glow, marigold garland on a side table at the edge, warm evening light, clear empty space in the centre",
    negativePrompt: NO_SUBJECT,
    palette: { top: [120, 64, 40], floor: [168, 112, 70] },
    categories: ["kurta", "lehenga", "saree", "dupatta"],
  },
  {
    id: "marble_courtyard",
    label: "Marble courtyard",
    prompt:
      "empty sunlit courtyard, white marble floor, sandstone arches softly out of focus, potted plants at the edges, bright morning light, clear empty space in the centre",
    negativePrompt: NO_SUBJECT,
    palette: { top: [222, 204, 176], floor: [238, 236, 232] },
    categories: ["kurta", "lehenga", "saree", "dupatta", "other"],
  },
  {
    id: "studio_paper_sweep",
    label: "Coloured paper sweep",
    prompt:
      "seamless studio paper sweep in muted sage, soft even light, subtle floor gradient, empty",
    negativePrompt: NO_SUBJECT,
    palette: { top: [196, 206, 190], floor: [176, 188, 168] },
    categories: ["kurta", "lehenga", "saree", "dupatta", "cap", "other"],
  },
];

export type SceneBrief = {
  presetId: string;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  /** Where the product will be placed; the scene should keep this area calm. */
  productBox: { left: number; top: number; width: number; height: number };
  seed: number;
};

export interface SceneProvider {
  readonly id: string;
  readonly model: {
    id: string;
    version: string;
    license: string;
    aiGenerated: boolean;
  };
  generate(brief: SceneBrief): Promise<Buffer>;
}

export function sceneBrief(
  presetId: string,
  size: [number, number],
  productBox: SceneBrief["productBox"],
  seed: number,
  presets: ScenePreset[] = SCENE_PRESETS,
): SceneBrief {
  const preset = presets.find((p) => p.id === presetId);
  if (!preset) throw new Error(`unknown_scene_preset:${presetId}`);
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error("invalid_seed");
  return {
    presetId,
    prompt: preset.prompt,
    negativePrompt: preset.negativePrompt,
    width: size[0],
    height: size[1],
    productBox,
    seed,
  };
}

/**
 * Non-AI scene: a soft wall-to-floor gradient in the preset's palette. Deterministic, free, instant; useful as
 * a "coloured studio" look today and as the test double for AI providers.
 */
export class ProceduralSceneProvider implements SceneProvider {
  readonly id = "procedural";
  readonly model = {
    id: "threadflo-procedural-sweep",
    version: "1",
    license: "Threadflo",
    aiGenerated: false,
  };
  constructor(private readonly presets: ScenePreset[] = SCENE_PRESETS) {}
  async generate(b: SceneBrief) {
    const p = this.presets.find((x) => x.id === b.presetId)!.palette;
    const horizon = Math.min(
      b.height - 1,
      Math.round(b.productBox.top + b.productBox.height * 0.82),
    );
    const out = Buffer.alloc(b.width * b.height * 3);
    for (let y = 0; y < b.height; y++) {
      const t =
        y < horizon
          ? 0
          : Math.min(
              1,
              (y - horizon) / Math.max(1, (b.height - horizon) * 0.35),
            );
      const shade = 1 - 0.06 * (y / b.height);
      for (let x = 0; x < b.width; x++) {
        const v = 1 - 0.05 * Math.abs(x / b.width - 0.5);
        const i = (y * b.width + x) * 3;
        for (let c = 0; c < 3; c++)
          out[i + c] = Math.round(
            (p.top[c] * (1 - t) + p.floor[c] * t) * shade * v,
          );
      }
    }
    return sharp(out, {
      raw: { width: b.width, height: b.height, channels: 3 },
    })
      .blur(2)
      .png()
      .toBuffer();
  }
}

export type SceneIssue = {
  code:
    | "scene_wrong_size"
    | "scene_blank"
    | "scene_busy_behind_product"
    | "low_contrast_with_product";
  severity: "blocking" | "warning";
  detail: string;
};

export const SCENE_THRESHOLDS = {
  blankLumaStdDev: 1.5,
  busyLaplacian: 140,
  minEdgeContrast: 18,
} as const;

/**
 * Checks a generated scene before the product is placed on it. `productEdge` is the mean RGB of the product's
 * outer rim (from the cut-out), used to make sure the garment will not melt into the background.
 */
export async function checkScene(
  scene: Buffer,
  brief: SceneBrief,
  productEdge: [number, number, number] | null,
): Promise<SceneIssue[]> {
  const issues: SceneIssue[] = [];
  const meta = await sharp(scene).metadata();
  if (meta.width !== brief.width || meta.height !== brief.height)
    issues.push({
      code: "scene_wrong_size",
      severity: "warning",
      detail: `Scene is ${meta.width}×${meta.height}, expected ${brief.width}×${brief.height}; it will be resized.`,
    });
  const grey = await sharp(scene)
    .resize(brief.width, brief.height, { fit: "cover" })
    .greyscale()
    .raw()
    .toBuffer();
  let sum = 0;
  let sq = 0;
  for (const v of grey) {
    sum += v;
    sq += v * v;
  }
  const mean = sum / grey.length;
  if (
    Math.sqrt(sq / grey.length - mean * mean) < SCENE_THRESHOLDS.blankLumaStdDev
  )
    issues.push({
      code: "scene_blank",
      severity: "blocking",
      detail: "The scene came back blank or flat.",
    });
  const b = brief.productBox;
  let lap = 0;
  let n = 0;
  for (
    let y = Math.max(1, b.top);
    y < Math.min(brief.height - 1, b.top + b.height);
    y += 2
  )
    for (
      let x = Math.max(1, b.left);
      x < Math.min(brief.width - 1, b.left + b.width);
      x += 2
    ) {
      const i = y * brief.width + x;
      const l =
        4 * grey[i] -
        grey[i - 1] -
        grey[i + 1] -
        grey[i - brief.width] -
        grey[i + brief.width];
      lap += l * l;
      n++;
    }
  if (n && lap / n > SCENE_THRESHOLDS.busyLaplacian)
    issues.push({
      code: "scene_busy_behind_product",
      severity: "warning",
      detail:
        "The scene has detail (objects or text?) right behind the product.",
    });
  if (productEdge) {
    const ring = await sharp(scene)
      .resize(brief.width, brief.height, { fit: "cover" })
      .extract({
        left: Math.max(0, b.left - 8),
        top: Math.max(0, b.top),
        width: Math.min(brief.width - Math.max(0, b.left - 8), b.width + 16),
        height: Math.min(brief.height - b.top, b.height),
      })
      .stats();
    const bg = ring.channels.slice(0, 3).map((c) => c.mean);
    const d = Math.hypot(
      bg[0] - productEdge[0],
      bg[1] - productEdge[1],
      bg[2] - productEdge[2],
    );
    if (d < SCENE_THRESHOLDS.minEdgeContrast)
      issues.push({
        code: "low_contrast_with_product",
        severity: "warning",
        detail:
          "The scene is close in colour to the product's edges; the garment may blend in.",
      });
  }
  return issues;
}
