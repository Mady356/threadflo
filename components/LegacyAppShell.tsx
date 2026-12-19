"use client";
import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Laptop, Loader2, ScanLine, Search, Smartphone, X } from "lucide-react";
import { MasterSearch } from "@/components/os/MasterSearch";
import { PhaseRouteGuard } from "@/components/PhaseRouteGuard";
import { RoleRouteGuard } from "@/components/RoleRouteGuard";
import { AppSidebar } from "@/components/AppSidebar";
import { BottomNav } from "@/components/os/BottomNav";
import { PWAClient } from "@/components/pwa/PWAClient";
import { EnvironmentBanner } from "@/components/demo/EnvironmentBanner";
import { PersonaPreviewSwitcher } from "@/components/person-layout/PersonaPreviewSwitcher";
import { OwnerWorkspaceSwitch } from "@/components/owner/OwnerWorkspaceSwitch";
import { useAuth } from "@/lib/auth";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { getRoleNavigation, normalizePersonaHref } from "@/lib/persona";
import { useWorkerFormMode, type WorkerFormMode } from "@/lib/worker-form-mode";
import { BRAND, openingBrandMessage } from "@/lib/branding";

const SIDEBAR_COLLAPSED_KEY = "satvaseekr-sidebar-collapsed";
const PUBLIC_SHELL_PATHS = new Set(["/login", "/signup", "/logout"]);

const workspaceName = (pathname: string, role: string) => {
  if (pathname === "/owner" || pathname.startsWith("/owner/")) {
    // Single chrome label — page titles live in Owner page content.
    return "Owner";
  }
  if (pathname === "/" || pathname === "/my-work") return "My Work";
  const active = normalizePersonaHref(pathname);
  const navItem = getRoleNavigation(role).find((item) => item.href === active);
  if (navItem) return navItem.label;
  const first = pathname.split("/").filter(Boolean)[0] || "home";
  if (first === "flow") return "Operations Flow";
  if (first === "add") return "Purchase Entry";
  if (first === "master") return "Master";
  if (first === "products") return pathname.split("/").length > 2 ? (["owner", "admin", "manager"].includes(role) ? "Product Passport" : "Item Details") : "Products";
  if (first === "profiles") return "People";
  if (first === "sell" || first === "retail") return "Sales";
  if (first === "gst" || first === "finance" || first === "exports") return "Accounting";
  if (first === "inward" || first === "orders") return "Purchase";
  if (first === "jobwork" || first === "work") return "Production";
  if (first === "legacy" || first === "vocabulary") return "Settings";
  if (first === "scan") return "Item Scan";
  return formatHumanLabel(first);
};

