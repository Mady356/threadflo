/**
 * Name the dominant colour of a product image from sampled pixels.
 *
 * Product photos usually sit on a white or light-grey studio background, so
 * near-white pixels are ignored and the centre of the image is weighted. The
 * result is a weak signal (weight 0.35 in `extractAttributes`): it can confirm
 * a colour the text already states, and it never overrides structured data.
 */
export function nameColour(r: number, g: number, b: number): string {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.16) return "black";
  if (s < 0.15) return l > 0.85 ? "white" : "grey";
  let h = 0;
  const [R, G, B] = [r / 255, g / 255, b / 255];
  if (max === R) h = ((G - B) / d) % 6;
  else if (max === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  h = (h * 60 + 360) % 360;
  if ((h < 45 || h >= 345) && l < 0.42 && s < 0.6) return "brown";
  if (h < 15 || h >= 345) return l > 0.7 ? "pink" : "red";
  if (h < 45) return l < 0.4 ? "brown" : l > 0.75 ? "orange" : "orange";
  if (h < 68) return l < 0.35 ? "brown" : "yellow";
  if (h < 165) return "green";
  if (h < 255) return "blue";
  if (h < 290) return "purple";
  return l > 0.55 ? "pink" : "pink";
}

/** Dominant named colour from RGBA pixel data, ignoring light background pixels. */
export function dominantColour(data: ArrayLike<number>, width: number, height: number): string | null {
  const votes = new Map<string, number>();
  let counted = 0;
  for (let y = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
      if (a < 200) continue;
      if (r > 225 && g > 225 && b > 225) continue; // studio background
      const cx = Math.abs(x / width - 0.5), cy = Math.abs(y / height - 0.5);
      const w = cx < 0.25 && cy < 0.3 ? 2 : 1;
      const n = nameColour(r, g, b);
      votes.set(n, (votes.get(n) ?? 0) + w);
      counted += w;
    }
  if (counted < 50) return null;
  const [top, v] = [...votes.entries()].sort((x, y) => y[1] - x[1])[0];
  // Skin tones on worn photos read as orange/brown; only accept a clear majority.
  return v / counted >= 0.35 ? top : null;
}
