import { NextRequest, NextResponse } from "next/server";
import { updateSupabaseSession } from "@/lib/supabase/middleware";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { canonicalAppHref, legacyRouteDestination } from "@/lib/threadflo/routes";

const DEV_AUTH_COOKIE = "satvaseekr_dev_auth";

const PUBLIC_PATHS = new Set([
  "/login",
  "/signup",
  "/logout",
  "/welcome",
  "/offline.html",
  "/manifest.json",
  "/sw.js",
  "/icon.svg",
]);

function isPublicAsset(pathname: string) {
  return pathname.startsWith("/fonts/")
    || pathname.startsWith("/_next/")
    || pathname.startsWith("/icons/")
    || pathname === "/favicon.ico"
    || pathname === "/apple-touch-icon.png";
}

function loginRedirect(request: NextRequest) {
  const welcome = new URL("/welcome", request.url);
  const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (next !== "/welcome") welcome.searchParams.set("next", next);
  return NextResponse.redirect(welcome);
}

function isDevelopmentFallback(request: NextRequest) {
  return process.env.NODE_ENV !== "production"
    && !isSupabaseConfigured()
    && request.cookies.get(DEV_AUTH_COOKIE)?.value === "1";
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (legacyRouteDestination(pathname)) {
    return NextResponse.redirect(new URL(canonicalAppHref(`${pathname}${request.nextUrl.search}`), request.url));
  }
  if (
    PUBLIC_PATHS.has(pathname)
    || pathname.startsWith("/join/")
    || pathname === "/api/onboarding/otp/send"
    || (request.method === "GET" && /^\/api\/onboarding\/invitations\/[^/]+$/.test(pathname))
    || isPublicAsset(pathname)
  ) {
    return NextResponse.next();
  }

  if (isSupabaseConfigured()) {
    const { response, user, unreachable } = await updateSupabaseSession(request);
    if (user) return response;

    // Unreachable Supabase in local/dev: fall back to demo cookie auth.
    if (unreachable && process.env.NODE_ENV !== "production" && request.cookies.get(DEV_AUTH_COOKIE)?.value === "1") {
      return NextResponse.next();
    }

    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    return loginRedirect(request);
  }

  if (process.env.NODE_ENV === "production") {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Authentication backend is not configured." }, { status: 503 });
    }
    const loginUrl = new URL("/login", request.url);
    const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    loginUrl.searchParams.set("next", next);
    loginUrl.searchParams.set("error", "backend_not_configured");
    return NextResponse.redirect(loginUrl);
  }

  if (isDevelopmentFallback(request)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  return loginRedirect(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
