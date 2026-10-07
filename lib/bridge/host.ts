/**
 * Host helpers for print.threadflo.in. Edge-safe (used by middleware).
 *
 * Bridge is served from the same Next.js deployment as Threadflo. Requests for
 * the Bridge host are rewritten to /bridge/*; the main app's pages are never
 * reachable from that host and Bridge pages are never reachable from the app.
 */

const DEFAULT_BRIDGE_ORIGIN = "https://print.threadflo.in";

function normalizedHost(host: string | null | undefined) {
  return (host || "").split(":")[0].trim().toLowerCase();
}

export function isBridgeHost(host: string | null | undefined) {
  const value = normalizedHost(host);
  if (value === "print.threadflo.in" || value === "print.localhost") return true;
  return (process.env.THREADFLO_BRIDGE_HOSTS || "")
    .split(",")
    .map((h) => normalizedHost(h))
    .filter(Boolean)
    .includes(value);
}

export function bridgeOrigin() {
  const configured = process.env.NEXT_PUBLIC_THREADFLO_BRIDGE_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch {
      // fall through
    }
  }
  return process.env.NODE_ENV === "production" ? DEFAULT_BRIDGE_ORIGIN : "http://print.localhost:3000";
}

export function bridgeUrl(pathname = "/") {
  return new URL(pathname, bridgeOrigin()).toString();
}

/** Main Threadflo app origin, for "Open Threadflo ↗". */
export function threadfloAppOrigin() {
  const configured = process.env.NEXT_PUBLIC_THREADFLO_APP_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // fall through
    }
  }
  return process.env.NODE_ENV === "production" ? "https://app.threadflo.in" : "http://localhost:3000";
}

/** Paths on the Bridge host that are served as-is (shared auth pages, assets, APIs). */
export function isBridgePassthroughPath(pathname: string) {
  return pathname.startsWith("/api/")
    || pathname.startsWith("/_next/")
    || pathname.startsWith("/fonts/")
    || pathname.startsWith("/icons/")
    || pathname === "/favicon.ico"
    || pathname === "/icon.svg"
    || pathname === "/manifest.json"
    || pathname === "/sw.js";
}
