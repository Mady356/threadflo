import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Only this deployment's public storage images enter the shared image optimiser.
// Authenticated/signed sources retain their existing protected thumbnail endpoints.
let publicStorageHost = '';
try { publicStorageHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').hostname; } catch {}
// HQ builds on 8 GB. Loading webpack's cache of earlier builds took more than that and Vercel stopped every build, while
// building without it needs about half the memory and is no slower (docs/architecture/hq-one-hq.md, "Deploying HQ").
export const smallMachine = (total = os.totalmem(), box = process.constrainedMemory()) => Math.min(total, box || Infinity) < 12 * 2 ** 30;
const distDir = process.env.NEXT_DIST_DIR || ".next";
const withoutBuildCache = {
  // Next keeps each compile in a process of its own only while no webpack function is set, unless told to.
  experimental: { webpackBuildWorker: true },
  webpack: (config, { dev }) => {
    if (dev) return config;
    // The cache an earlier build left behind would otherwise be copied from build to build for nothing.
    rmSync(path.join(process.cwd(), distDir, "cache", "webpack"), { recursive: true, force: true });
    return { ...config, cache: false };
  },
};
/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(smallMachine() ? withoutBuildCache : {}),
  // Inlined into the release endpoint and the rendered layout by the same build.
  env: { THREADFLO_PWA_BUILD_ID: randomUUID() },
  async headers() {
    return [
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
  devIndicators: false,
  // OAuth codes must not enter development request logs; hosted proxy redaction remains a live-access gate.
  logging: { incomingRequests: { ignore: [/^\/api\/internal\/research(?:[/?]|$)/, /^\/api\/integrations\/(?:meta-ads|instagram)\/callback(?:[/?]|$)/] } },
  distDir,
  // Dev is served as localhost; Playwright uses 127.0.0.1. Allow that origin
  // so /_next assets are not treated as cross-origin.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // Preserve the requested origin (including loopback IPs) through redirects.
  skipMiddlewareUrlNormalize: true,
  outputFileTracingRoot: path.join(process.cwd()),
  serverExternalPackages: ['pdf-lib'],
  // The program that makes a reel from photos goes with the Instagram routes only (docs/integrations/instagram.md).
  outputFileTracingIncludes: { '/api/integrations/instagram': ['./node_modules/ffmpeg-static/ffmpeg'] },
  images: {
    remotePatterns: [
      ...(publicStorageHost ? [{protocol:"https", hostname:publicStorageHost, pathname:"/storage/v1/object/public/**"}] : []),
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "source.unsplash.com" }
    ]
  }
};

export default nextConfig;
