import { picksPhoto } from "@/lib/server/picks";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
/** A photo on her page. Once the link stops, it stops opening within an hour. */
export async function GET(_request: Request, { params }: { params: Promise<{ code: string; photo: string }> }) {
  const { code, photo } = await params, name = /^(\d{1,2})-([0-9a-f]{8})\.jpg$/.exec(photo);
  if (!name) return new Response("Not found", { status: 404 });
  try {
    const bytes = await picksPhoto(code, Number(name[1]), name[2]);
    if (!bytes) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600, s-maxage=3600", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" } });
  } catch (e) {
    console.warn("Picks photo unavailable", { reason: e instanceof Error ? e.message : "unknown" });
    return new Response("Try again later", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  }
}
