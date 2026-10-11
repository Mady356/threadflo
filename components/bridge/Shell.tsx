"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ArrowUpRight, BookOpenText, ChevronDown, Home, LogOut, Monitor, Printer, Settings } from "lucide-react";
import { initials } from "@/lib/bridge/format";
import type { BridgeContext } from "@/lib/bridge/types";
import { ToastProvider } from "./ui";

const NAV = [
  { href: "/", label: "Home", short: "Home", icon: Home },
  { href: "/printers", label: "Printers & Queue", short: "Printers & Queue", icon: Printer },
  { href: "/erp", label: "ERP & Accounting", short: "ERP", icon: BookOpenText },
];

export function Wordmark() {
  return <span className="br-wordmark" aria-label="threadflo">thread<span>flo</span></span>;
}

function useBridgePath() {
  const raw = usePathname() || "/";
  return raw.replace(/^\/bridge(?=\/|$)/, "") || "/";
}

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

export function BridgeShell({ ctx, appOrigin, failed, children }: { ctx: BridgeContext; appOrigin: string; failed: number; children: ReactNode }) {
  const path = useBridgePath();
  const openThreadflo = `${appOrigin}/`;
  return (
    <ToastProvider>
      <div className="br-root">
        <div className="br-shell">
          <aside className="br-side" aria-label="Bridge navigation">
            <Link href="/" aria-label="Bridge home"><Wordmark /><span className="br-wordmark-sub">Bridge</span></Link>
            <nav className="br-nav">
              {NAV.map(({ href, label, icon: Icon }) => (
                <Link key={href} href={href} aria-current={isActive(path, href) ? "page" : undefined}>
                  <Icon />{label}
                </Link>
              ))}
            </nav>
            <Link className="br-side-link" style={{ marginTop: "auto" }} href="/settings"><Settings />Settings</Link>
            <hr className="br-side-rule" />
            <a className="br-side-link" href={openThreadflo} target="_blank" rel="noreferrer">Open Threadflo <ArrowUpRight /></a>
          </aside>

          <div className="br-main">
            <div className="br-topbar">
              <Link href="/" aria-label="Bridge home"><Wordmark /></Link>
              <details className="br-org">
                <summary aria-label={`Organisation: ${ctx.businessName}`}>
                  <span className="br-org-mark">{initials(ctx.businessName)}</span>{ctx.businessName}<ChevronDown />
                </summary>
                <div className="br-popover">
                  <div className="br-popover-head"><strong>{ctx.businessName}</strong><span>{ctx.userName} · {ctx.role}</span></div>
                  <Link href="/settings"><Settings />Bridge settings</Link>
                  <Link href="/devices"><Monitor />Paired computers</Link>
                  <Link href="/activity">History{failed > 0 ? ` · ${failed} need attention` : ""}</Link>
                  <a href={openThreadflo} target="_blank" rel="noreferrer"><ArrowUpRight />Open Threadflo</a>
                  <a href="/logout"><LogOut />Sign out</a>
                </div>
              </details>
            </div>
            <main className="br-content">{!ctx.userId ? <div className="br-callout">Local demonstration · fictional records and simulated devices · no real printing or ERP transactions</div> : null}{children}</main>
          </div>
        </div>

        <nav className="br-mobile-tabbar" aria-label="Bridge navigation">
          {NAV.map(({ href, short, icon: Icon }) => (
            <Link key={href} href={href} aria-current={isActive(path, href) ? "page" : undefined}>
              <Icon />{short}
            </Link>
          ))}
        </nav>
      </div>
    </ToastProvider>
  );
}

/** Shown on phones for pages that are really meant for a computer. */
export function DesktopNote({ children = "Setup is easiest on a computer. You can still check status and retry jobs from your phone." }: { children?: ReactNode }) {
  return <div className="br-callout br-desktop-note"><Monitor />{children}</div>;
}
