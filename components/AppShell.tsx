"use client";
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

  return (
    <div className="min-h-screen bg-paper">
      <AppSidebar />
      <main className="pb-24 md:ml-64 md:pb-0">
        <header className="sticky top-0 z-20 border-b border-ink/5 bg-paper/90 px-4 py-3 backdrop-blur md:px-8">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-seekr">Satvaseekr</p>
              <h1 className="font-display text-2xl text-ink md:text-3xl">{workspaceName(pathname, activeUser.role)}</h1>
            </div>
            <div className="flex items-center gap-2">
              {isInternalMode && <BusinessSwitcher />}
            </div>
          </div>
        </header>
        <div className="mx-auto w-full max-w-7xl px-4 py-5 md:px-8 md:py-8">
          <RoleRouteGuard pathname={pathname}>
            <PhaseRouteGuard pathname={pathname}>{children}</PhaseRouteGuard>
          </RoleRouteGuard>
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
