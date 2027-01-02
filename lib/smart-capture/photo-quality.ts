export type CapturePurpose = "overview" | "design_detail";
export type PhotoIssue = "low_light" | "glare" | "blur" | "resolution" | null;
export type PhotoQuality = {
  version: "device-photo-quality-v1";
  width: number;
  height: number;
  overview_adequacy: "no_warning" | "warning";
  design_detail_adequacy: "no_warning" | "warning";
  issue: PhotoIssue;
  darkFraction: number;
  clippedFraction: number;
  sharpness: number;
  textureAssessable: boolean;
};
export const PRODUCT_PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";
/**
 * What Purchase asks the phone's camera for, the same as the invoice scanner. Asked for no size, browsers give 640 x 480,
 * too small for zari or fine embroidery. 4:3 keeps the whole picture on the screen, and staff keep exactly what they see.
 */
export const ITEM_CAMERA_SIZE = {
  width: { ideal: 2560 },
  height: { ideal: 1920 },
};
export function validatePhoto(file: File) {
  if (
    !PRODUCT_PHOTO_ACCEPT.split(",").includes(file.type) ||
    file.size > 25 * 1024 * 1024 ||
    !file.size
  )
    throw Error("Choose a JPG, PNG or WebP photo up to 25 MB.");
}
/** Small diagnostic pixels only. Native dimensions always come from the source. No semantic inference. */
export function analyzePixels(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  width: number,
  height: number,
  purpose: CapturePurpose,
): PhotoQuality {
  const n = w * h;
  const luma = new Float32Array(n);
  let dark = 0,
    clipped = 0,
    sum = 0,
    sum2 = 0;
  for (let i = 0; i < n; i++) {
    const j = i * 4,
      y = 0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2];
    luma[i] = y;
    sum += y;
    sum2 += y * y;
    if (y < 40) dark++;
    if (data[j] > 248 && data[j + 1] > 248 && data[j + 2] > 248) clipped++;
  }
  let energy = 0,
    edges = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap =
        4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - w] - luma[i + w];
      energy += lap * lap;
      if (
        Math.abs(luma[i + 1] - luma[i - 1]) +
          Math.abs(luma[i + w] - luma[i - w]) >
        30
      )
        edges++;
    }
  const sharpness = energy / Math.max(1, (w - 2) * (h - 2));
  // Smooth fabrics have too little edge evidence for a defensible blur claim.
  const textureAssessable =
    edges / n > 0.035 && Math.sqrt(Math.max(0, sum2 / n - (sum / n) ** 2)) > 20;
  const common: PhotoIssue =
    dark / n > 0.55
      ? "low_light"
      : clipped / n > 0.22
        ? "glare"
        : textureAssessable && sharpness < 35
          ? "blur"
          : null;
  const lowOverview = Math.min(width, height) < 480,
    lowDetail = Math.min(width, height) < 1200;
  return {
    version: "device-photo-quality-v1",
    width,
    height,
    overview_adequacy: common || lowOverview ? "warning" : "no_warning",
    design_detail_adequacy: common || lowDetail ? "warning" : "no_warning",
    issue:
      common ||
      ((purpose === "design_detail" ? lowDetail : lowOverview)
        ? "resolution"
        : null),
    darkFraction: dark / n,
    clippedFraction: clipped / n,
    sharpness,
    textureAssessable,
  };
}
export function qualityHint(issue: PhotoIssue, review = false) {
  if (issue === "low_light")
    return review ? "Some areas are too dark" : "Try a brighter spot.";
  if (issue === "glare")
    return review
      ? "Bright areas may hide detail"
      : "Too much glare. Change the angle slightly.";
  if (issue === "blur")
    return review ? "Photo may be blurry" : "Hold steady and check focus.";
  if (issue === "resolution")
    return "For fine motifs, move closer or use the device camera.";
  return review
    ? "No lighting or sharpness warning detected"
    : "Keep the textile in frame. Completeness is not automatically checked.";
}
export function stableHint(
  previous: { candidate: PhotoIssue; count: number; shown: PhotoIssue },
  next: PhotoIssue,
) {
  const count = previous.candidate === next ? previous.count + 1 : 1;
  return { candidate: next, count, shown: count >= 3 ? next : previous.shown };
}
export async function inspectPhoto(file: File, purpose: CapturePurpose) {
  validatePhoto(file);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => {
      throw Error("This image could not be decoded. Choose another photo.");
    });
    if (!image.naturalWidth || !image.naturalHeight)
      throw Error("Image dimensions unavailable.");
    const canvas = document.createElement("canvas");
    const ratio = Math.min(
      1,
      256 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw Error("Photo preview unavailable.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return analyzePixels(
      ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      canvas.width,
      canvas.height,
      image.naturalWidth,
      image.naturalHeight,
      purpose,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** Future worker feedback is optional and evidence-backed; absence is not failure. */
export type DesignCaptureFeedback = {
  analysisId: string;
  status: "completed";
  motifQuality: "insufficient_detail" | "usable" | "unknown";
};
export function detailFeedbackHint(feedback?: DesignCaptureFeedback) {
  return feedback?.status === "completed" &&
    feedback.analysisId &&
    feedback.motifQuality === "insufficient_detail"
    ? "A closer design photograph may help identify the motif."
    : null;
}
