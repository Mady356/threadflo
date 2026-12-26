import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reelStill } from "./media";
import type { Pace } from "./style";
/**
 * A reel made from photos: each photo held for a moment with a slow zoom, and a soft fade into the next. A name and
 * price are already part of a photo when the person chose to write them on it. There is no music.
 *
 * The file follows Meta's rules for a reel, read on 26 December 2026: MP4 with its index at the front and no edit list,
 * H.264 picture, AAC sound (silent here), 30 pictures a second, 1080 by 1920, at least 3 seconds.
 * It needs the ffmpeg program. Where there is none, a reel can only be a video the person chose.
 */
export const REEL = { wide: 1080, tall: 1920, fps: 30, least: 2, most: 10 } as const;
/** Seconds each photo stays, seconds of the fade, and how far it moves in. Two quick photos still make the 3 seconds Meta asks for. */
export const PACE: Record<Pace, { each: number; fade: number; zoom: number }> = { slow: { each: 3.4, fade: 0.8, zoom: 0.06 }, usual: { each: 2.6, fade: 0.5, zoom: 0.07 }, quick: { each: 1.8, fade: 0.3, zoom: 0.09 } };
/** How the owner's style changes a reel: its pace, and a plain colour behind the photos. */
export type Look = { pace?: Pace; ground?: string };
export const reelSeconds = (photos: number, pace: Pace = "usual") => Math.round((photos * PACE[pace].each - (photos - 1) * PACE[pace].fade) * 10) / 10;

/** What ffmpeg is asked to do. Only numbers and file names made here go in: nothing a person typed. */
export function reelArgs(stills: string[], out: string, pace: Pace = "usual"): string[] {
  const n = stills.length;
  if (n < REEL.least || n > REEL.most) throw new Error(`A reel is made from ${REEL.least} to ${REEL.most} photos.`);
  const { wide, tall, fps } = REEL, { each, fade, zoom } = PACE[pace], total = reelSeconds(n, pace), args: string[] = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y"];
  for (const still of stills) args.push("-loop", "1", "-framerate", String(fps), "-t", String(each), "-i", still);
  args.push("-f", "lavfi", "-t", String(total), "-i", "anullsrc=r=44100:cl=stereo");
  // Odd photos move in, even ones move out. The size is kept even, as the picture format needs.
  const grow = (i: number) => (i % 2 ? `(1+${zoom}-${zoom}*t/${each})` : `(1+${zoom}*t/${each})`);
  const moved = stills.map((_, i) => `[${i}:v]scale=w='2*trunc(${wide / 2}*${grow(i)})':h='2*trunc(${tall / 2}*${grow(i)})':eval=frame,crop=${wide}:${tall},setsar=1,fps=${fps},format=yuv420p[v${i}]`);
  const joined = stills.slice(1).map((_, i) => `[${i ? `x${i}` : "v0"}][v${i + 1}]xfade=transition=fade:duration=${fade}:offset=${Math.round((i + 1) * (each - fade) * 1000) / 1000}[x${i + 1}]`);
  args.push("-filter_complex", [...moved, ...joined].join(";"), "-map", `[x${n - 1}]`, "-map", `${n}:a`,
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", String(fps), "-g", String(fps * 2), "-keyint_min", String(fps * 2), "-sc_threshold", "0", "-bf", "0", "-flags", "+cgop",
    "-crf", "21", "-maxrate", "6M", "-bufsize", "12M", "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2", "-t", String(total), "-movflags", "+faststart", "-use_editlist", "0", "-f", "mp4", out);
  return args;
}

/** Makes the video in a folder of its own and removes the folder afterwards, whatever happens. */
export async function makeReel(ffmpeg: string, photos: Buffer[], look: Look = {}): Promise<Buffer> {
  if (!ffmpeg) throw new Error("This server cannot make video.");
  const dir = await mkdtemp(join(tmpdir(), "threadflo-reel-"));
  try {
    const stills = await Promise.all(photos.map(async (photo, i) => { const file = join(dir, `${i}.jpg`); await writeFile(file, await reelStill(photo, REEL, look.ground)); return file; }));
    const out = join(dir, "reel.mp4");
    await new Promise<void>((done, failed) => execFile(ffmpeg, reelArgs(stills, out, look.pace), { timeout: 150_000, maxBuffer: 1024 * 1024, windowsHide: true }, (error) => (error ? failed(new Error("The video could not be made.")) : done())));
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
