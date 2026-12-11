/** One explicitly enabled loopback fixture sign-in. Not available with a hosted auth backend. */
import { timingSafeEqual } from "node:crypto";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { storefrontFixturesEnabled } from "@/lib/server/storefront";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const url = new URL(request.url), expected = process.env.THREADFLO_STOREFRONT_SESSION_TICKET || "", ticket = url.searchParams.get("ticket") || "";
  if (!storefrontFixturesEnabled() || isSupabaseConfigured() || !["localhost", "127.0.0.1"].includes(url.hostname) ||
    !expected || ticket.length !== expected.length || !timingSafeEqual(Buffer.from(ticket), Buffer.from(expected)))
    return new Response("Not found", { status: 404 });
  const token = process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "";
  if (!token) return new Response("Not found", { status: 404 });
  const user = { id: "30000000-0000-4000-8000-000000000001", email: "storefront-fixture@example.invalid", name: "Storefront fixture owner",
    businessId: "30000000-0000-4000-8000-000000000002", businessName: "Fictional cap shop", role: "owner", source: "development" };
  const html = `<!doctype html><meta charset="utf-8"><title>Opening local Storefront demo</title><script>localStorage.setItem("satvaseekr-dev-auth-user",${JSON.stringify(JSON.stringify(user))});location.replace("/intelligence?view=storefront");</script>`;
  const headers = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
  headers.append("set-cookie", "satvaseekr_dev_auth=1; Path=/; SameSite=Strict; Max-Age=28800");
  headers.append("set-cookie", `threadflo_storefront_fixture=${encodeURIComponent(token)}; Path=/; SameSite=Strict; HttpOnly; Max-Age=28800`);
  return new Response(html, { headers });
}
