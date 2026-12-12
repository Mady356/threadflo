import { randomUUID } from "node:crypto";
import path from "node:path";

// Only this deployment's public storage images enter the shared image optimiser.
// Authenticated/signed sources retain their existing protected thumbnail endpoints.
let publicStorageHost = '';
try { publicStorageHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').hostname; } catch {}
/** @type {import('next').NextConfig} */
const nextConfig = {
  // Inlined into the release endpoint and the rendered layout by the same build.
  env: { THREADFLO_PWA_BUILD_ID: randomUUID() },
  async headers() {
    return [
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
  devIndicators: false,
  // OAuth codes must not enter development request logs; hosted proxy redaction remains a live-access gate.
  logging: { incomingRequests: { ignore: [/^\/api\/internal\/research(?:[/?]|$)/, /^\/api\/integrations\/meta-ads\/callback(?:[/?]|$)/, /^\/api\/intelligence\/storefront\/session(?:[/?]|$)/] } },
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Dev is served as localhost; Playwright uses 127.0.0.1. Allow that origin
  // so /_next assets are not treated as cross-origin.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // Preserve the requested origin (including loopback IPs) through redirects.
  skipMiddlewareUrlNormalize: true,
  // Serve independently authored local fixture URLs exactly; hosted routing keeps its existing behavior.
  skipTrailingSlashRedirect: process.env.NODE_ENV !== "production" && process.env.THREADFLO_STOREFRONT_FIXTURES === "1",
  outputFileTracingRoot: path.join(process.cwd()),
  serverExternalPackages: ['pdf-lib', 'playwright', 'playwright-core'],
  images: {
    remotePatterns: [
      ...(publicStorageHost ? [{protocol:"https", hostname:publicStorageHost, pathname:"/storage/v1/object/public/**"}] : []),
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "source.unsplash.com" }
    ]
  }
};

export default nextConfig;
