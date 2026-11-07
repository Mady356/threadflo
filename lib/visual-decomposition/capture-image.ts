import sharp from 'sharp';
import { CAPTURE_IMAGE_RECIPE, hashImage } from './feature-cache';

export async function prepareCaptureImage(original: Buffer, expectedSha256?: string) {
  const start = performance.now(), originalSha256 = hashImage(original);
  if (expectedSha256 && expectedSha256 !== originalSha256) throw Error('sources_changed');
  const input = sharp(original, { limitInputPixels: 60_000_000, failOn: 'error' });
  const metadata = await input.metadata();
  const bytes = await input.rotate().flatten({ background: 'white' }).toColourspace('srgb').jpeg({ quality: 94 }).toBuffer();
  return { bytes, source: { originalSha256, preprocessing: CAPTURE_IMAGE_RECIPE,
    normalizeMs: performance.now() - start, alphaComposited: Boolean(metadata.hasAlpha) } };
}
