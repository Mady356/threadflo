import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { AppStoreProvider } from "@/lib/store";
import { OSStoreProvider } from "@/lib/os-store";
import { PhaseProvider } from "@/lib/phase-context";

export const metadata: Metadata = { title: "Satvaseekr OS", description: "OS-first workflow system for Indian ethnic wear SMBs" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <PhaseProvider>
          <AppStoreProvider>
            <OSStoreProvider>
              <AppShell>{children}</AppShell>
            </OSStoreProvider>
          </AppStoreProvider>
        </PhaseProvider>
      </body>
    </html>
  );
}
