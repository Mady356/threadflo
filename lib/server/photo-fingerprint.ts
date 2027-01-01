import sharp from "sharp";
import { fingerprintSetting } from "@/lib/photo-search/release";
/**
 * A picture's fingerprint: a list of numbers that comes out close for two pictures that look alike. A provider's model makes
 * it, so the photo leaves our servers to be read, as bills and item photos already do. THREADFLO_PHOTO_FINGERPRINT chooses:
 *   unset or blank   none, and Find from a photo is off for everyone
 *   gemini           Google's gemini-embedding-2, with GEMINI_API_KEY
 *   voyage           Voyage's voyage-multimodal-3.5, with VOYAGE_API_KEY
 *   sample           no provider: a small sum worked out here, for trying the screens and for the checks. Never in production.
 * Both providers are written from their documentation, read on 1 January 2027, and have not yet been tried against the real
 * service. Which model finds Indian clothes best is not known: `npm run photos:alike` measures one on a folder of photos.
 */
export type Fingerprinter = {
  /** Kept with every fingerprint, so one model's numbers are never compared with another's. Change it when the model, its size or the way a photo is prepared changes. */
  model: string;
  make: (jpeg: Buffer, signal?: AbortSignal) => Promise<number[]>;
};
type Env = Record<string, string | undefined>;
const WAIT = 20_000, limit = (signal?: AbortSignal) => AbortSignal.any([AbortSignal.timeout(WAIT), ...(signal ? [signal] : [])]);

/** Numbers a database can compare: all of them real, the right count, and scaled to length 1. */
export function unit(values: unknown, size?: number): number[] {
  if (!Array.isArray(values) || values.length < 8 || values.length > 4096 || (size && values.length !== size) || values.some((v) => typeof v !== "number" || !Number.isFinite(v))) throw new Error("The fingerprint provider gave an unusable answer");
  const length = Math.hypot(...(values as number[])); if (!(length > 0)) throw new Error("The fingerprint provider gave an empty answer");
  return (values as number[]).map((v) => v / length);
}
/** How the database reads a fingerprint. */
export const vectorText = (values: number[]) => `[${values.map((v) => Number(v.toFixed(6))).join(",")}]`;

async function answer(response: Response): Promise<any> {
  // The provider's own words can hold part of what was sent, so only the number is kept.
  if (!response.ok) throw new Error(`The fingerprint provider answered ${response.status}`);
  return response.json();
}
const gemini = (key: string, transport: typeof fetch): Fingerprinter => ({
  model: "gemini-embedding-2/768/p1",
  make: async (jpeg, signal) => {
    const body = await answer(await transport("https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:embedContent", {
      method: "POST", signal: limit(signal), headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ content: { parts: [{ inline_data: { mime_type: "image/jpeg", data: jpeg.toString("base64") } }] }, output_dimensionality: 768 }),
    }));
    return unit(body?.embedding?.values ?? body?.embeddings?.[0]?.values, 768);
  },
});
const voyage = (key: string, transport: typeof fetch): Fingerprinter => ({
  model: "voyage-multimodal-3.5/1024/p1",
  make: async (jpeg, signal) => {
    const body = await answer(await transport("https://api.voyageai.com/v1/multimodalembeddings", {
      method: "POST", signal: limit(signal), headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "voyage-multimodal-3.5", inputs: [{ content: [{ type: "image_base64", image_base64: `data:image/jpeg;base64,${jpeg.toString("base64")}` }] }] }),
    }));
    return unit(body?.data?.[0]?.embedding, 1024);
  },
});
/**
 * No model at all: where the light and dark sit on an 8 by 8 grid, and the colour of each quarter. Two photos of the same
 * stripes come out close, more so in the same colour. It knows nothing about clothes, so it is only for the checks and for
 * looking at the screens with made-up photos.
 */
export const SAMPLE: Fingerprinter = {
  model: "sample/76/p1",
  make: async (jpeg) => {
    const grid = async (side: number) => (await sharp(jpeg).resize(side, side, { fit: "fill" }).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true })).data;
    const [fine, coarse] = await Promise.all([grid(8), grid(2)]), light = (px: Buffer, i: number) => (px[i * 3] + px[i * 3 + 1] + px[i * 3 + 2]) / 765;
    const lights = Array.from({ length: 64 }, (_, i) => light(fine, i)), mean = lights.reduce((sum, v) => sum + v, 0) / 64;
    const colours = Array.from({ length: 4 }, (_, i) => [0, 1, 2].map((c) => 2 * (coarse[i * 3 + c] / 255 - light(coarse, i)))).flat();
    const values = [...lights.map((v) => v - mean), ...colours];
    // A flat grey picture has nothing to tell apart. It still needs an answer a database can compare.
    return values.some((v) => Math.abs(v) > 1e-6) ? unit(values, 76) : unit(Array.from({ length: 76 }, () => 1), 76);
  },
};

export function fingerprinter(env: Env = process.env, transport: typeof fetch = fetch): Fingerprinter | null {
  const which = fingerprintSetting(env), key = (name: string) => (env[name] || "").trim();
  return which === "gemini" ? gemini(key("GEMINI_API_KEY"), transport) : which === "voyage" ? voyage(key("VOYAGE_API_KEY"), transport) : which === "sample" ? SAMPLE : null;
}

export class NotAPhoto extends Error {}
/**
 * The photo as the model gets it: upright, no larger than 768 px, with nothing a phone wrote into it. And the same photo
 * with its colour taken out, so a design can be found whatever colour it comes in.
 */
export async function photoForPrint(bytes: Buffer): Promise<{ colour: Buffer; grey: Buffer }> {
  try {
    const upright = sharp(bytes, { limitInputPixels: 80_000_000 }).rotate().resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" });
    const [colour, grey] = await Promise.all([upright.clone().jpeg({ quality: 85 }).toBuffer(), upright.clone().grayscale().jpeg({ quality: 85 }).toBuffer()]);
    return { colour, grey };
  } catch { throw new NotAPhoto("That is not a photo Threadflo can open."); }
}
/** Both fingerprints of one photo. */
export async function printsOf(maker: Fingerprinter, bytes: Buffer, signal?: AbortSignal): Promise<{ colour: number[]; grey: number[] }> {
  const ready = await photoForPrint(bytes), [colour, grey] = await Promise.all([maker.make(ready.colour, signal), maker.make(ready.grey, signal)]);
  return { colour, grey };
}