function WorkerFormModeSwitch() {
  const { mode, setMode } = useWorkerFormMode();
  const modes: Array<{ value: WorkerFormMode; label: string; icon: React.ReactNode }> = [
    { value: "laptop", label: "Laptop", icon: <Laptop size={14} /> },
    { value: "phone", label: "Phone", icon: <Smartphone size={14} /> },
  ];

  return (
    <div className="inline-flex items-center rounded-xl border border-border/70 bg-card p-0.5" aria-label="Device preview">
      {modes.map((entry) => {
        const active = mode === entry.value;
        return (
          <button
            key={entry.value}
            type="button"
            aria-pressed={active}
            onClick={() => setMode(entry.value)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition ${
              active ? "bg-sageSoft text-sageDark" : "text-muted hover:bg-surface hover:text-ink"
            }`}
          >
            {entry.icon}
            <span className="hidden sm:inline">{entry.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function LegacyAppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const auth = useAuth();
  const { activeUser } = useOSStore();
  const { isPhoneMode, hydrated: modeHydrated } = useWorkerFormMode();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [masterSearchOpen, setMasterSearchOpen] = useState(false);
  const isPublicShell = PUBLIC_SHELL_PATHS.has(pathname);
  const authReady = auth.status === "authenticated";
  const isOwnerPath = pathname === "/owner" || pathname.startsWith("/owner/");
  const showWorkerFormMode = pathname === "/" || pathname.startsWith("/my-work") || isOwnerPath;
  const mobileWorkerShell = modeHydrated && isPhoneMode && (pathname === "/" || pathname.startsWith("/my-work"));
  const mobileOwnerShell = modeHydrated && isPhoneMode && isOwnerPath;
  const authBlocking = !isPublicShell && (
    auth.status === "loading"
    || auth.status === "unauthenticated"
    || auth.status === "session_expired"
  );

  useEffect(() => {
    try {
      setSidebarCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true");
    } catch {
      setSidebarCollapsed(false);
    }
  }, []);

  useEffect(() => {
    if (isPublicShell) return;
    if (auth.status !== "unauthenticated" && auth.status !== "session_expired") return;
    const next = `${window.location.pathname}${window.location.search}`;
    router.replace(`/login?next=${encodeURIComponent(next)}`);
  }, [auth.status, isPublicShell, router]);

  const updateSidebarCollapsed = (next: boolean) => {
    setSidebarCollapsed(next);
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
    } catch {
      // preference only
    }
  };

  if (isPublicShell) return <div className="min-h-screen bg-paper">{children}</div>;

  const shellStyle = {
    "--satvaseekr-sidebar-width": sidebarCollapsed ? "5rem" : "16rem",
    "--threadflo-sidebar-width": sidebarCollapsed ? "5rem" : "16rem",
  } as CSSProperties;

  if (mobileWorkerShell || mobileOwnerShell) {
    return (
      <div className="min-h-screen bg-paper" style={shellStyle}>
        {authBlocking && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-paper px-4">
            <div className="flex items-center gap-3 rounded-2xl bg-card p-5 text-sm font-medium text-ink shadow-soft ring-1 ring-border">
              <Loader2 className="animate-spin text-sage" size={18} />
              {openingBrandMessage()}
            </div>
          </div>
        )}
        <div className={authReady ? "min-h-screen" : "hidden"} aria-hidden={!authReady}>
          <div className="fixed left-3 top-3 z-[60] flex items-center gap-2">
            <OwnerWorkspaceSwitch />
            <WorkerFormModeSwitch />
          </div>
          <RoleRouteGuard pathname={pathname}>
            <PhaseRouteGuard pathname={pathname}>{children}</PhaseRouteGuard>
          </RoleRouteGuard>
          <PWAClient releaseId={process.env.THREADFLO_PWA_BUILD_ID ?? "development"}>{null}</PWAClient>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-paper" style={shellStyle}>
      {authBlocking && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-paper px-4">
          <div className="flex items-center gap-3 rounded-2xl bg-card p-5 text-sm font-medium text-ink shadow-soft ring-1 ring-border">
            <Loader2 className="animate-spin text-sage" size={18} />
            {openingBrandMessage()}
          </div>
        </div>
      )}

      <div className={authReady ? "min-h-screen" : "hidden"} aria-hidden={!authReady}>
        <EnvironmentBanner />
        <AppSidebar
          collapsed={sidebarCollapsed}
          onCollapsedChange={updateSidebarCollapsed}
          businessLabel={auth.user?.businessName}
          ownerMode={isOwnerPath}
        />
        <main className="pb-24 transition-[margin] duration-200 ease-out md:ml-[var(--satvaseekr-sidebar-width)] md:pb-0">
          <header className="sticky top-0 z-20 border-b border-border/70 bg-paper/90 px-4 py-2.5 backdrop-blur md:px-8">
            <div className="flex items-center justify-between gap-4">
              {!isOwnerPath ? <div>
                <p className="text-xs font-medium text-muted">{BRAND.name}</p>
                <h1 className="font-display text-2xl text-ink md:text-3xl">{workspaceName(pathname, activeUser.role)}</h1>
              </div> : <div className="hidden md:block" />}
              <div className={`flex flex-wrap items-center gap-2 ${isOwnerPath ? "owner-toolbar ml-auto" : ""}`}>
                <OwnerWorkspaceSwitch />
                {!isOwnerPath ? <PersonaPreviewSwitcher /> : null}
                {showWorkerFormMode && <WorkerFormModeSwitch />}
                <button type="button" onClick={() => setMasterSearchOpen((open) => !open)} aria-label="Master search" className="grid h-9 w-9 place-items-center rounded-xl bg-card text-ink ring-1 ring-border/70 hover:bg-surface">{masterSearchOpen ? <X size={16} /> : <Search size={16} />}</button>
                {!isOwnerPath ? (
                  <Link href="/scan" aria-label="Scan barcode" className="grid h-9 w-9 place-items-center rounded-xl bg-card text-ink ring-1 ring-border/70 hover:bg-surface"><ScanLine size={16} /></Link>
                ) : null}
                <div className="hidden rounded-xl bg-card px-3 py-2 text-right ring-1 ring-border/70 sm:block">
                  <p className="max-w-[180px] truncate text-xs font-semibold text-ink">{auth.user?.name || auth.user?.email}</p>
                  <p className="max-w-[180px] truncate text-[11px] font-medium text-muted">
                    {[auth.user?.businessName, auth.user?.role ? formatHumanLabel(auth.user.role) : null].filter(Boolean).join(" · ") || "Signed in"}
                  </p>
                </div>
                <Link href="/logout" className="inline-flex min-h-9 items-center rounded-xl bg-card px-3 text-xs font-semibold text-ink ring-1 ring-border/70 hover:bg-surface">Logout</Link>
              </div>
            </div>
            {masterSearchOpen && <div className="absolute left-4 right-4 top-full mt-2 max-h-[70vh] overflow-y-auto rounded-xl bg-paper p-1 shadow-soft ring-1 ring-border md:left-auto md:right-8 md:w-[620px]"><MasterSearch compact /></div>}
          </header>
          <div className={`mx-auto w-full px-4 py-5 md:px-8 md:py-6 ${isOwnerPath ? "max-w-[1480px]" : "max-w-7xl"}`}>
            <RoleRouteGuard pathname={pathname}>
              <PhaseRouteGuard pathname={pathname}>{children}</PhaseRouteGuard>
            </RoleRouteGuard>
          </div>
        </main>
        {!isOwnerPath ? <BottomNav /> : null}
        <PWAClient releaseId={process.env.THREADFLO_PWA_BUILD_ID ?? "development"}>{null}</PWAClient>
      </div>
    </div>
  );
}
