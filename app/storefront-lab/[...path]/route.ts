/** Anonymous synthetic storefronts, independently authored from the investigation engine. */
import { NextResponse } from "next/server";
import { storefrontFixturesEnabled } from "@/lib/server/storefront";
import { serveLabRequest } from "@/lib/storefront-lab/fixtures";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  if (!storefrontFixturesEnabled()) return new NextResponse("Not found", { status: 404 });
  const { path } = await context.params;
  const result = serveLabRequest(path[0], `/${path.slice(1).join("/")}`, new URL(request.url).searchParams);
  return new NextResponse(result.body, { status: result.status, headers: {
    "Content-Type": result.contentType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'self'; frame-ancestors 'self'; base-uri 'none'",
  } });
}
