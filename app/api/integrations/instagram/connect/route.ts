import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { loginUrl } from "@/lib/instagram/graph";
import { instagramConfig } from "@/lib/instagram/release";
import { generateOAuthState } from "@/lib/integrations/accounting/crypto";
import { access, failed } from "@/lib/server/instagram-http";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const { businessId, userId } = await access(request, "connect"), c = instagramConfig();
    if (!c.configured) return NextResponse.redirect(new URL("/more/integrations/instagram?error=not_configured", request.url));
    const state = generateOAuthState();
    (await cookies()).set("threadflo_instagram_oauth", [state, businessId, userId].join("|"), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 900 });
    return NextResponse.redirect(loginUrl(c, state));
  } catch (e) { return failed(e); }
}
