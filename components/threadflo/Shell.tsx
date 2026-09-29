"use client";
import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, Menu, Package, Scissors, ShoppingBag } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { PWAClient } from "@/components/pwa/PWAClient";
import { RoleRouteGuard } from "@/components/RoleRouteGuard";
import { isPublicAuthPath } from "@/lib/auth/onboarding";
import { canonicalAppHref, legacyRouteDestination } from "@/lib/threadflo/routes";
import { Screen, Empty } from "./ui";
import "./threadflo.css";

const declaredEnv = process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV;
const databaseRef = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").match(/https:\/\/([a-z0-9]+)\.supabase\.co/i)?.[1] || "";
function StagingMark() {
  if (declaredEnv !== "staging") return null;
  return <div role="status" className="tf-cap print:hidden" style={{ textAlign: "center", padding: "6px 12px 0" }}>Staging database {databaseRef}</div>;
}
const tabs = [{href:"/purchase",label:"Purchase",icon:Package},{href:"/production",label:"Production",icon:Scissors},{href:"/sales",label:"Sales",icon:ShoppingBag},{href:"/intelligence",label:"Intelligence",icon:BarChart3},{href:"/more",label:"More",icon:Menu}];
const primaryRoutes = [
  ...tabs.map(tab => tab.href),
  "/purchase/purchase-entry",
  "/purchase/purchase-returns",
  "/production/job-issue",
  "/production/job-receive",
  "/production/godown-transfer",
  "/sales/record-sale",
  "/sales/sales-returns",
];
export function ThreadfloShell({children}:{children:React.ReactNode}) {
  const auth=useAuth(), pathname=usePathname(),router=useRouter();
  const publicPage=isPublicAuthPath(pathname);
  const legacyDestination = legacyRouteDestination(pathname);
  useEffect(() => {
    const href = `${pathname}${window.location.search}${window.location.hash}`;
    if (legacyDestination) {
      router.replace(canonicalAppHref(href));
    } else if (auth.needsRecovery && pathname !== "/auth/recovery" && pathname !== "/auth/reset-password") {
      router.replace("/auth/recovery");
    } else if (!publicPage && (auth.status === "unauthenticated" || auth.status === "session_expired")) {
      router.replace(`/login?next=${encodeURIComponent(href)}`);
    }
  }, [auth.needsRecovery, auth.status, pathname, publicPage, legacyDestination, router]);
  useEffect(() => {
    if (auth.status !== "authenticated") return;
    let cancelled = false;
    const warm = async () => {
      for (const href of primaryRoutes) {
        if (cancelled) return;
        router.prefetch(href);
        // Next disables automatic link prefetching in development. Warm each
        // route after the first screen is interactive so a click does not pay
        // the compiler cost.
        if (process.env.NODE_ENV === "development") {
          await fetch(href, { credentials: "include" }).then(response => response.body?.cancel()).catch(() => undefined);
        }
      }
    };
    const browser = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const idleId = browser.requestIdleCallback?.(() => void warm(), { timeout: 2000 });
    const timerId = idleId === undefined ? window.setTimeout(() => void warm(), 500) : undefined;
    return () => {
      cancelled = true;
      if (idleId !== undefined) browser.cancelIdleCallback?.(idleId);
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [auth.status, router]);
  const showTabs=["/","/purchase","/production","/sales","/intelligence","/more"].includes(pathname);
  const migrated = showTabs || pathname.startsWith("/more/") || pathname.startsWith("/r/") || pathname.startsWith("/intelligence/") || pathname === "/search" || ["/purchase/purchase-entry","/purchase/purchase-returns","/production/job-issue","/production/job-receive","/production/godown-transfer","/sales/record-sale","/sales/sales-returns"].includes(pathname);
  if (legacyDestination) return <div className="tf-app"><div className="tf-loading" role="status">Opening threadflo…</div></div>;
  // Printable documents retain their document layout and existing access checks.
  // No operational page may fall back to the previous app shell.
  const printDocument = /^\/print\/[^/]+\/[^/]+$/.test(pathname);
  const content = printDocument ? <RoleRouteGuard pathname={pathname}>{children}</RoleRouteGuard>
    : migrated || publicPage ? children
    : <Screen title="Page not found" back="/" detail><Empty title="This page is unavailable"/><Link className="tf-button tf-primary" href="/">Go to home</Link></Screen>;
  return <div className={`tf-app ${(pathname === "/more/vision-lab" || pathname === "/sales/record-sale" || pathname === "/intelligence") ? "tf-app-wide" : ""}`}>{publicPage || auth.status==="authenticated" ? <><StagingMark/>{content}{showTabs?<nav className="tf-tabbar" aria-label="Main navigation">{tabs.map(({href,label,icon:Icon})=><Link key={href} href={href} prefetch={true} className="tf-tab" aria-current={pathname===href?"page":undefined}><Icon/>{label}</Link>)}</nav>:null}<PWAClient/></>:<div className="tf-loading" role="status">Opening threadflo…</div>}</div>;
}
