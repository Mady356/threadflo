/** Lightweight on-device photo guidance. Not a trained quality/garment classifier.
 * Never transmits a frame or derives a catalog attribute. Thresholds are
 * conservative and must be calibrated on real devices before quality claims. */
export type PhotoPurpose = "overview" | "detail";
export type QualityResult = {
  level: "tip" | "neutral";
  message: string;
  reason: "low_light" | "glare" | "low_resolution" | "none";
  meanLuma: number;
  clippedHighlights: number;
  deepShadows: number;
};
export type PixelSource = Pick<ImageData, "data" | "width" | "height">;

export function assessProductPhotoPixels(
  image: PixelSource,
  purpose: PhotoPurpose,
  sourceWidth = image.width,
  sourceHeight = image.height,
): QualityResult {
  const { data, width, height } = image;
  if (!width || !height || data.length < width * height * 4) {
    return { level: "neutral", message: "Check that the design is visible.", reason: "none", meanLuma: 0, clippedHighlights: 0, deepShadows: 0 };
  }
  const stride = Math.max(1, Math.floor(Math.sqrt((width * height) / 12000)));
  let count = 0, total = 0, highlights = 0, shadows = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const p = (y * width + x) * 4;
      if (data[p + 3] < 200) continue;
      const luma = .2126 * data[p] + .7152 * data[p + 1] + .0722 * data[p + 2];
      total += luma;
      count++;
      if (luma > 246) highlights++;
      if (luma < 35) shadows++;
    }
  }
  const meanLuma = count ? total / count : 0;
  const clippedHighlights = count ? highlights / count : 0;
  const deepShadows = count ? shadows / count : 0;
  const result = (reason: QualityResult["reason"], message: string): QualityResult => ({
    level: reason === "none" ? "neutral" : "tip", message, reason,
    meanLuma, clippedHighlights, deepShadows,
  });
  if (meanLuma < 58 || deepShadows > .63)
    return result("low_light", "Try a brighter spot to show the detail.");
  if (clippedHighlights > .22)
    return result("glare", "Bright areas may hide detail. Change the angle slightly.");
  if (purpose === "detail" && Math.min(sourceWidth, sourceHeight) < 700)
    return result("low_resolution", "For fine motifs, use a closer, higher-resolution photo.");
  return result("none", purpose === "detail"
    ? "Keep one motif and nearby repeats clearly in view."
    : "Keep the product in view and hold the phone steady.");
}
