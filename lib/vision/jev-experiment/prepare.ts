import sharp, { type Metadata } from "sharp";

const MIN_SIDE = 280;
const MAX_SIDE = 1568;
const MIN_PIXELS = 280 * 280;
const MAX_PIXELS = 1568 * 1568;
const MAX_BYTES = 16 * 1024 * 1024;

export type PreparedImage = { bytes: Buffer; format: "jpg" | "png"; width: number; height: number };

/** Rotate pixels upright and fit TypeSafe still-image limits. The API does not apply EXIF. */
export async function prepareImage(input: Buffer): Promise<PreparedImage> {
  if (input.byteLength > MAX_BYTES) throw new ImageConstraintError("Image file exceeds 16 MiB.");
  let meta: Metadata;
  try {
    meta = await sharp(input, { failOn: "error" }).metadata();
  } catch {
    throw new ImageConstraintError("Image is not a readable PNG or JPEG.");
  }
  if (meta.format !== "jpeg" && meta.format !== "png") throw new ImageConstraintError("Only still PNG or JPEG images are accepted.");
  if ((meta.pages ?? 1) > 1) throw new ImageConstraintError("Animated images are rejected.");
  let width = meta.autoOrient?.width ?? meta.width ?? 0;
  let height = meta.autoOrient?.height ?? meta.height ?? 0;
  if (!width || !height) throw new ImageConstraintError("Image has no pixel size.");
  const pipeline = sharp(input, { failOn: "error" }).rotate();
  const longest = Math.max(width, height);
  if (longest > MAX_SIDE) {
    const scale = MAX_SIDE / longest;
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    pipeline.resize(width, height, { fit: "fill" });
  }
  if (width < MIN_SIDE || height < MIN_SIDE || width * height < MIN_PIXELS) {
    const padWidth = Math.max(width, MIN_SIDE);
    const padHeight = Math.max(height, MIN_SIDE);
    pipeline.resize(padWidth, padHeight, { fit: "contain", background: { r: 255, g: 255, b: 255 } });
    width = padWidth;
    height = padHeight;
  }
  if (width * height > MAX_PIXELS) throw new ImageConstraintError("Image area exceeds the provider limit.");
  const bytes = await pipeline.jpeg({ quality: 90, mozjpeg: false }).toBuffer();
  const out = await sharp(bytes).metadata();
  if (!out.width || !out.height || out.width < MIN_SIDE || out.height < MIN_SIDE || out.width > MAX_SIDE || out.height > MAX_SIDE) {
    throw new ImageConstraintError("Prepared image is outside the provider size limits.");
  }
  return { bytes, format: "jpg", width: out.width, height: out.height };
}

export class ImageConstraintError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageConstraintError";
  }
}
