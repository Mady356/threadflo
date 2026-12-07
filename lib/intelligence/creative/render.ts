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

export async function still(recipe: Recipe, photo: Buffer, logo: Buffer | undefined, fixture: boolean, backdrop?: Buffer) {
  const { width, height } = PRESETS[recipe.preset];
  const style = recipe.production;
  const editorial = style?.layout === "editorial";
  const photoTop = editorial ? 112 : 98;
  const photoHeight = height - (editorial ? 284 : 268);
  const titleY = height - 108;
  const background = style?.brand.colours.background ?? "#f6efdf";
  const ink = style?.brand.colours.ink ?? "#18291e";
  const accent = style?.brand.colours.accent ?? "#e1dfd1";
  const font = style?.brand.font ?? "sans-serif";
  const panels = backdrop ? [{input:await sharp(backdrop).resize(width-104,photoHeight-12,{fit:"cover"}).png().toBuffer(),top:photoTop,left:52}] : [];
  const inset = backdrop ? 48 : 0;
  const source = await sharp(photo).rotate().resize(width - 104 - inset * 2, photoHeight - 12 - inset * 2, {
    fit: "contain", background: backdrop ? {r:0,g:0,b:0,alpha:0} : accent, withoutEnlargement: false,
  }).png().toBuffer();
  const mark = logo ? await sharp(logo).rotate().resize(152, 49, { fit: "inside" }).png().toBuffer() : null;
  const type = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="46" y="${photoTop - 6}" width="${width - 92}" height="${photoHeight}" rx="6" fill="${accent}"/>
    <path d="M52 ${height - 56}h616" stroke="#b8a995"/>
    <text x="52" y="${titleY}" font-family="${font}" font-weight="bold" font-size="${textSize(recipe.title, 54)}" fill="${ink}">${escape(recipe.title)}</text>
    <text x="52" y="${titleY + 32}" font-family="${font}" font-size="${textSize(recipe.caption, 23)}" fill="${style ? ink : "#36463a"}">${escape(recipe.caption)}</text>
    <text x="52" y="${height - 30}" font-family="${font}" font-size="15" fill="${style ? ink : "#425046"}">${fixture ? "SYNTHETIC CAP STUDY  /  FIXTURE" : "CREATIVE PROJECT"}</text>
  </svg>`);
  return sharp({create:{width,height,channels:3,background}}).composite([
    {input:type,top:0,left:0}, ...panels, {input:source,top:photoTop+inset,left:52+inset},
    ...(mark ? [{input:mark,top:29,left:52}] : []),
  ]).png().toBuffer();
}

export async function renderExports(recipe: Recipe, photos: Buffer[], logo: Buffer | undefined, fixture: boolean, image: Buffer, media?: {backdrop?:Buffer; clip?:Buffer; audio?:Buffer}) {
  const { width, height } = PRESETS[recipe.preset];
  const ffmpeg = process.env.THREADFLO_CREATIVE_FFMPEG || "ffmpeg";
  const dir = await mkdtemp(join(tmpdir(), "threadflo-creative-"));
  const options = { timeout: 90_000, maxBuffer: 2_000_000 };
  try {
    const reels = photos.slice(0, 3);
    const count = reels.length + Number(Boolean(media?.clip));
    const frames = recipe.seconds * 24;
    const parts = [];
    for (const [index, photo] of reels.entries()) {
      const file = join(dir, `card-${index}.png`), clip = join(dir, `shot-${index}.mp4`);
      const length = Math.floor(frames * (index + 1) / count) - Math.floor(frames * index / count);
      await writeFile(file, index === 0 ? image : await still(recipe, photo, logo, fixture, media?.backdrop));
      const filter = `scale=${width * 2}:-1,zoompan=z='min(1.038,1+on*0.0005)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${length}:s=${width}x${height}:fps=24,format=yuv420p`;
      await exec(ffmpeg, ["-nostdin","-v","error","-i",file,"-vf",filter,"-frames:v",String(length),"-c:v","libx264","-threads","2","-an",clip], options);
      parts.push(`file 'shot-${index}.mp4'`);
    }
    if (media?.clip) {
      const input = join(dir,"support.mp4"), card = join(dir,"card-0.png"), shot = join(dir,"support-shot.mp4");
      await writeFile(input,media.clip);
      const remaining = frames - Math.floor(frames * (count-1) / count);
      const photoTop = recipe.production?.layout==="editorial"?112:98;
      const areaHeight = height-(photoTop===112?296:280);
      const graph = `[1:v]scale=616:${areaHeight}:force_original_aspect_ratio=decrease,pad=616:${areaHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1[insert];[0:v][insert]overlay=52:${photoTop},fps=24,format=yuv420p[out]`;
      await exec(ffmpeg,["-nostdin","-v","error","-loop","1","-i",card,"-stream_loop","-1","-i",input,
        "-filter_complex_threads","1","-filter_complex",graph,"-map","[out]","-frames:v",String(remaining),"-c:v","libx264","-threads","2","-an",shot],options);
      parts.push("file 'support-shot.mp4'");
    }
    const list = join(dir, "shots.txt"), output = join(dir, "export.mp4");
    await writeFile(list, parts.join("\n")+"\n");
    const concat = ["-nostdin","-v","error","-f","concat","-safe","1","-i",list];
    if (media?.audio) {
      const audio = join(dir,"approved.wav");
      await writeFile(audio,media.audio);
      await exec(ffmpeg,[...concat,"-i",audio,"-map","0:v:0","-map","1:a:0","-c:v","copy","-c:a","aac","-af","apad",
        "-t",String(recipe.seconds),"-movflags","+faststart",output],options);
    } else {
      await exec(ffmpeg,[...concat,"-c","copy","-movflags","+faststart",output],options);
    }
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


