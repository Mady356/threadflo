import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { InstagramError } from "@/lib/instagram/graph";
import { AccountingError } from "@/lib/integrations/accounting/errors";
import { assertOAuthContext, assertOAuthStateMatch } from "@/lib/integrations/accounting/providers/zoho-books/oauth-state";
import { connect, world } from "@/lib/server/instagram";
import { access, failed } from "@/lib/server/instagram-http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  const back = (query: string) => NextResponse.redirect(new URL(`/more/integrations/instagram${query}`, request.url));
  let who; try { who = await access(request, "connect"); } catch (e) { return failed(e); }
  try {
    const q = new URL(request.url).searchParams, jar = await cookies(), [expected = "", businessId = "", userId = ""] = (jar.get("threadflo_instagram_oauth")?.value ?? "").split("|");
    jar.delete("threadflo_instagram_oauth");
    if (q.get("error")) return back("?error=cancelled");
    assertOAuthStateMatch(expected, q.get("state")); assertOAuthContext({ businessId, userId }, who);
    const code = q.get("code"); if (!code) return back("?error=cancelled");
    await connect(world(), who, code); return back("");
  } catch (e) {
    const code = e instanceof InstagramError || e instanceof AccountingError ? e.code : "failed";
    if (code === "failed") console.error("[instagram] connect", e instanceof Error ? e.name : "unknown");
    return back(`?error=${encodeURIComponent(code)}`);
  }
}
