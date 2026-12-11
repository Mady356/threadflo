import { randomBytes } from "node:crypto";
import { intelligenceActor, uuid } from "@/lib/server/intelligence-workspace";
import { AuthError } from "@/lib/server/auth";
import { storefrontPreview } from "@/lib/server/storefront";
import { renderStorefront } from "@/lib/intelligence/storefront/render";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const actor = await intelligenceActor(), q = new URL(request.url).searchParams;
    const doc = await storefrontPreview(actor, uuid(q.get("entity")), uuid(q.get("id")), q.get("version"));
    const nonce = randomBytes(18).toString("base64");
    return new Response(renderStorefront(doc, { nonce }), { headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; connect-src 'none'`,
    } });
  } catch (error) {
    return Response.json({ error: error instanceof AuthError ? error.message : "Local preview unavailable." },
      { status: error instanceof AuthError ? error.status : 503, headers: { "Cache-Control": "no-store" } });
  }
}
