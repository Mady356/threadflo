import sharp from "sharp";

/** Synthetic product photos generated in memory for tests: a textured product panel on a plain background. */
export async function syntheticPhoto(
  opts: {
    size?: [number, number];
    product?: [number, number, number];
    background?: [number, number, number];
    blur?: number;
    gain?: number;
    busy?: boolean;
  } = {},
) {
  const [w, h] = opts.size ?? [1200, 1200];
  const fg = opts.product ?? [200, 30, 40],
    bg = opts.background ?? [250, 250, 250],
    gain = opts.gain ?? 1;
  const data = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const inside =
        x > w * 0.25 && x < w * 0.75 && y > h * 0.25 && y < h * 0.75;
      const stripe = ((x >> 2) + (y >> 3)) % 2 === 0 ? 1 : 0.8;
      const noise =
        opts.busy && !inside
          ? ((((x / 90) | 0) * 7919 + ((y / 90) | 0) * 104729) % 97) / 97
          : 0;
      const base = inside
        ? fg.map((c) => c * stripe)
        : opts.busy
          ? bg.map((c) => c * (0.4 + 0.6 * noise))
          : bg;
      const i = (y * w + x) * 3;
      for (let c = 0; c < 3; c++)
        data[i + c] = Math.max(0, Math.min(255, Math.round(base[c] * gain)));
    }
  let img = sharp(data, { raw: { width: w, height: h, channels: 3 } });
  if (opts.blur) img = img.blur(opts.blur);
  return img.png().toBuffer();
}
