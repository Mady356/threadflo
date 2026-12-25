/**
 * Checks on a cut-out mask before anything is composited. Pure and deterministic.
 *
 * Salient-object models cut a clean studio photo well but fail quietly on shop-floor photos (racks, hands,
 * other garments, people): the mask goes ghostly (large semi-transparent areas), picks up a hand or a second
 * garment, or the two models disagree. These checks turn those failures into blocking or review findings.
 * Nothing here edits the mask; specks far smaller than any garment are counted, not removed.
 */

export type Mask = { width: number; height: number; alpha: Uint8Array };
export type MaskIssue = {
  code:
    | "mask_size_mismatch"
    | "subject_not_found"
    | "mask_whole_frame"
    | "mask_ghosted"
    | "soft_edges"
    | "subject_cropped_by_frame"
    | "mask_fragmented"
    | "models_disagree";
  severity: "blocking" | "warning";
  detail: string;
};
export type MaskQa = {
  verdict: "ready" | "review" | "blocked";
  issues: MaskIssue[];
  metrics: {
    coverage: number;
    softShare: number;
    framedEdges: ("top" | "bottom" | "left" | "right")[];
    components: number;
    secondComponentShare: number;
    specksDropped: number;
    agreementIoU: number | null;
  };
};

/** Calibrated on the repo's sample garment photos (19 Dec 2026); recalibrate on real Palitu photos. */
export const MASK_THRESHOLDS = {
  minCoverage: 0.03,
  maxCoverage: 0.97,
  /** Share of the subject's pixels that are semi-transparent (alpha 32–223). */
  ghostedSoftShare: 0.35,
  softEdgeShare: 0.12,
  /** Share of a frame edge covered by the subject. */
  frameEdgeShare: 0.04,
  /** A second blob at least this share of the largest one is a second object (hand, hanger, other garment). */
  secondComponentShare: 0.08,
  speckShareOfImage: 0.0005,
  minAgreementIoU: 0.85,
  /** Below this the models cut out different things; at least one is badly wrong and we cannot tell which. */
  blockAgreementIoU: 0.5,
} as const;

const SOLID = 128;
const GRID = 256;

export function maskIoU(a: Mask, b: Mask): number {
  if (a.width !== b.width || a.height !== b.height) return 0;
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.alpha.length; i++) {
    const x = a.alpha[i] >= SOLID;
    const y = b.alpha[i] >= SOLID;
    if (x && y) inter++;
    if (x || y) union++;
  }
  return union ? inter / union : 1;
}

/** Connected components (4-neighbour) on a downsampled grid; returns areas, largest first, in grid cells. */
function components(m: Mask) {
  const gw = Math.min(GRID, m.width);
  const gh = Math.min(GRID, m.height);
  const grid = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const sx = Math.min(m.width - 1, Math.floor(((x + 0.5) * m.width) / gw));
      const sy = Math.min(
        m.height - 1,
        Math.floor(((y + 0.5) * m.height) / gh),
      );
      grid[y * gw + x] = m.alpha[sy * m.width + sx] >= SOLID ? 1 : 0;
    }
  const label = new Int32Array(gw * gh);
  const areas: number[] = [];
  const stack: number[] = [];
  for (let i = 0; i < grid.length; i++) {
    if (!grid[i] || label[i]) continue;
    const id = areas.length + 1;
    let area = 0;
    label[i] = id;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      area++;
      const px = p % gw;
      const py = (p - px) / gw;
      for (const [nx, ny] of [
        [px - 1, py],
        [px + 1, py],
        [px, py - 1],
        [px, py + 1],
      ]) {
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const q = ny * gw + nx;
        if (grid[q] && !label[q]) {
          label[q] = id;
          stack.push(q);
        }
      }
    }
    areas.push(area);
  }
  return { areas: areas.sort((a, b) => b - a), cells: gw * gh };
}

