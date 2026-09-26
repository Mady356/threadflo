"use client";
import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, Menu, Package, Scissors, ShoppingBag } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { PWAClient } from "@/components/pwa/PWAClient";
import { RoleRouteGuard } from "@/components/RoleRouteGuard";
import { canonicalAppHref, legacyRouteDestination } from "@/lib/threadflo/routes";
import { Screen, Empty } from "./ui";
import "./threadflo.css";
const tabs = [{href:"/purchase",label:"Purchase",icon:Package},{href:"/production",label:"Production",icon:Scissors},{href:"/sales",label:"Sales",icon:ShoppingBag},{href:"/intelligence",label:"Intelligence",icon:BarChart3},{href:"/more",label:"More",icon:Menu}];
export function ThreadfloShell({children}:{children:React.ReactNode}) {
  const auth=useAuth(), pathname=usePathname(),router=useRouter();
  const publicPage=["/login","/signup","/logout","/welcome"].includes(pathname) || pathname.startsWith("/join/");
  const legacyDestination = legacyRouteDestination(pathname);
  useEffect(() => {
    const href = `${pathname}${window.location.search}${window.location.hash}`;
    if (legacyDestination) {
      router.replace(canonicalAppHref(href));
    } else if (!publicPage && (auth.status === "unauthenticated" || auth.status === "session_expired")) {
      router.replace(`/welcome?next=${encodeURIComponent(href)}`);
    }
  }, [auth.status, pathname, publicPage, legacyDestination, router]);
  const showTabs=["/","/purchase","/production","/sales","/intelligence","/more"].includes(pathname);
  const migrated = showTabs || pathname.startsWith("/more/") || pathname.startsWith("/r/") || pathname.startsWith("/intelligence/") || pathname.startsWith("/production/jobs/") || pathname === "/search" || ["/purchase/purchase-entry","/purchase/purchase-returns","/production/job-issue","/production/job-receive","/production/godown-transfer","/sales/record-sale","/sales/sales-returns"].includes(pathname);
  if (legacyDestination) return <div className="tf-app"><div className="tf-loading" role="status">Opening threadflo…</div></div>;
  // Printable documents retain their document layout and existing access checks.
  // No operational page may fall back to the previous app shell.
  const printDocument = /^\/print\/[^/]+\/[^/]+$/.test(pathname);
  const content = printDocument ? <RoleRouteGuard pathname={pathname}>{children}</RoleRouteGuard>
    : migrated || publicPage ? children
    : <Screen title="Page not found" back="/" detail><Empty title="This page is unavailable"/><Link className="tf-button tf-primary" href="/">Go to home</Link></Screen>;
  return <div className={`tf-app ${pathname === "/more/vision-lab" ? "tf-app-wide" : ""}`}>{publicPage || auth.status==="authenticated" ? <>{content}{showTabs?<nav className="tf-tabbar" aria-label="Main navigation">{tabs.map(({href,label,icon:Icon})=><Link key={href} href={href} className="tf-tab" aria-current={pathname===href?"page":undefined}><Icon/>{label}</Link>)}</nav>:null}<PWAClient/></>:<div className="tf-loading" role="status">Opening threadflo…</div>}</div>;
}
