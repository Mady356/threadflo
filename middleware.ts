import { SIGN_IN_EXPIRED } from "@/lib/auth/messages";
import { NextRequest, NextResponse } from "next/server";
import { googleSignInOn } from "@/lib/auth/google";
import { admittedStaffPhone, appEntryBlock, FOUNDER_INVITE_PATH, isPublicAuthPath } from "@/lib/auth/onboarding";
import { updateSupabaseSession } from "@/lib/supabase/middleware";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { canonicalAppHref, legacyRouteDestination } from "@/lib/threadflo/routes";
import { appUrl, isMarketingHost } from "@/lib/marketing";
import { inspectionPath, isHostedInspection } from "@/lib/research/inspection-access";
import { bridgeUrl, isBridgeHost, isBridgePassthroughPath } from "@/lib/bridge/host";

import { hostedHqConfig, isHostedHqDeployment } from "@/lib/observability/hosted-hq-config";
import { hostedHqChatGptReader, hqChatGptConsentPath, hqChatGptMcpPath, hqChatGptMetadataPath } from "@/lib/observability/hosted-hq-chatgpt-config";

import { hqChatConnectionsPath, hqChatConsentPath, hqChatDecidePath, hqChatOpenRoutes } from "@/lib/observability/hosted-hq-chat-config";

const DEV_AUTH_COOKIE = "satvaseekr_dev_auth";

const PUBLIC_ASSETS = new Set([
  "/offline.html",
  "/manifest.json",
  "/sw.js",
  "/pwa/manifest.webmanifest",
  "/pwa/release",
  "/icon.svg",
]);

const HQ_SERVICE_WORKER = "/hq-sw.js";
// The HQ routes without a founder session, besides the Mac worker's: Slack signs its requests instead. Events (what
// people write), the /hq slash command and interactivity (the "Send to HQ" shortcut and its form).
const HQ_SLACK_ROUTES = ["/api/internal/hq-slack/events", "/api/internal/hq-slack/commands", "/api/internal/hq-slack/interactions"];
// WhatsApp providers for founders' own numbers. Each request is signed; each route checks the signature itself.
const HQ_WHATSAPP_ROUTES = ["/api/internal/hq-whatsapp/meta", "/api/internal/hq-whatsapp/periskope", "/api/internal/hq-whatsapp/connector"];

// The script in a founder's own Google account that sends labelled emails. The route checks its key itself.
const HQ_MAIL_ROUTE = "/api/internal/hq-mail/gmail";
// "Show your shop on Google": Google opens these without a session. Each holds a long random part, checked by its route.
const GOOGLE_SHOP_FILE = /^\/shop-feed\/[A-Za-z0-9_-]{43}\/(?:products|stock)\.xml$/, GOOGLE_SHOP_PHOTO = /^\/shop-photo\/[0-9a-f]{32}\/[0-9a-f]{8}\.jpg$/;
// Picks: the page a shop sends a customer, its photos and the taps on it (docs/integrations/picks-link.md). The code in the address is the only key.
const PICKS_PAGE = /^\/p\/[a-hjkmnp-z2-9]{12}$/, PICKS_PHOTO = /^\/p\/[a-hjkmnp-z2-9]{12}\/\d{1,2}-[0-9a-f]{8}\.jpg$/, PICKS_ANSWER = /^\/api\/picks\/[a-hjkmnp-z2-9]{12}$/;
// The online agent and the box for sold out pieces, on shops' own Shopify pages: shoppers have no session. Each route checks the store and the limits itself.
const SHOP_CHAT_ROUTES = ["/api/shop-chat", "/api/shop-chat/profile", "/api/shop-ask"];
// Parcel news that Shiprocket sends by itself (docs/agents/connection-agents-shiprocket-reading.md).
const PARCEL_NEWS = /^\/api\/parcel-news\/[0-9a-f-]{36}$/;
// Threadflo's card on Shopify's product page (docs/agents/connection-agents-ads-and-card.md). The route checks Shopify's signed token itself.
const SHOPIFY_CARD = "/api/shopify-card";
// A cloud session answers HQ about its one job, with that job's own key in the body (docs/architecture/hq-cloud.md). POST only.
const HQ_CLOUD_ROUTE = "/api/internal/hq-cloud/report";

function isPublicAsset(pathname: string) {
  return pathname.startsWith("/fonts/")
    || pathname.startsWith("/marketing/")
    || pathname.startsWith("/_next/")
    || pathname.startsWith("/icons/")
    || pathname === "/favicon.ico"
    || pathname === "/apple-touch-icon.png";
}

