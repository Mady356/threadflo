import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { PRESETS, type Recipe } from "./recipe";

const exec = promisify(execFile);
const escape = (text: string) => text.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"})[c]!);
const png = "image/png" as const;
export const RENDERER_VERSION = "threadflo-compose-v1";

export async function acceptedImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > 5_000_000) throw new Error("Each image must be under 5 MB.");
  const image = sharp(bytes, { limitInputPixels: 16_000_000, animated: false, failOn: "error" });
  const info = await image.metadata();
  if (!["png","jpeg","webp"].includes(info.format ?? "") || (info.pages ?? 1) !== 1)
    throw new Error("Use a single-frame PNG, JPEG or WebP.");
  // Decode now, preserve exact original bytes and file hash in the source artifact.
  await image.stats();
  return { mime: `image/${info.format}` as "image/png" | "image/jpeg" | "image/webp", width: info.width, height: info.height };
}

function textSize(text: string, max: number) {
  // 0.9 em is a conservative width for mixed input in the installed fallback font.
  return Math.min(max, Math.floor(600 / Math.max(1, Array.from(text).length) / 0.9));
}

export async function still(recipe: Recipe, photo: Buffer, logo: Buffer | undefined, fixture: boolean) {
  const { width, height } = PRESETS[recipe.preset];
  const photoTop = 98;
  const photoHeight = height - 268;
  const titleY = height - 108;
  const background = "#f6efdf";
  const source = await sharp(photo).rotate().resize(width - 104, photoHeight - 12, {
    fit: "contain", background: "#e1dfd1", withoutEnlargement: false,
  }).png().toBuffer();
  const mark = logo ? await sharp(logo).rotate().resize(152, 49, { fit: "inside" }).png().toBuffer() : null;
  const type = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="46" y="${photoTop - 6}" width="${width - 92}" height="${photoHeight}" rx="6" fill="#e1dfd1"/>
    <path d="M52 ${height - 56}h616" stroke="#b8a995"/>
    <text x="52" y="${titleY}" font-family="sans-serif" font-weight="bold" font-size="${textSize(recipe.title, 54)}" fill="#18291e">${escape(recipe.title)}</text>
    <text x="52" y="${titleY + 32}" font-family="sans-serif" font-size="${textSize(recipe.caption, 23)}" fill="#36463a">${escape(recipe.caption)}</text>
    <text x="52" y="${height - 30}" font-family="sans-serif" font-size="15" fill="#425046">${fixture ? "SYNTHETIC CAP STUDY  /  FIXTURE" : "CREATIVE PROJECT"}</text>
  </svg>`);
  return sharp({create:{width,height,channels:3,background}}).composite([
    {input:type,top:0,left:0}, {input:source,top:photoTop,left:52},
    ...(mark ? [{input:mark,top:29,left:52}] : []),
  ]).png().toBuffer();
}

export async function renderExports(recipe: Recipe, photos: Buffer[], logo: Buffer | undefined, fixture: boolean, image: Buffer) {
  const { width, height } = PRESETS[recipe.preset];
  const ffmpeg = process.env.THREADFLO_CREATIVE_FFMPEG || "ffmpeg";
  const dir = await mkdtemp(join(tmpdir(), "threadflo-creative-"));
  const options = { timeout: 90_000, maxBuffer: 2_000_000 };
  try {
    const reels = photos.slice(0, 3);
    const count = Math.max(1, reels.length);
    const frames = recipe.seconds * 24;
    const parts = [];
    for (const [index, photo] of reels.entries()) {
      const file = join(dir, `card-${index}.png`), clip = join(dir, `shot-${index}.mp4`);
      const length = Math.floor(frames * (index + 1) / count) - Math.floor(frames * index / count);
      await writeFile(file, index === 0 ? image : await still(recipe, photo, logo, fixture));
      const filter = `scale=${width * 2}:-1,zoompan=z='min(1.038,1+on*0.0005)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${length}:s=${width}x${height}:fps=24,format=yuv420p`;
      await exec(ffmpeg, ["-nostdin","-v","error","-i",file,"-vf",filter,"-frames:v",String(length),"-c:v","libx264","-threads","2","-an",clip], options);
      parts.push(`file 'shot-${index}.mp4'`);
    }
    const list = join(dir, "shots.txt"), output = join(dir, "export.mp4");
    await writeFile(list, parts.join("\n")+"\n");
    await exec(ffmpeg, ["-nostdin","-v","error","-f","concat","-safe","1","-i",list,"-c","copy","-movflags","+faststart",output], options);
    const { stdout, stderr } = await exec(ffmpeg, ["-nostdin","-xerror","-i",output,"-map","0:v:0","-progress","pipe:1","-f","null","-"], options);
    if (!stderr.includes(`${width}x${height}`) || Number([...stdout.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]) !== frames)
      throw new Error("Decoded video does not match its export preset.");
    const video = await readFile(output);
    const decoded = await sharp(image).metadata();
    if (decoded.width !== width || decoded.height !== height) throw new Error("Decoded image does not match its export preset.");
    return [
      { kind: "image", mime: png, bytes: image, technical: { width, height } },
      { kind: "video", mime: "video/mp4" as const, bytes: video, technical: { width, height, duration: frames / 24, fps: 24, codec: "h264" } },
    ];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
