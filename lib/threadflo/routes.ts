/** One URL policy shared by middleware, sign-in, and client navigation. */
export const LEGACY_ROUTES: Record<string, string> = {
  "/accounting": "/more/integrations",
  "/owner": "/", "/my-work": "/", "/legacy": "/", "/os": "/", "/flow": "/",
  "/owner/sales": "/sales", "/owner/production": "/production", "/owner/more": "/more",
  "/owner/inventory": "/more/products", "/owner/inventory/items": "/more/products",
  "/owner/inventory/ageing": "/intelligence", "/owner/customers": "/more/customers",
  "/owner/suppliers": "/more/suppliers", "/owner/ask": "/intelligence",
  "/owner/decisions": "/intelligence",
  "/master": "/more", "/products": "/more/products", "/products/new": "/more/products/new",
  "/inventory": "/more/products", "/inventory/overview": "/more/products",
  "/inventory/stock": "/more/products", "/inventory/product-passport": "/more/products",
  "/stock": "/more/products", "/materials": "/more/products", "/supplier-products": "/more/products",
  "/customers": "/more/customers", "/profiles": "/more",
  "/profiles/customers": "/more/customers", "/profiles/suppliers": "/more/suppliers",
  "/profiles/manufacturers": "/more/suppliers", "/profiles/staff": "/more/staff",
  "/profiles/karigars": "/more/karigars", "/profiles/tailors": "/more/karigars",
  "/profiles/dyers": "/more/karigars", "/profiles/finishers": "/more/karigars",
  "/settings/integrations": "/more/settings/bridge/zoho",
  "/settings": "/more/settings", "/settings/bridge": "/more/settings/bridge", "/exports": "/more/import-export",
  "/reports": "/intelligence", "/insights": "/intelligence",
  "/purchase/analysis": "/intelligence", "/production/analysis": "/intelligence",
  "/sales/analysis": "/intelligence",
  "/purchases": "/search", "/purchase/purchases": "/search",
  "/inward": "/purchase/purchase-entry", "/issue": "/production/job-issue",
  "/jobwork": "/production/job-issue", "/receive": "/production/job-receive",
  "/transfer": "/more/products/stock-move", "/production/godown-transfer": "/more/products/stock-move", "/work": "/production",
  "/sell": "/sales/record-sale", "/catalogue": "/sales/record-sale",
  "/retail": "/sales/record-sale", "/sales/catalogue": "/sales/record-sale",
  "/discover": "/search", "/add": "/purchase",
  "/customer/login": "/login",
};

const UNAVAILABLE_ROUTES = new Set([
  "/finance", "/gst", "/payments", "/rates", "/messages",
  "/alterations", "/approvals", "/boards", "/orders", "/requests", "/vocabulary",
  "/onboarding", "/settings/phase-readiness", "/customer/me",
  "/inventory/wip", "/inventory/movements", "/production/wip", "/production/timeline",
  "/production/finished-goods-tagging", "/production/qc-correction",
  "/purchase/credit-notes", "/purchase/debit-notes", "/sales/alterations",
  "/sales/customer-feedback", "/sales/discount-approval", "/print/barcodes",
]);

const DETAIL_ROUTES: [RegExp, string][] = [
  [/^\/products\/([^/]+)$/, "/more/products/$1"],
  [/^\/inventory\/items\/([^/]+)$/, "/more/items/$1"],
  [/^\/owner\/inventory\/items\/([^/]+)$/, "/more/products/$1"],
  [/^\/production\/passport\/([^/]+)$/, "/more/products/$1"],
  [/^\/sales\/customers\/([^/]+)$/, "/more/parties/$1"],
  [/^\/owner\/insights\/([^/]+)$/, "/intelligence/insights/$1"],
];

export function legacyRouteDestination(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (LEGACY_ROUTES[path]) return LEGACY_ROUTES[path];
  for (const [pattern, replacement] of DETAIL_ROUTES) {
    if (pattern.test(path)) return path.replace(pattern, replacement);
  }
  // Person IDs and old report keys are not IDs in the new masters/report store.
  // Do not silently substitute a different record or report.
  if (UNAVAILABLE_ROUTES.has(path) || /^\/(profiles|owner\/reports)\/[^/]+$/.test(path)) {
    return `/more/unavailable?from=${encodeURIComponent(path)}`;
  }
  return null;
}

export function canonicalAppHref(href: string): string {
  if (!href.startsWith("/") || href.startsWith("//") || /[\\\u0000-\u001f]/.test(href)) return "/";
  const url = new URL(href, "https://threadflo.invalid");
  const destination = legacyRouteDestination(url.pathname);
  if (!destination) return `${url.pathname}${url.search}${url.hash}`;
  const target = new URL(destination, url.origin);
  url.searchParams.forEach((value, key) => {
    if (key !== "from") target.searchParams.append(key, value);
  });
  return `${target.pathname}${target.search}${url.hash}`;
}

export function isControlRoomPath(path: string): boolean {
  return ["/internal/control-room", "/internal/control-room/map", "/internal/control-room/goals",
    "/internal/control-room/goals/plans", "/internal/control-room/chatgpt-consent", "/internal/control-room/connect-claude",
    "/internal/communication-pilot"].includes(path);
}

export function signInDestination(next: string | null, localFounder = false): string {
  const destination = canonicalAppHref(next || "/");
  const path = destination.split(/[?#]/)[0];
  if (localFounder) return isControlRoomPath(path) ? destination : "/internal/control-room/map";
  return ["/login", "/signup", "/logout"].includes(path) || path.startsWith("/auth/") || path.startsWith("/api/") ? "/" : destination;
}