function loginRedirect(request: NextRequest) {
  // Opening the app itself, signed out: say what it is and offer Google. A deep link still goes to Log in and back.
  if (request.nextUrl.pathname === "/" && googleSignInOn() && !isHostedHqDeployment() && !isBridgeHost(request.headers.get("host"))) {
    return NextResponse.redirect(new URL("/welcome", request.url));
  }
  const login = new URL("/login", request.url);
  const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  login.searchParams.set("next", next);
  return NextResponse.redirect(login);
}

/**
 * print.threadflo.in (Threadflo Bridge) is served by this deployment. Its pages
 * live under app/bridge and are reached only through a rewrite from the Bridge
 * host, carrying x-threadflo-surface=bridge so the root layout skips the
 * mobile app shell. Sign-in pages and /api are shared with the main app.
 */
function bridgeRewrite(request: NextRequest, base?: NextResponse) {
  const url = request.nextUrl.clone();
  url.pathname = `/bridge${request.nextUrl.pathname === "/" ? "" : request.nextUrl.pathname}`;
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-threadflo-surface", "bridge");
  requestHeaders.set("x-bridge-path", request.nextUrl.pathname);
  const response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
  // Keep any refreshed Supabase session cookies.
  base?.cookies.getAll().forEach((cookie) => response.cookies.set(cookie));
  return response;
}

function isDevelopmentFallback(request: NextRequest) {
  return process.env.NODE_ENV !== "production"
    && !isSupabaseConfigured()
    && request.cookies.get(DEV_AUTH_COOKIE)?.value === "1";
}

