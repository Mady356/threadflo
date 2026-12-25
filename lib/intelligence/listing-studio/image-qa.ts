import type { ImageMetrics, PhotoInput } from "./types";

export type CategoryKind =
  "cap" | "saree" | "kurta" | "dupatta" | "lehenga" | "other";
export type Severity = "blocking" | "warning" | "info";
export type PhotoIssue = { code: string; severity: Severity; detail: string };
export type ImagePlan = {
  outputAspect: "1:1" | "4:5";
  outputSize: [number, number];
  /** Pad to the aspect (contain), never crop into the product. */
  fit: "contain";
  crop: "none" | "pad_to_aspect";
  background: "keep" | "studio_white" | "lifestyle_scene";
  backgroundStatus: "not_needed" | "needs_provider";
  productPixelsPreserved: true;
  retake: boolean;
};
export type PhotoQa = {
  photoId: string;
  roles: string[];
  measured: boolean;
  issues: PhotoIssue[];
  score: number | null;
  plan: ImagePlan;
};

export const QA_THRESHOLDS = {
  minShortSide: 800,
  tooSmallShortSide: 500,
  blurFloor: 40,
  softFloor: 90,
  darkLuma: 70,
  darkClipped: 0.3,
  brightLuma: 225,
  brightClipped: 0.35,
  busyBorderStdDev: 18,
  tintChroma: 12,
  colourDeltaE: 40,
} as const;

/** Category from the Threadflo record's free-text category. Lehenga before dupatta: sets often include one. */
export function categoryKind(category: string | null): CategoryKind {
  const c = (category ?? "").toLowerCase();
  if (/lehe?nga|ghagra|chaniya/.test(c)) return "lehenga";
  if (/\bsar(ee|i)s?\b/.test(c)) return "saree";
  if (/kurt(a|i)/.test(c)) return "kurta";
  if (/dupatta|stole|chunni/.test(c)) return "dupatta";
  if (/\bcaps?\b|\bhats?\b|topi|headwear/.test(c)) return "cap";
  return "other";
}

/** Required angles per category; any listed role satisfies the angle. */
export const REQUIRED_ANGLES: Record<
  CategoryKind,
  { angle: string; roles: string[] }[]
> = {
  cap: [
    { angle: "front", roles: ["front", "overview"] },
    { angle: "side", roles: ["side"] },
    { angle: "back", roles: ["back", "rear"] },
    { angle: "inside label", roles: ["label", "interior"] },
  ],
  saree: [
    { angle: "full drape", roles: ["overview", "front"] },
    { angle: "pallu", roles: ["pallu"] },
    { angle: "border close-up", roles: ["border_detail"] },
    { angle: "blouse piece", roles: ["blouse_piece"] },
  ],
  kurta: [
    { angle: "front", roles: ["front", "overview"] },
    { angle: "back", roles: ["back"] },
    { angle: "neckline close-up", roles: ["neckline_detail"] },
    {
      angle: "fabric close-up",
      roles: ["material_detail", "body_detail", "detail"],
    },
  ],
  dupatta: [
    { angle: "full spread", roles: ["overview", "front"] },
    { angle: "border close-up", roles: ["border_detail", "pallu"] },
    {
      angle: "fabric close-up",
      roles: ["material_detail", "body_detail", "detail"],
    },
  ],
  lehenga: [
    { angle: "full set", roles: ["overview", "front"] },
    { angle: "back", roles: ["back"] },
    { angle: "hem or border close-up", roles: ["hem_detail", "border_detail"] },
    { angle: "blouse", roles: ["blouse_piece", "neckline_detail"] },
  ],
  other: [
    { angle: "front", roles: ["front", "overview"] },
    { angle: "back", roles: ["back", "rear"] },
    { angle: "close-up", roles: ["detail", "material_detail", "body_detail"] },
  ],
};

const HERO_ROLES = ["front", "overview"];
/** Photos whose main colour should be the reviewed body colour. Pallu, border, labels and blouse pieces often contrast. */
const BODY_COLOUR_ROLES = new Set([
  "front",
  "overview",
  "back",
  "rear",
  "side",
  "top",
  "body_detail",
  "material_detail",
  "detail",
]);
const DETAIL_ROLES = new Set([
  "border_detail",
  "pallu",
  "neckline_detail",
  "sleeve_detail",
  "hem_detail",
  "material_detail",
  "body_detail",
  "label",
  "interior",
  "detail",
  "blouse_piece",
]);

