import { NextResponse } from "next/server";
import { LOCAL_COOKIE, localPersona } from "@/lib/server/external-intelligence/access";

export const dynamic = "force-dynamic";

/**
 * Loopback fixture only: there is no Supabase sign-in in the local demo, so this
 * stores the fixture persona in an httpOnly cookie. It does nothing unless the
 * isolated test database is configured (never in production).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const as = url.searchParams.get("as") || "";
  const token = url.searchParams.get("token") || "";
  if (!localPersona(token, as)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const response = NextResponse.redirect(new URL("/internal/intelligence/external", url.origin));
  response.cookies.set(LOCAL_COOKIE, `${as}:${token}`, { httpOnly: true, sameSite: "lax", path: "/", secure: false });
  return response;
}
