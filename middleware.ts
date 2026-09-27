import { NextRequest, NextResponse } from "next/server";
import { appEntryBlock, isPublicAuthPath } from "@/lib/auth/onboarding";
import { updateSupabaseSession } from "@/lib/supabase/middleware";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { canonicalAppHref, legacyRouteDestination } from "@/lib/threadflo/routes";

const DEV_AUTH_COOKIE = "satvaseekr_dev_auth";

const PUBLIC_ASSETS = new Set([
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
  const login = new URL("/login", request.url);
  const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  login.searchParams.set("next", next);
  return NextResponse.redirect(login);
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
  if (PUBLIC_ASSETS.has(pathname) || isPublicAuthPath(pathname) || isPublicAsset(pathname)) {
    return NextResponse.next();
  }

  if (isSupabaseConfigured()) {
    const { response, user, unreachable } = await updateSupabaseSession(request);
    const block = user ? appEntryBlock({
      emailConfirmedAt: user.email_confirmed_at ?? null,
      createdAt: user.created_at ?? null,
      metadata: (user.user_metadata ?? null) as Record<string, unknown> | null,
    }) : null;
    if (user && block) {
      if (pathname === "/api/auth/signout") return response;
      if (pathname.startsWith("/api/")) {
        return NextResponse.json(
          { error: "Verify your email before opening the organization.", code: block },
          { status: 403 },
        );
      }
      const pending = block === "confirmation_disabled" ? "disabled" : "1";
      return NextResponse.redirect(new URL(`/signup?pending=${pending}`, request.url));
    }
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
