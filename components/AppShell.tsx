"use client";
import { useEffect, useState, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { PhaseRouteGuard } from "@/components/PhaseRouteGuard";
import { RoleRouteGuard } from "@/components/RoleRouteGuard";
import { AppSidebar } from "@/components/AppSidebar";
import { BottomNav } from "@/components/os/BottomNav";
import { BusinessSwitcher } from "@/components/os/BusinessSwitcher";
import { formatHumanLabel } from "@/lib/os-format";
import { usePhase } from "@/lib/phase-context";
import { useOSStore } from "@/lib/os-store";
import { getRoleNavigation, getDefaultRouteForRole, normalizePersonaHref } from "@/lib/persona";

const SIDEBAR_COLLAPSED_KEY = "satvaseekr-sidebar-collapsed";

const workspaceName = (pathname: string, role: string) => {
  if (pathname === "/") {
    const defaultRoute = getDefaultRouteForRole(role);
    return getRoleNavigation(role).find((item) => item.href === defaultRoute)?.label || "Home";
  }
  const active = normalizePersonaHref(pathname);
  const navItem = getRoleNavigation(role).find((item) => item.href === active);
  if (navItem) return navItem.label;
  const first = pathname.split("/").filter(Boolean)[0] || "home";
  if (first === "flow") return "Operations Flow";
  if (first === "add") return "Purchase Entry";
  if (first === "products") return pathname.split("/").length > 2 ? "Product Passport" : "Products";
  if (first === "profiles") return "People";
  if (first === "sell" || first === "retail") return "Sales";
  if (first === "gst" || first === "finance" || first === "exports") return "Accounting";
  if (first === "inward" || first === "orders") return "Purchase";
  if (first === "jobwork" || first === "work") return "Production";
  if (first === "legacy" || first === "vocabulary") return "Settings";
  return formatHumanLabel(first);
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { activeUser } = useOSStore();
  const { isInternalMode } = usePhase();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => {
    try {
      setSidebarCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true");
    } catch {
      setSidebarCollapsed(false);
    }
  }, []);

  const updateSidebarCollapsed = (next: boolean) => {
    setSidebarCollapsed(next);
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
    } catch {
      // Local storage is an enhancement; the button should still work without it.
    }
  };

  const shellStyle = {
    "--satvaseekr-sidebar-width": sidebarCollapsed ? "5rem" : "16rem",
  } as CSSProperties;

  return (
    <div className="min-h-screen bg-paper" style={shellStyle}>
      <AppSidebar collapsed={sidebarCollapsed} onCollapsedChange={updateSidebarCollapsed} />
      <main className="pb-24 transition-[margin] duration-200 ease-out md:ml-[var(--satvaseekr-sidebar-width)] md:pb-0">
        <header className="sticky top-0 z-20 border-b border-border/70 bg-paper/90 px-4 py-2.5 backdrop-blur md:px-8">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-muted">Satvaseekr</p>
              <h1 className="font-display text-2xl text-ink md:text-3xl">{workspaceName(pathname, activeUser.role)}</h1>
            </div>
            <div className="flex items-center gap-2">
              {isInternalMode && <BusinessSwitcher />}
            </div>
          </div>
        </header>
        <div className="mx-auto w-full max-w-7xl px-4 py-5 md:px-8 md:py-6">
          <RoleRouteGuard pathname={pathname}>
            <PhaseRouteGuard pathname={pathname}>{children}</PhaseRouteGuard>
          </RoleRouteGuard>
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