async function handleRequest(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (process.env.THREADFLO_HQ_CHATGPT_READER === "1") {
    const reader = hostedHqChatGptReader();
    const route = pathname === hqChatGptMetadataPath && request.method === "GET" ||
      pathname === hqChatGptMcpPath && request.method === "POST";
    return reader && route && request.headers.get("host") === new URL(reader.origin).host
      ? NextResponse.next()
      : new NextResponse("Not found", { status: 404 });
  }
  if (isHostedHqDeployment()) {
    const config = hostedHqConfig();
    const staffRoutes = ["/internal/control-room", "/internal/control-room/map", "/internal/control-room/goals",
      "/api/internal/engineering/workspace", "/api/internal/living-map/workspace", "/api/internal/living-map/control-room",
      "/api/internal/living-map/notes", "/api/internal/living-map/sessions", "/api/internal/living-map/readiness",
      "/api/internal/hq-worker/founder", "/api/internal/hq-worker/logistics", "/api/internal/hq-worker/files", "/api/internal/hq-worker/research", "/api/internal/hq-worker/mail", "/api/internal/hq-worker/sales", "/api/internal/hq-worker/improve", "/api/auth/me", "/api/auth/signout",
      "/internal/communication-pilot", ...(config?.pilot ? [] : [hqChatConsentPath, hqChatDecidePath, hqChatConnectionsPath])];
    const signin = ["/login", "/logout", "/auth/callback", "/auth/reset-password"];
    if (!config || request.headers.get("host") !== new URL(config.origin).host) return new NextResponse("Not found", { status: 404 });
    if (pathname === "/") return NextResponse.redirect(new URL("/internal/control-room/map", config.origin));
    // The HQ notification worker: a static script with no data in it. Browsers re-fetch it without a session.
    if (pathname === HQ_SERVICE_WORKER) return NextResponse.next();
    if (pathname === FOUNDER_INVITE_PATH && !config.pilot) return NextResponse.next();
    if (pathname === hqChatGptConsentPath && !config.pilot) return NextResponse.next();
    // Each approved HQ route verifies its own session or scoped tool credential.
    if (pathname === "/api/internal/living-map/mcp") return NextResponse.next();
    // Enrolled Macs authenticate every worker call with a short-lived device token. No session is involved.
    if (["enrol", "token", "claim", "heartbeat", "report", "result", "picture"].some(name => pathname === `/api/internal/hq-worker/${name}`)) {
      return NextResponse.next();
    }
    // Slack for the founders' channel. Slack signs every request; each route checks the signature. POST only.
    if (HQ_SLACK_ROUTES.includes(pathname)) {
      return request.method === "POST" ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
    }
    if (pathname === HQ_CLOUD_ROUTE && !config.pilot) return request.method === "POST" ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
    if (pathname === HQ_MAIL_ROUTE) return request.method === "POST" ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
    // Meta also sends a GET to confirm the subscription; Periskope only POSTs.
    if (HQ_WHATSAPP_ROUTES.includes(pathname)) {
      return request.method === "POST" || (request.method === "GET" && pathname.endsWith("/meta")) ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
    }
    // The HQ connector for Claude chats: discovery, sign-in and the connector itself. Claude has no founder session here;
    // each route checks its own proof (docs/architecture/hq-chat-connector.md). The consent page needs a session, above.
    if (Object.hasOwn(hqChatOpenRoutes, pathname)) {
      return !config.pilot && hqChatOpenRoutes[pathname].includes(request.method) ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
    }
    // Read-only Living Map routes added with the explorer (#116). Each checks the founder itself.
    const livingMapReads = pathname === "/api/internal/living-map/atlas" || /^\/api\/internal\/living-map\/nodes\/[^/]+$/.test(pathname);
    if (!staffRoutes.includes(pathname) && !livingMapReads && !signin.includes(pathname) &&
        !isPublicAsset(pathname) && !PUBLIC_ASSETS.has(pathname)) return new NextResponse("Not found", { status: 404 });
  }
  // Only the hosted HQ serves its notification worker. The merchant app has its own worker and never this one.
  if (pathname === HQ_SERVICE_WORKER && !isHostedHqDeployment()) return new NextResponse("Not found", { status: 404 });
  if (pathname === inspectionPath) {
    const hosted = isHostedInspection(request.headers.get("host"));
    const local = process.env.NODE_ENV === "development" && process.env.RESEARCH_EXPLORER_ENABLED === "1" && !process.env.VERCEL_ENV;
    if (!hosted && !local) return new NextResponse("Not found", { status: 404 });
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-threadflo-surface", "research-inspection");
    // The route rechecks the generated deployment host or the existing research identity.
    return NextResponse.next({ request: { headers: requestHeaders } });
  }
  // A development-only, browser-local design harness. It never mounts auth,
  // operational stores or native adapters, and cannot open API routes.
  if (process.env.NODE_ENV === 'development' && process.env.THREADFLO_DESIGN_REVIEW === '1'
    && (pathname === '/design-review' || pathname.startsWith('/design-review-assets/'))) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-threadflo-surface', 'design-review');
    return NextResponse.next({request:{headers:requestHeaders}});
  }
  // Privacy, terms and data deletion must be readable without signing in (Meta and other providers link to them).
  if (["/legal/privacy", "/legal/terms", "/legal/data-deletion"].includes(pathname)) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-threadflo-surface", "marketing");
    return NextResponse.next({ request: { headers: requestHeaders } });
  }
  // On threadflo.in as well as the app's own address, before threadflo.in sends everything else to the app.
  if (["GET", "HEAD"].includes(request.method) && PICKS_PAGE.test(pathname)) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-threadflo-surface", "marketing");
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("X-Robots-Tag", "noindex, nofollow"); response.headers.set("Referrer-Policy", "same-origin");
    return response;
  }
  if (request.method === "POST" ? PICKS_ANSWER.test(pathname) : ["GET", "HEAD"].includes(request.method) && PICKS_PHOTO.test(pathname)) return NextResponse.next();
  const marketingHost = isMarketingHost(request.headers.get("host"));
  const marketingPreview = pathname === "/marketing-preview";

  if (marketingHost || marketingPreview) {
    const marketingAsset = pathname.startsWith("/_next/")
      || pathname.startsWith("/fonts/")
      || pathname.startsWith("/marketing/")
      || pathname === "/icon.svg"
      || pathname === "/favicon.ico";
    if (marketingHost && pathname !== "/" && !marketingAsset) {
      return NextResponse.redirect(appUrl(`${pathname}${request.nextUrl.search}`));
    }
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-threadflo-surface", "marketing");
    return NextResponse.next({ request: { headers: requestHeaders } });
  }
  // This exact cloud worker endpoint checks its scheduler bearer secret itself.
  if (pathname === "/api/bridge/cloud/worker" || pathname === "/api/bridge/research/tally") return NextResponse.next();
  // WhatsApp Cloud API webhooks authenticate with their signature, not a session.
  if (pathname.startsWith("/api/communications/webhooks/")) return NextResponse.next();
  if ((GOOGLE_SHOP_FILE.test(pathname) || GOOGLE_SHOP_PHOTO.test(pathname)) && ["GET", "HEAD"].includes(request.method)) return NextResponse.next();
  if (SHOP_CHAT_ROUTES.includes(pathname)) return NextResponse.next();
  // The daily clean-up is called by Vercel's timer. The route checks the secret itself.
  if (pathname === "/api/online-agent/daily") return NextResponse.next();
  // The couriers' timer is the same. Shiprocket's parcel news carries its own token, and the address a long id: the route checks both.
  if (pathname === "/api/integrations/couriers/timer" || (request.method === "POST" && PARCEL_NEWS.test(pathname))) return NextResponse.next();
  if (pathname === SHOPIFY_CARD && ["POST", "OPTIONS"].includes(request.method)) return NextResponse.next();
  if (pathname === "/api/dev/local-session" && process.env.NODE_ENV !== "production") return NextResponse.next();
  // This loopback-only route authenticates connector credentials in its handler.
  if (pathname === "/api/internal/living-map/sessions" && process.env.SATVASEEKR_APP_ENV === "development" &&
      !process.env.VERCEL && request.headers.has("authorization") &&
      request.headers.get("host") === process.env.THREADFLO_ENGINEERING_ORIGIN?.replace(/^http:\/\//, "")) return NextResponse.next();
  const bridgeHost = isBridgeHost(request.headers.get("host"));
  // Native APIs stay available; the hosted desktop is explicitly internal-only.
  if (bridgeHost && !pathname.startsWith("/api/bridge/agent/") && process.env.THREADFLO_BRIDGE_PREVIEW_ENABLED !== "true") {
    return new NextResponse("Not found", { status: 404 });
  }
  if (!bridgeHost && (pathname === "/bridge" || pathname.startsWith("/bridge/"))) {
    return NextResponse.redirect(bridgeUrl(`${pathname.slice("/bridge".length) || "/"}${request.nextUrl.search}`));
  }
  // Bridge agents authenticate every call with a short-lived device token.
  if (pathname.startsWith("/api/bridge/agent/")) return NextResponse.next();
  const bridgePage = bridgeHost && !isBridgePassthroughPath(pathname) && !isPublicAuthPath(pathname);
  const pass = (response?: NextResponse) => (bridgePage ? bridgeRewrite(request, response) : response ?? NextResponse.next());

  if (!bridgeHost && legacyRouteDestination(pathname)) {
    return NextResponse.redirect(new URL(canonicalAppHref(`${pathname}${request.nextUrl.search}`), request.url));
  }
  if (PUBLIC_ASSETS.has(pathname) || isPublicAuthPath(pathname) || isPublicAsset(pathname)) {
    return NextResponse.next();
  }

  if (isSupabaseConfigured()) {
    const { response, user, unreachable } = await updateSupabaseSession(request);
    const block = user ? appEntryBlock({
      emailConfirmedAt: user.email_confirmed_at ?? null,
      verifiedStaffPhone: "phone_confirmed_at" in user &&
        Boolean(user.phone_confirmed_at && admittedStaffPhone(user.phone, user.app_metadata)),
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
    if (user) return pass(response);

    // Unreachable Supabase in local/dev: fall back to demo cookie auth.
    if (unreachable && process.env.NODE_ENV !== "production" && request.cookies.get(DEV_AUTH_COOKIE)?.value === "1") {
      return pass();
    }

    // Fail closed without turning a temporary auth outage into a login redirect.
    // No protected content is served and the existing session cookies are kept.
    if (unreachable) {
      return new NextResponse("Authentication is temporarily unavailable. Please retry shortly.", {
        status: 503,
        headers: { "Retry-After": "5", "Cache-Control": "no-store" },
      });
    }

    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: SIGN_IN_EXPIRED }, { status: 401 });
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

  if (isDevelopmentFallback(request)) return pass();
  // Local development without Supabase: Bridge runs on a seeded demo organisation.
  if (bridgePage || (bridgeHost && pathname.startsWith("/api/bridge/"))) return pass();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: SIGN_IN_EXPIRED }, { status: 401 });
  }
  return loginRedirect(request);
}

export async function middleware(request: NextRequest) {
  const response = await handleRequest(request);
  const { pathname } = request.nextUrl;
  // The shop-chat routes, the photos for Google and the photos on a picks page say for themselves how long an answer may be kept.
  if (!PUBLIC_ASSETS.has(pathname) && !isPublicAsset(pathname) && !SHOP_CHAT_ROUTES.includes(pathname) && !GOOGLE_SHOP_PHOTO.test(pathname) && !PICKS_PHOTO.test(pathname)
    && !isMarketingHost(request.headers.get("host"))) {
    response.headers.set("Cache-Control", "private, no-store");
  }
  if (pathname === hqChatConsentPath) {
    // Nobody can put the Allow button inside their own page. same-origin, not no-referrer: the form must send its Origin.
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("Referrer-Policy", "same-origin");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
