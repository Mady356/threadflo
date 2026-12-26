import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import { HQ_PROJECT_ID } from "./scripts/vercel-ignore-build.mjs";

// HQ's own Vercel project builds on 2 cores and 8 GB. There, loading webpack's saved cache (restored from the last
// deployment) and writing it again ran the compile out of memory on 26 December 2026, with a heap of 8 GB and of
// 4 GB alike. So HQ compiles afresh every time. The merchant app's builds are not changed.
const hqBuild = process.env.VERCEL_PROJECT_ID === HQ_PROJECT_ID || (process.env.THREADFLO_HOSTED_HQ === "1" && process.env.VERCEL_ENV === "preview");
const withoutSavedCache = {
  // A config with a webpack function makes Next compile in its main process, which keeps that memory during the type check.
  // This keeps the compile in a process of its own, as it was.
  experimental: { webpackBuildWorker: true },
  webpack(config, { dev }) {
    if (!dev) config.cache = Object.freeze({ type: "memory" });
    return config;
  },
};
// The old cache is of no use to such a build, and Vercel would otherwise save it again after every deployment.
if (hqBuild) rmSync(path.join(process.env.NEXT_DIST_DIR || ".next", "cache", "webpack"), { recursive: true, force: true });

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
  logging: { incomingRequests: { ignore: [/^\/api\/internal\/research(?:[/?]|$)/, /^\/api\/integrations\/meta-ads\/callback(?:[/?]|$)/] } },
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Dev is served as localhost; Playwright uses 127.0.0.1. Allow that origin
  // so /_next assets are not treated as cross-origin.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // Preserve the requested origin (including loopback IPs) through redirects.
  skipMiddlewareUrlNormalize: true,
  outputFileTracingRoot: path.join(process.cwd()),
  serverExternalPackages: ['pdf-lib'],
  ...(hqBuild && withoutSavedCache),
  images: {
    remotePatterns: [
      ...(publicStorageHost ? [{protocol:"https", hostname:publicStorageHost, pathname:"/storage/v1/object/public/**"}] : []),
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "source.unsplash.com" }
    ]
  }
};

export default nextConfig;
