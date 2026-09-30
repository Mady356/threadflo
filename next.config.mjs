import path from "node:path";

/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Dev is served as localhost; Playwright uses 127.0.0.1. Allow that origin
  // so /_next assets are not treated as cross-origin.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // Preserve the requested origin (including loopback IPs) through redirects.
  skipMiddlewareUrlNormalize: true,
  outputFileTracingRoot: path.join(process.cwd()),
  serverExternalPackages: ['pdf-lib'],
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "source.unsplash.com" }
    ]
  }
};

export default nextConfig;