export function checkMask(
  mask: Mask,
  photo: { width: number; height: number },
  second?: Mask | null,
): MaskQa {
  const issues: MaskIssue[] = [];
  const empty: MaskQa["metrics"] = {
    coverage: 0,
    softShare: 0,
    framedEdges: [],
    components: 0,
    secondComponentShare: 0,
    specksDropped: 0,
    agreementIoU: null,
  };
  if (
    mask.width !== photo.width ||
    mask.height !== photo.height ||
    mask.alpha.length !== photo.width * photo.height
  )
    return {
      verdict: "blocked",
      issues: [
        {
          code: "mask_size_mismatch",
          severity: "blocking",
          detail:
            "Mask size differs from the photo; it was not made from this photo.",
        },
      ],
      metrics: empty,
    };

  const t = MASK_THRESHOLDS;
  const { width: w, height: h, alpha } = mask;
  let solid = 0;
  let soft = 0;
  let any = 0;
  for (const a of alpha) {
    if (a >= SOLID) solid++;
    if (a >= 32) any++;
    if (a >= 32 && a < 224) soft++;
  }
  const coverage = solid / alpha.length;
  const softShare = any ? soft / any : 0;
  const edgeShare = (count: number, len: number) => count / len;
  const row = (y: number) => {
    let c = 0;
    for (let x = 0; x < w; x++) if (alpha[y * w + x] >= SOLID) c++;
    return c;
  };
  const col = (x: number) => {
    let c = 0;
    for (let y = 0; y < h; y++) if (alpha[y * w + x] >= SOLID) c++;
    return c;
  };
  const framedEdges = (
    [
      ["top", edgeShare(row(0), w)],
      ["bottom", edgeShare(row(h - 1), w)],
      ["left", edgeShare(col(0), h)],
      ["right", edgeShare(col(w - 1), h)],
    ] as const
  )
    .filter(([, share]) => share > t.frameEdgeShare)
    .map(([edge]) => edge);
  const { areas, cells } = components(mask);
  const specks = areas.filter((a) => a / cells < t.speckShareOfImage);
  const real = areas.filter((a) => a / cells >= t.speckShareOfImage);
  const secondShare = real.length > 1 ? real[1] / real[0] : 0;
  const agreementIoU = second ? maskIoU(mask, second) : null;

  if (coverage < t.minCoverage)
    issues.push({
      code: "subject_not_found",
      severity: "blocking",
      detail: "The model found almost no product in this photo.",
    });
  else if (coverage > t.maxCoverage)
    issues.push({
      code: "mask_whole_frame",
      severity: "blocking",
      detail:
        "The mask covers the whole frame; the model did not separate product from background.",
    });
  if (softShare > t.ghostedSoftShare)
    issues.push({
      code: "mask_ghosted",
      severity: "blocking",
      detail:
        "Much of the cut-out is semi-transparent; the model was unsure. Retake on a plain background.",
    });
  else if (softShare > t.softEdgeShare)
    issues.push({
      code: "soft_edges",
      severity: "warning",
      detail:
        "Edges are semi-transparent (sheer fabric, fringe or blur). Check dupatta, net and tassel edges.",
    });
  if (framedEdges.length)
    issues.push({
      code: "subject_cropped_by_frame",
      severity: "warning",
      detail: `The product runs off the photo at the ${framedEdges.join(", ")} edge; the cut-out will be cut there too.`,
    });
  if (secondShare >= t.secondComponentShare)
    issues.push({
      code: "mask_fragmented",
      severity: "warning",
      detail:
        "The cut-out has a second large piece (a hand, hanger, mannequin or another garment?).",
    });
  if (agreementIoU !== null && agreementIoU < t.minAgreementIoU)
    issues.push({
      code: "models_disagree",
      severity: agreementIoU < t.blockAgreementIoU ? "blocking" : "warning",
      detail: `The two cut-out models disagree (overlap ${Math.round(agreementIoU * 100)}%); check the edges.`,
    });

  return {
    verdict: issues.some((i) => i.severity === "blocking")
      ? "blocked"
      : issues.length
        ? "review"
        : "ready",
    issues,
    metrics: {
      coverage: round(coverage),
      softShare: round(softShare),
      framedEdges,
      components: real.length,
      secondComponentShare: round(secondShare),
      specksDropped: specks.length,
      agreementIoU: agreementIoU === null ? null : round(agreementIoU),
    },
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;
