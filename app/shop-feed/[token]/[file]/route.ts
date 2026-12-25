import { googleFile } from "@/lib/server/google-shop";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const FILES: Record<string, "products" | "stock" | undefined> = { "products.xml": "products", "stock.xml": "stock" };
/** The two files a merchant's own Google Merchant Center reads (docs/integrations/google-shop.md). The link is the key. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; file: string }> }) {
  const { token, file } = await params, which = Object.hasOwn(FILES, file) ? FILES[file] : undefined;
  if (!which || !/^[A-Za-z0-9_-]{43}$/.test(token)) return new Response("Not found", { status: 404 });
  try {
    const xml = await googleFile(token, which, request.headers.get("user-agent") || "");
    return xml === null ? new Response("Not found", { status: 404 }) : new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    console.warn("Google shop file unavailable", { file: which, reason: e instanceof Error ? e.message : "unknown" });
    // Google keeps what it had and comes back.
    return new Response("Try again later", { status: 503, headers: { "Retry-After": "3600", "Cache-Control": "no-store" } });
  }
}