// Reference colours for common reviewed colour names (sRGB). Unknown names abstain.
const COLOURS: Record<string, [number, number, number]> = {
  red: [200, 30, 40],
  maroon: [128, 0, 32],
  wine: [114, 47, 55],
  pink: [240, 130, 170],
  "rani pink": [225, 30, 120],
  peach: [250, 190, 160],
  orange: [240, 120, 30],
  rust: [183, 65, 14],
  mustard: [210, 170, 40],
  yellow: [245, 215, 40],
  gold: [212, 175, 55],
  green: [40, 150, 60],
  "bottle green": [0, 80, 50],
  olive: [110, 115, 40],
  mint: [170, 230, 200],
  teal: [0, 128, 128],
  turquoise: [64, 200, 200],
  blue: [40, 80, 200],
  navy: [20, 30, 90],
  indigo: [45, 50, 120],
  "sky blue": [135, 200, 235],
  purple: [110, 40, 140],
  lavender: [190, 170, 225],
  magenta: [200, 30, 150],
  brown: [120, 75, 40],
  beige: [225, 205, 170],
  cream: [245, 235, 210],
  "off white": [245, 242, 232],
  ivory: [250, 245, 230],
  white: [250, 250, 250],
  black: [20, 20, 20],
  grey: [128, 128, 128],
  gray: [128, 128, 128],
  silver: [190, 190, 195],
  charcoal: [60, 60, 65],
};

export function referenceColour(name: string | null | undefined) {
  const v = (name ?? "")
    .toLowerCase()
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!v) return null;
  const key = Object.keys(COLOURS)
    .filter((k) => new RegExp(`\\b${k}\\b`).test(v))
    .sort((a, b) => b.length - a.length)[0];
  return key ? { name: key, rgb: COLOURS[key] } : null;
}

function toLab([r, g, b]: [number, number, number]) {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047),
    y = f(R * 0.2126 + G * 0.7152 + B * 0.0722),
    z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export const deltaE = (
  a: [number, number, number],
  b: [number, number, number],
) => {
  const [p, q] = [toLab(a), toLab(b)];
  return (
    Math.round(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 10) / 10
  );
};

function issuesFor(
  m: ImageMetrics,
  reviewedColour: string | null,
  compareColour: boolean,
): PhotoIssue[] {
  const T = QA_THRESHOLDS,
    out: PhotoIssue[] = [];
  const short = Math.min(m.width, m.height),
    ratio = m.width / m.height;
  if (short < T.tooSmallShortSide)
    out.push({
      code: "too_small",
      severity: "blocking",
      detail: `Shortest side ${short}px; at least ${T.minShortSide}px is needed for zoom.`,
    });
  else if (short < T.minShortSide)
    out.push({
      code: "low_resolution",
      severity: "warning",
      detail: `Shortest side ${short}px; ${T.minShortSide}px or more is recommended.`,
    });
  if (ratio > 2 || ratio < 0.5)
    out.push({
      code: "extreme_aspect",
      severity: "warning",
      detail: `Aspect ${ratio.toFixed(2)}; padding to the output shape will leave wide margins.`,
    });
  const dark = m.meanLuma < T.darkLuma || m.darkClipped > T.darkClipped;
  if (dark)
    out.push({
      code: "underexposed",
      severity: "blocking",
      detail: `Mean brightness ${m.meanLuma}; ${Math.round(m.darkClipped * 100)}% of pixels are near black. Sharpness was not assessed.`,
    });
  else if (m.blurVariance < T.blurFloor)
    out.push({
      code: "blurred",
      severity: "blocking",
      detail: `Sharpness ${m.blurVariance} is below ${T.blurFloor}.`,
    });
  else if (m.blurVariance < T.softFloor)
    out.push({
      code: "possibly_soft",
      severity: "warning",
      detail: `Sharpness ${m.blurVariance} is below ${T.softFloor}.`,
    });
  if (m.meanLuma > T.brightLuma && m.brightClipped > T.brightClipped)
    out.push({
      code: "overexposed",
      severity: "warning",
      detail: `Mean brightness ${m.meanLuma}; ${Math.round(m.brightClipped * 100)}% of pixels are near white.`,
    });
  if (m.borderLumaStdDev > T.busyBorderStdDev)
    out.push({
      code: "busy_background",
      severity: "info",
      detail: "Background is not uniform; plan a studio white background.",
    });
  else {
    const [, a, b] = toLab(m.borderMeanRgb);
    if (Math.hypot(a, b) > T.tintChroma && toLab(m.borderMeanRgb)[0] > 60)
      out.push({
        code: "background_tint",
        severity: "warning",
        detail: "Plain background has a colour tint; white balance may be off.",
      });
  }
  const ref = compareColour ? referenceColour(reviewedColour) : null;
  if (compareColour && reviewedColour && !ref)
    out.push({
      code: "colour_reference_unknown",
      severity: "info",
      detail:
        "Reviewed colour name has no reference value; photo colour was not compared.",
    });
  if (ref) {
    const d = deltaE(m.dominantRgb, ref.rgb);
    if (d > T.colourDeltaE)
      out.push({
        code: "colour_mismatch_risk",
        severity: "blocking",
        detail: `Photo colour may not match fabric: reviewed ${ref.name}, photo differs by ΔE ${d}. Check lighting or retake.`,
      });
  }
  return out;
}

