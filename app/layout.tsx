import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { AuthProvider } from "@/lib/auth";
import { OSStoreProvider } from "@/lib/os-store";
import { PhaseProvider } from "@/lib/phase-context";

export const metadata: Metadata = {
  title: "Satvaseekr OS",
  description: "Product passport operating system for textile businesses",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    title: "Satvaseekr",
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
  themeColor: "#3F6F5A",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          <PhaseProvider>
            <OSStoreProvider>
              <AppShell>{children}</AppShell>
            </OSStoreProvider>
          </PhaseProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