export async function fixtureSupportingClip() {
  const dir = await mkdtemp(join(tmpdir(),"threadflo-fixture-clip-"));
  try {
    const file = join(dir,"clip.mp4");
    await exec(process.env.THREADFLO_CREATIVE_FFMPEG || "ffmpeg",["-nostdin","-v","error","-f","lavfi","-i",
      "color=c=0x273b37:s=640x480:r=24","-vf","drawbox=x=70:y=80:w=500:h=320:color=0x688d7b:t=fill",
      "-t","4","-threads","2","-an","-c:v","libx264","-pix_fmt","yuv420p",file],{timeout:30_000});
    return await readFile(file);
  } finally { await rm(dir,{recursive:true,force:true}); }
}

export async function acceptedSupportingVideo(bytes:Buffer) {
  if (bytes.length>8_000_000 || bytes.subarray(4,8).toString()!=="ftyp") throw Error("Use an approved MP4 under 8 MB.");
  const dir=await mkdtemp(join(tmpdir(),"threadflo-approved-clip-"));
  try {
    const input=join(dir,"reference.mp4");
    await writeFile(input,bytes);
    const {stderr}=await exec(process.env.THREADFLO_CREATIVE_FFMPEG || "ffmpeg",["-nostdin","-xerror","-threads","2","-protocol_whitelist","file",
      "-i",input,"-map","0:v:0","-t","13","-f","null","-"],{timeout:30_000,maxBuffer:500_000});
    const time=stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
    const dimensions=stderr.match(/Stream[^\n]*Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/);
    const seconds=time ? Number(time[1])*3600+Number(time[2])*60+Number(time[3]) : 0;
    if (!dimensions || Number(dimensions[1])*Number(dimensions[2])>2_100_000 || seconds<1 || seconds>12)
      throw Error("Use a 1–12 second MP4 at up to 1080p.");
    return {mime:"video/mp4",width:Number(dimensions[1]),height:Number(dimensions[2])};
  } finally { await rm(dir,{recursive:true,force:true}); }
}