export function photoQa(
  photo: PhotoInput,
  kind: CategoryKind,
  reviewedColour: string | null,
  isHero: boolean,
): PhotoQa {
  const compare = photo.roles.some((r) => BODY_COLOUR_ROLES.has(r));
  const issues = photo.metrics
    ? issuesFor(photo.metrics, reviewedColour, compare)
    : [
        {
          code: "not_measured",
          severity: "info" as const,
          detail: "Photo was not measured; quality checks abstained.",
        },
      ];
  const detail =
    photo.roles.length > 0 && photo.roles.every((r) => DETAIL_ROLES.has(r));
  const aspect: "1:1" | "4:5" = kind === "cap" || detail ? "1:1" : "4:5";
  const size: [number, number] = aspect === "1:1" ? [2048, 2048] : [1600, 2000];
  const target = size[0] / size[1];
  const m = photo.metrics;
  const busy = issues.some(
    (i) => i.code === "busy_background" || i.code === "background_tint",
  );
  const background = isHero || busy ? "studio_white" : "keep";
  const blocking = issues.filter((i) => i.severity === "blocking");
  const score =
    m && !blocking.length
      ? Math.round(
          Math.min(m.width, m.height) / 100 +
            Math.min(m.blurVariance, 400) / 40 -
            issues.length * 2,
        )
      : null;
  return {
    photoId: photo.id,
    roles: photo.roles,
    measured: Boolean(m),
    issues,
    score,
    plan: {
      outputAspect: aspect,
      outputSize: size,
      fit: "contain",
      crop:
        m && Math.abs(m.width / m.height - target) / target <= 0.03
          ? "none"
          : "pad_to_aspect",
      background,
      backgroundStatus: background === "keep" ? "not_needed" : "needs_provider",
      productPixelsPreserved: true,
      retake: blocking.length > 0,
    },
  };
}

/** Hero: the marked main photo when it has no blocking issue, else the best-scoring front/overview, else none. */
export function chooseHero(
  photos: PhotoInput[],
  kind: CategoryKind,
  colourOf: (photo: PhotoInput) => string | null = () => null,
) {
  const qa = new Map(
    photos.map((p) => [p.id, photoQa(p, kind, colourOf(p), false)]),
  );
  const ok = (p: PhotoInput) =>
    !qa.get(p.id)!.issues.some((i) => i.severity === "blocking");
  const main = photos.find((p) => p.main);
  if (main && ok(main) && main.roles.some((r) => HERO_ROLES.includes(r)))
    return { photoId: main.id, reason: "marked_main_photo" };
  const candidates = photos
    .filter((p) => ok(p) && p.roles.some((r) => HERO_ROLES.includes(r)))
    .sort(
      (a, b) =>
        (qa.get(b.id)!.score ?? -1) - (qa.get(a.id)!.score ?? -1) ||
        a.id.localeCompare(b.id),
    );
  if (candidates[0])
    return {
      photoId: candidates[0].id,
      reason: main ? "main_photo_failed_checks" : "best_front_or_overview",
    };
  return {
    photoId: null,
    reason: photos.length ? "no_front_or_overview_passing_checks" : "no_photos",
  };
}

export function missingAngles(photos: PhotoInput[], kind: CategoryKind) {
  const roles = new Set(photos.flatMap((p) => p.roles));
  return REQUIRED_ANGLES[kind]
    .filter((a) => !a.roles.some((r) => roles.has(r)))
    .map((a) => a.angle);
}
