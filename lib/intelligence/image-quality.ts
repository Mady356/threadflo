import sharp from "sharp";

const BLUR_FLOOR = 12;

/** Rotate from EXIF and refuse a photograph that is too soft to read. PDFs are not rasterized here. */
export async function prepareInvoiceImage(buffer: Buffer, mime: string) {
  if (mime === "application/pdf") return { buffer, mime, issues: [] as string[], unreadable: false };
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) return { buffer, mime, issues: ["unsupported"], unreadable: true };
  const oriented = sharp(buffer).rotate();
  const grey = await oriented.clone().greyscale().resize({ width: 256, withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const pixels = grey.data;
  let sum = 0;
  let sumSq = 0;
  const width = grey.info.width;
  for (let y = 1; y < grey.info.height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const center = pixels[y * width + x];
      const lap = pixels[(y - 1) * width + x] + pixels[(y + 1) * width + x] + pixels[y * width + x - 1] + pixels[y * width + x + 1] - 4 * center;
      sum += lap;
      sumSq += lap * lap;
    }
  }
  const count = Math.max(1, (grey.info.height - 2) * (width - 2));
  const variance = sumSq / count - (sum / count) ** 2;
  const issues = variance < BLUR_FLOOR ? ["blur"] : [];
  return { buffer: await oriented.toBuffer(), mime, issues, unreadable: issues.includes("blur"), blurVariance: variance };
}
