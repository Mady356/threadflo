"use client";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { usePhase } from "@/lib/phase-context";
import { PhaseBanner } from "@/components/PhaseBanner";
import { PhaseRouteGuard } from "@/components/PhaseRouteGuard";
import { AppSidebar } from "@/components/AppSidebar";
import { BottomNav } from "@/components/os/BottomNav";
import { BusinessSwitcher } from "@/components/os/BusinessSwitcher";
import { formatHumanLabel } from "@/lib/os-format";

const workspaceName = (pathname: string) => {
  if (pathname === "/") return "Home";
  const first = pathname.split("/").filter(Boolean)[0] || "home";
  if (first === "add") return "Purchase Entry";
  if (first === "products") return "Product Passport";
  if (first === "sell" || first === "retail") return "Sales";
  if (first === "gst" || first === "finance" || first === "exports") return "Accounting";
  if (first === "inward" || first === "orders") return "Purchase";
  if (first === "jobwork" || first === "work") return "Production";
  if (first === "legacy" || first === "vocabulary") return "Settings";
  return formatHumanLabel(first);
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { config } = usePhase();

  if (pathname === "/messages") {
    return <PhaseRouteGuard pathname={pathname}>{children}</PhaseRouteGuard>;
  }

  return (
    <div className="min-h-screen bg-paper">
      <AppSidebar />
      <main className="pb-24 md:ml-64 md:pb-0">
        <header className="sticky top-0 z-20 border-b border-ink/5 bg-paper/90 px-4 py-3 backdrop-blur md:px-8">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-seekr">Satvaseekr OS</p>
              <h1 className="font-display text-2xl text-ink md:text-3xl">{workspaceName(pathname)}</h1>
            </div>
            <div className="flex items-center gap-2"><span className="hidden rounded-full bg-mist px-3 py-1 text-xs font-bold text-ink/55 md:inline">{config.name}</span><BusinessSwitcher /><Link href="/purchase?tab=inventory_master" className="hidden rounded-full bg-ink px-4 py-2 text-sm font-black text-white md:inline-flex">New entry</Link></div>
          </div>
        </header>
        <div className="mx-auto w-full max-w-7xl px-4 py-5 md:px-8 md:py-8">
          <PhaseBanner />
          <PhaseRouteGuard pathname={pathname}>{children}</PhaseRouteGuard>
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
