import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { AuthProvider } from "@/lib/auth";
import { BRAND } from "@/lib/branding";
import { OSStoreProvider } from "@/lib/os-store";
import { WorkspaceBootstrapProvider } from "@/lib/workspace-bootstrap";
import { PhaseProvider } from "@/lib/phase-context";
import { PerformanceDiagnostics,PerformanceBoundary } from '@/components/PerformanceDiagnostics';

export const metadata: Metadata = {
  title: BRAND.documentTitle,
  description: BRAND.tagline,
  manifest: "/manifest.json",
  openGraph: {
    title: BRAND.name,
    description: BRAND.tagline,
    siteName: BRAND.name,
    type: "website",
  },
  twitter: {
    card: "summary",
    title: BRAND.name,
    description: BRAND.tagline,
  },
  appleWebApp: {
    capable: true,
    title: BRAND.appName,
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FAFAF8",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <PerformanceDiagnostics/>
        <AuthProvider>
          <WorkspaceBootstrapProvider>
            <PhaseProvider>
              <OSStoreProvider>
                <PerformanceBoundary><AppShell>{children}</AppShell></PerformanceBoundary>
              </OSStoreProvider>
            </PhaseProvider>
          </WorkspaceBootstrapProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
