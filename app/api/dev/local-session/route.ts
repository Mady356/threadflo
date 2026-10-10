import { timingSafeEqual } from "node:crypto";
import { productionLocalDB } from "@/lib/server/production-workspace";
import { canonicalAppHref } from "@/lib/threadflo/routes";

export const dynamic = "force-dynamic";

/**
 * Development only. Signs a person into the isolated local server
 * (npm run dev:comms) as its fixture owner, the same identity the Production
 * browser harness uses. Requires the server's random test token and a
 * loopback database; refuses everything else.
 */
export async function GET(request: Request) {
  const expected = process.env.THREADFLO_PRODUCTION_TEST_TOKEN || "";
  const url = new URL(request.url);
  const token = url.searchParams.get("token") || "";
  const local = process.env.NODE_ENV !== "production" ? productionLocalDB() : null;
  if (!local || !expected || token.length !== expected.length || !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
    return new Response("Not found", { status: 404 });
  }
  const [group] = (await local.query("select name from business_groups where id = '00000000-0000-4000-8000-000000000003'")).rows;
  const user = {
    id: "00000000-0000-4000-8000-000000000001",
    email: "fixture-owner@example.invalid",
    name: "Fixture owner",
    businessId: "00000000-0000-4000-8000-000000000002",
    businessName: group?.name || "Isolated fixture",
    role: "owner",
    source: "development",
  };
  const next = canonicalAppHref(url.searchParams.get("next") || "/more/communications");
  const html = `<!doctype html><meta charset="utf-8"><title>Signing in…</title><script>
localStorage.setItem("satvaseekr-dev-auth-user", ${JSON.stringify(JSON.stringify(user))});
location.replace(${JSON.stringify(next)});
</script>`;
  const headers = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  headers.append("set-cookie", "satvaseekr_dev_auth=1; Path=/; SameSite=Lax; Max-Age=2592000");
  headers.append("set-cookie", `threadflo_production_test_token=${encodeURIComponent(token)}; Path=/; SameSite=Lax; HttpOnly; Max-Age=2592000`);
  return new Response(html, { headers });
}
