"use client";
import { Suspense, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ModuleNavigation, tabsFor } from "./ModuleNavigation";
import { LastScreenTracker } from './LastScreen';
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { googleSignInOn } from "@/lib/auth/google";
import { isJoinPath, isPublicAuthPath } from "@/lib/auth/onboarding";
import { canonicalAppHref, legacyRouteDestination } from "@/lib/threadflo/routes";
import { Screen, Empty } from "./ui";
import { HelpReport } from "@/components/observability/HelpReport";
import { OpsClientMonitor } from "@/components/observability/OpsClientMonitor";
import "./threadflo.css";
import "./navigation-feedback.css";
import "./retail/retail.css";
import "./foundation.css";
import "./prototype-fidelity.css";
import "./prototype-states.css";
import "./approved.css";
import "./corrections.css";
import "./final-redesign.css";

// The guard reads the operational store, which loads separately from the shell.
const RoleRouteGuard = dynamic(() => import("@/components/RoleRouteGuard").then((m) => m.RoleRouteGuard));

const nextRoutes:Record<string,string>={'/purchase':'/purchase/purchase-entry','/sales':'/sales/record-sale','/production':'/production/job-issue'};
export function ThreadfloShell({ children, environment }: { children: React.ReactNode; environment: "production" | "staging" | "local" }) {
  const auth=useAuth(), pathname=usePathname(),router=useRouter();
  const whatsapp=useWorkspaceBootstrap().data?.whatsapp,tabs=tabsFor(whatsapp);
  const [pendingTab,setPendingTab]=useState<string|null>(null);
  useEffect(()=>setPendingTab(null),[pathname]);
  useEffect(()=>{if(!pendingTab)return;const timer=setTimeout(()=>setPendingTab(null),12000);return()=>clearTimeout(timer);},[pendingTab]);
  const publicPage=isPublicAuthPath(pathname);
  const legacyDestination = legacyRouteDestination(pathname);
  useEffect(() => {
    const href = `${pathname}${window.location.search}${window.location.hash}`;
    if (legacyDestination) {
      router.replace(canonicalAppHref(href));
    } else if (auth.needsRecovery && !isJoinPath(pathname) && pathname !== "/auth/recovery" && pathname !== "/auth/reset-password") {
      router.replace("/auth/recovery");
    } else if (!publicPage && (auth.status === "unauthenticated" || auth.status === "session_expired")) {
      router.replace(pathname === "/" && googleSignInOn() ? "/welcome" : `/login?next=${encodeURIComponent(href)}`);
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
  const showTabs=/^\/(purchase|production|sales|products|more|intelligence)(\/|$)/.test(pathname)||pathname==="/"||/^\/whatsapp(\/(demand|people(\/[a-z]+)?|more))?$/.test(pathname);
  const migrated = showTabs || pathname.startsWith("/whatsapp/") || pathname.startsWith("/more/") || pathname.startsWith("/r/") || pathname.startsWith("/intelligence/") || pathname === "/search" || pathname === "/scan" || /^\/scan\/item\/[^/]+$/.test(pathname) || ["/purchase/purchase-entry","/purchase/purchase-returns","/production/job-issue","/production/job-receive","/production/godown-transfer","/sales/record-sale","/sales/sales-returns"].includes(pathname);
  if (legacyDestination) return <div className="tf-app"><div className="tf-loading" role="status">Opening threadflo…</div></div>;
  // Printable documents retain their document layout and existing access checks.
  // No operational page may fall back to the previous app shell.
  const printDocument = /^\/print\/[^/]+\/[^/]+$/.test(pathname);
  const showHelp = false; // Help remains in Settings, not an extra operational toolbar.
  const routeContent = printDocument ? <RoleRouteGuard pathname={pathname}>{children}</RoleRouteGuard>
    : migrated || publicPage || pathname === "/internal/ops" || pathname === "/internal/ops/bridge" || pathname === "/internal/research" || pathname === "/internal/communication-lab" || pathname === "/internal/geography" || pathname === "/internal/intelligence/external" || pathname.startsWith("/internal/intelligence/external/") || /^\/products\/[^/]+\/passport$/.test(pathname) ? children
    : <Screen title="Page not found" back="/" detail><Empty title="This page is unavailable"/><Link className="tf-button tf-primary" href="/">Go to home</Link></Screen>;
  const taskScreen=['/purchase/purchase-entry','/purchase/purchase-returns','/sales/history','/sales/drafts','/sales/picks','/sales/services','/sales/orders/fulfilment','/sales/orders/online/order','/sales/orders/online/record','/sales/orders/online/waybill','/sales/corrections','/sales/sales-returns'].includes(pathname)||/^\/more\/(products|staff|karigars|suppliers|customers|parties|locations|purchases|production|stock-movements|naming-logic|integrations|settings|setup|team)(\/|$)/.test(pathname);
  const navigationVisible = showTabs && !publicPage && !printDocument && !taskScreen;
  const prototypeSurface=/^\/(purchase|production)(\/|$)/.test(pathname)?`tf-prototype tf-prototype-${pathname.startsWith('/purchase')?'purchase':'production'}`:'';
  // Isolated Suspense keeps query tracking from suspending the app shell.
  const content=<><Suspense fallback={null}><LastScreenTracker/></Suspense>{routeContent}</>;
  return <div className={`tf-app tf-approved ${prototypeSurface} ${navigationVisible ? "tf-has-navigation" : ""} ${(/^\/(purchase|sales|products)(\/|$)/.test(pathname)||pathname.startsWith('/more/item-master'))?"tf-retail":""}`}>{publicPage || auth.status==="authenticated" ? <>{environment !== "production" && <div className="tf-environment tf-cap print:hidden">{environment === "staging" ? "Staging" : "Local preview"}</div>}{pendingTab?<div className="tf-nav-pending" role="status"><h1>{tabs.find(t=>t.href===pendingTab)?.label}</h1><p>Opening…</p><div/><div/><div/></div>:null}<div className="tf-route-content" hidden={Boolean(pendingTab)}>{showHelp?<div className="tf-help-bar"><HelpReport/></div>:null}<Suspense fallback={<div className="tf-loading" role="status">Opening screen…</div>}>{content}</Suspense></div>{navigationVisible?<ModuleNavigation tabs={tabs} pathname={pathname} pending={pendingTab} onNavigate={setPendingTab}/>:null}<OpsClientMonitor/></>:<div className="tf-loading" role="status">Opening threadflo…</div>}</div>;
}
