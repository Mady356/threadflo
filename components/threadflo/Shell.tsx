"use client";
import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, Menu, Package, Scissors, ShoppingBag } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { PWAClient } from "@/components/pwa/PWAClient";
import { LegacyAppShell } from "@/components/LegacyAppShell";
import "./threadflo.css";
const tabs = [{href:"/purchase",label:"Purchase",icon:Package},{href:"/production",label:"Production",icon:Scissors},{href:"/sales",label:"Sales",icon:ShoppingBag},{href:"/intelligence",label:"Intelligence",icon:BarChart3},{href:"/more",label:"More",icon:Menu}];
export function ThreadfloShell({children}:{children:React.ReactNode}) {
  const auth=useAuth(), pathname=usePathname(),router=useRouter();
  const publicPage=["/login","/signup","/logout"].includes(pathname);
  useEffect(()=>{if(!publicPage && (auth.status==="unauthenticated"||auth.status==="session_expired")) router.replace(`/login?next=${encodeURIComponent(pathname)}`)},[auth.status,pathname,publicPage,router]);
  const showTabs=["/","/purchase","/production","/sales","/intelligence","/more"].includes(pathname);
  const migrated = showTabs || pathname.startsWith("/more/") || pathname.startsWith("/r/") || pathname.startsWith("/intelligence/") || pathname === "/search" || ["/purchase/purchase-entry","/purchase/purchase-returns","/production/job-issue","/production/job-receive","/production/godown-transfer","/sales/record-sale","/sales/sales-returns"].includes(pathname);
  if (!migrated) return <LegacyAppShell>{children}</LegacyAppShell>;
  return <div className="tf-app">{publicPage || auth.status==="authenticated" ? <>{children}{showTabs?<nav className="tf-tabbar" aria-label="Main navigation">{tabs.map(({href,label,icon:Icon})=><Link key={href} href={href} className="tf-tab" aria-current={pathname===href?"page":undefined}><Icon/>{label}</Link>)}</nav>:null}<PWAClient/></>:<div className="tf-loading" role="status">Opening threadflo…</div>}</div>;
}
