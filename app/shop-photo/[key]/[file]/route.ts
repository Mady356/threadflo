import { googlePhoto } from "@/lib/server/google-shop";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
/** The photo of an item the merchant put on Google. It stops opening within an hour of being taken off. */
export async function GET(_request: Request, { params }: { params: Promise<{ key: string; file: string }> }) {
  const { key, file } = await params, version = /^([0-9a-f]{8})\.jpg$/.exec(file)?.[1];
  if (!version || !/^[0-9a-f]{32}$/.test(key)) return new Response("Not found", { status: 404 });
  try {
    const photo = await googlePhoto(key, version);
    if (!photo) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
    if ("now" in photo) return new Response(null, { status: 302, headers: { Location: photo.now, "Cache-Control": "no-store" } });
    return new Response(new Uint8Array(photo.bytes), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600, s-maxage=3600", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    console.warn("Google shop photo unavailable", { reason: e instanceof Error ? e.message : "unknown" });
    return new Response("Try again later", { status: 503, headers: { "Retry-After": "3600", "Cache-Control": "no-store" } });
  }
}
