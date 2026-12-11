import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { appDescription, appLabel, pwaEnvironment, releaseId } from "@/lib/pwa-release";
import { PWAClient } from "@/components/pwa/PWAClient";
import { AppShell } from "@/components/AppShell";
import { AuthProvider } from "@/lib/auth";
import { BRAND } from "@/lib/branding";
import { OSStoreProvider } from "@/lib/os-store-provider";
import { WorkspaceBootstrapProvider } from "@/lib/workspace-bootstrap";
import { PhaseProvider } from "@/lib/phase-context";
import { PerformanceDiagnostics,PerformanceBoundary } from '@/components/PerformanceDiagnostics';
import { isMarketingHost } from "@/lib/marketing";
import { isBridgeHost } from "@/lib/bridge/host";
import { BridgeSurface } from "@/components/bridge/BridgeSurface";

const appMetadata: Metadata = {
  title: appLabel,
  description: appDescription,
  openGraph: {
    title: appLabel,
    description: appDescription,
    siteName: BRAND.name,
    type: "website",
  },
  twitter: {
    card: "summary",
    title: appLabel,
    description: appDescription,
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  },
};

const marketingMetadata: Metadata = {
  title: "Threadflo — Fashion operations, from your phone",
  description: "Mobile-first, photo-first operations for fashion firms.",
  openGraph: {
    title: "Threadflo",
    description: "Mobile-first, photo-first operations for fashion firms.",
    siteName: "Threadflo",
    type: "website",
  },
};

const bridgeMetadata: Metadata = {
  title: "Threadflo Bridge",
  description: "Local printing, barcoding and ERP connections for Threadflo.",
  icons: appMetadata.icons,
  robots: { index: false, follow: false },
};

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  if (isBridgeHost(requestHeaders.get("host")) || requestHeaders.get("x-threadflo-surface") === "bridge") return bridgeMetadata;
  const marketing = requestHeaders.get("x-threadflo-surface") === "marketing"
    || isMarketingHost(requestHeaders.get("host"));
  return marketing ? marketingMetadata : appMetadata;
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#F7F3EA",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const marketing = requestHeaders.get("x-threadflo-surface") === "marketing"
    || isMarketingHost(requestHeaders.get("host"));
  // Shared auth routes are not rewritten. Select by host as well so login and
  // Bridge pages share the same root layout across client-side navigation.
  const bridge = isBridgeHost(requestHeaders.get("host"))
    || requestHeaders.get("x-threadflo-surface") === "bridge";
  const designReview = process.env.NODE_ENV === 'development'
    && process.env.THREADFLO_DESIGN_REVIEW === '1'
    && requestHeaders.get('x-threadflo-surface') === 'design-review';
  const inspection = requestHeaders.get("x-threadflo-surface") === "research-inspection";
  const isolatedResearch = process.env.RESEARCH_ISOLATED_WEB === "1" && process.env.RESEARCH_EXPLORER_ENABLED === "1";
  const operationalApp = !inspection && !designReview && !marketing && !bridge && !isolatedResearch;
  return (
    <html lang="en">
      <head>
        {operationalApp && <>
          {/* Install clients read the document head. Async Next metadata can stream into the body. */}
          <link
            rel="manifest"
            href={pwaEnvironment === "production" ? "/manifest.json" : "/pwa/manifest.webmanifest"}
            crossOrigin="use-credentials"
          />
          <link rel="apple-touch-icon" href="/icons/icon-192.png" sizes="192x192" />
          <meta name="mobile-web-app-capable" content="yes" />
          <meta name="apple-mobile-web-app-capable" content="yes" />
          <meta name="apple-mobile-web-app-title" content={appLabel} />
          <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        </>}
      </head>
      <body>
        {inspection || designReview ? children : marketing ? children : bridge ? <AuthProvider><BridgeSurface>{children}</BridgeSurface></AuthProvider> : isolatedResearch ? <AuthProvider>{children}</AuthProvider> : <>
          <PerformanceDiagnostics/>
          <AuthProvider>
            <PWAClient releaseId={releaseId}>
              <WorkspaceBootstrapProvider>
                <PhaseProvider>
                  <OSStoreProvider>
                    <PerformanceBoundary><AppShell environment={pwaEnvironment}>{children}</AppShell></PerformanceBoundary>
                  </OSStoreProvider>
                </PhaseProvider>
              </WorkspaceBootstrapProvider>
            </PWAClient>
          </AuthProvider>
        </>}
      </body>
    </html>
  );
}
