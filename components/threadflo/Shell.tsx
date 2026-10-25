"use client";
import { Suspense, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, Menu, Package, Scissors, ShoppingBag } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { PWAClient } from "@/components/pwa/PWAClient";
import { isPublicAuthPath } from "@/lib/auth/onboarding";
import { canonicalAppHref, legacyRouteDestination } from "@/lib/threadflo/routes";
import { Screen, Empty } from "./ui";
import { HelpReport } from "@/components/observability/HelpReport";
import { OpsClientMonitor } from "@/components/observability/OpsClientMonitor";
import "./threadflo.css";
import "./navigation-feedback.css";
import "./retail/retail.css";

// The guard reads the operational store, which loads separately from the shell.
const RoleRouteGuard = dynamic(() => import("@/components/RoleRouteGuard").then((m) => m.RoleRouteGuard));

const declaredEnv = process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV;
const databaseRef = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").match(/https:\/\/([a-z0-9]+)\.supabase\.co/i)?.[1] || "";
function StagingMark() {
  if (declaredEnv !== "staging") return null;
  return <div role="status" className="tf-cap print:hidden" style={{ textAlign: "center", padding: "6px 12px 0" }}>Staging database {databaseRef}</div>;
}
const tabs = [{href:"/purchase",label:"Purchase",icon:Package},{href:"/production",label:"Production",icon:Scissors},{href:"/sales",label:"Sales",icon:ShoppingBag},{href:"/intelligence",label:"Intelligence",icon:BarChart3},{href:"/more",label:"More",icon:Menu}];
const nextRoutes:Record<string,string>={'/purchase':'/purchase/purchase-entry','/sales':'/sales/record-sale','/production':'/production/job-issue'};
export function ThreadfloShell({children}:{children:React.ReactNode}) {
  const auth=useAuth(), pathname=usePathname(),router=useRouter();
  const [pendingTab,setPendingTab]=useState<string|null>(null);
  useEffect(()=>setPendingTab(null),[pathname]);
  useEffect(()=>{if(!pendingTab)return;const timer=setTimeout(()=>setPendingTab(null),12000);return()=>clearTimeout(timer);},[pendingTab]);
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
    // Navigation tabs prefetch their own code. Only warm the likely next form;
    // never fetch full HTML just to compile unrelated development routes.
    const href=nextRoutes[pathname];if(!href||process.env.NODE_ENV==='development')return;
    const warm=()=>router.prefetch(href);
    const browser = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const idleId = browser.requestIdleCallback?.(() => void warm(), { timeout: 2000 });
    const timerId = idleId === undefined ? window.setTimeout(() => void warm(), 500) : undefined;
    return () => {
      if (idleId !== undefined) browser.cancelIdleCallback?.(idleId);
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [auth.status, pathname, router]);
  const showTabs=pathname.startsWith('/intelligence/')||["/","/purchase","/production","/sales","/intelligence","/more"].includes(pathname)||(pathname.startsWith('/purchase/')||pathname.startsWith('/sales/')||pathname.startsWith('/products/'));
  const migrated = showTabs || pathname.startsWith("/more/") || pathname.startsWith("/r/") || pathname.startsWith("/intelligence/") || pathname === "/search" || ["/purchase/purchase-entry","/purchase/purchase-returns","/production/job-issue","/production/job-receive","/production/godown-transfer","/sales/record-sale","/sales/sales-returns"].includes(pathname);
  if (legacyDestination) return <div className="tf-app"><div className="tf-loading" role="status">Opening threadflo…</div></div>;
  // Printable documents retain their document layout and existing access checks.
  // No operational page may fall back to the previous app shell.
  const printDocument = /^\/print\/[^/]+\/[^/]+$/.test(pathname);
  const showHelp = !publicPage && !printDocument && auth.status === "authenticated" && pathname !== "/more" && pathname !== "/internal/ops";
  const content = printDocument ? <RoleRouteGuard pathname={pathname}>{children}</RoleRouteGuard>
    : migrated || publicPage || pathname === "/internal/ops" || /^\/products\/[^/]+\/passport$/.test(pathname) ? children
    : <Screen title="Page not found" back="/" detail><Empty title="This page is unavailable"/><Link className="tf-button tf-primary" href="/">Go to home</Link></Screen>;
  return <div className={`tf-app ${(/^\/(purchase|sales|products)(\/|$)/.test(pathname)||pathname.startsWith('/more/item-master'))?"tf-retail":""}`}>{publicPage || auth.status==="authenticated" ? <><StagingMark/>{pendingTab?<div className="tf-nav-pending" role="status"><h1>{tabs.find(t=>t.href===pendingTab)?.label}</h1><p>Opening…</p><div/><div/><div/></div>:null}<div className="tf-route-content" hidden={Boolean(pendingTab)}>{showHelp?<div className="tf-help-bar"><HelpReport/></div>:null}<Suspense fallback={<div className="tf-loading" role="status">Opening screen…</div>}>{content}</Suspense></div>{showTabs?<nav className="tf-tabbar" aria-label="Main navigation">{tabs.map(({href,label,icon:Icon})=><Link key={href} href={href} prefetch={true} className="tf-tab" onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&e.button===0&&pathname!==href)setPendingTab(href);}} aria-current={(pendingTab?pendingTab===href:pathname===href||pathname.startsWith(`${href}/`)||(href==="/more"&&pathname.startsWith("/products/")))?"page":undefined}><Icon/>{label}</Link>)}</nav>:null}<OpsClientMonitor/><PWAClient/></>:<div className="tf-loading" role="status">Opening threadflo…</div>}</div>;
}
