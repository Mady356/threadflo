import sharp from "sharp";
/**
 * Photos made ready for Instagram, by Meta's rules read on 26 December 2026: JPEG only, 8 MB at most, and for a post a
 * shape between 4:5 and 1.91:1. A photo is never cropped to fit: it is set whole on a plain white ground.
 */
export type Fitted = { bytes: Buffer; wide: number; tall: number };
export type Frame = { wide: number; tall: number };
export class PhotoProblem extends Error {}
const MOST_BYTES = 8 * 1024 * 1024, WHITE = "#ffffff";
export const TALLEST = 4 / 5, WIDEST = 1.91, STORY: Frame = { wide: 1080, tall: 1920 };

/**
 * A photo as it is kept until it is posted: upright, without the place and time a phone writes inside it, and no larger
 * than Instagram can use.
 */
export async function cleanPhoto(bytes: Buffer): Promise<Fitted> {
  try {
    const { data, info } = await sharp(bytes, { limitInputPixels: 80_000_000, failOn: "error" }).rotate().resize({ width: 2160, height: 2160, fit: "inside", withoutEnlargement: true }).flatten({ background: WHITE }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
    if (Math.min(info.width, info.height) < 320) throw new PhotoProblem("This photo is too small for Instagram. Choose a larger one.");
    return { bytes: data, wide: info.width, tall: info.height };
  } catch (e) {
    throw e instanceof PhotoProblem ? e : new PhotoProblem("This photo cannot be opened. Choose a JPEG or PNG.");
  }
}
/**
 * The one shape every photo of a post is set into. Instagram cuts all photos of a post to the shape of the first, so the
 * first decides, kept within what Instagram allows.
 */
export function frameFor(first: Frame): Frame {
  const shape = Math.min(WIDEST, Math.max(TALLEST, first.wide / first.tall));
  return { wide: 1080, tall: 2 * Math.round(1080 / shape / 2) };
}
/** `ground` is the colour behind a photo that does not fill the frame: white, unless the owner's style says otherwise. */
export async function fitPhoto(bytes: Buffer, frame: Frame, ground = WHITE): Promise<Fitted> {
  const data = await sharp(bytes, { limitInputPixels: 80_000_000 }).resize({ width: frame.wide, height: frame.tall, fit: "contain", background: ground }).flatten({ background: ground }).jpeg({ quality: 88, chromaSubsampling: "4:2:0" }).toBuffer();
  if (data.length > MOST_BYTES) throw new PhotoProblem("A photo is too large for Instagram.");
  return { bytes: data, wide: frame.wide, tall: frame.tall };
}
/**
 * One still of a reel made from photos: the whole photo in the middle of a tall frame, over a soft, darker copy of itself
 * that fills the edges, or over a plain colour where the owner's style asks for one.
 */
export async function reelStill(bytes: Buffer, frame: Frame, plain?: string): Promise<Buffer> {
  if (plain) return (await fitPhoto(bytes, frame, plain)).bytes;
  const ground = await sharp(bytes).resize({ width: frame.wide, height: frame.tall, fit: "cover" }).blur(28).modulate({ brightness: 0.78 }).toBuffer();
  const whole = await sharp(bytes).resize({ width: frame.wide, height: frame.tall, fit: "inside" }).toBuffer();
  return sharp(ground).composite([{ input: whole, gravity: "centre" }]).jpeg({ quality: 90, chromaSubsampling: "4:2:0" }).toBuffer();
}
