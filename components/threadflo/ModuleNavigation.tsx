"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Menu, Package, Scissors, ShoppingBag } from "lucide-react";
import {ApprovedIcon} from './ApprovedIcon';

export const MODULES = [
  { href: "/purchase", label: "Purchase", icon: Package },
  { href: "/production", label: "Production", icon: Scissors },
  { href: "/sales", label: "Sales", icon: ShoppingBag },
  { href: "/more", label: "More", icon: Menu },
] as const;
export function activeModule(pathname: string) {
  if (/^\/(more|products|intelligence)(\/|$)/.test(pathname)) return "/more";
  return MODULES.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`))?.href;
}
export function ModuleNavigation({ pathname, pending, onNavigate }: {
  pathname: string; pending: string | null; onNavigate: (href: string) => void;
}) {
  const current = pending || activeModule(pathname);
  const prefetch = useIdlePrefetch();
  return <nav className="tf-tabbar" aria-label="Main navigation">
    {MODULES.map(({ href, label, icon: Icon }) => <Link key={href} href={href} prefetch={prefetch}
      className="tf-tab" aria-current={current === href ? "page" : undefined}
      onClick={event => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0 && pathname !== href) onNavigate(href);
      }}><ApprovedIcon name={label.toLowerCase() as 'purchase'|'production'|'sales'|'more'} active={current===href}/>{label}</Link>)}
  </nav>;
}

/**
 * The tabs prefetch the other modules once the opened screen has had its turn. Prefetching
 * as soon as the bar paints sent three route payloads and their code alongside the screen's
 * own first requests, which on a slow phone connection delayed the screen the person opened.
 * Shared by every tab bar on the page, and kept once it has happened.
 */
let idleReached = false;
function useIdlePrefetch() {
  const [ready, setReady] = useState(idleReached);
  useEffect(() => {
    if (ready) return;
    const browser = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const done = () => { idleReached = true; setReady(true); };
    // Wait for the first screen's own work, then for an idle moment.
    let idleId: number | undefined;
    const timerId = window.setTimeout(() => {
      idleId = browser.requestIdleCallback?.(done, { timeout: 2000 });
      if (idleId === undefined) done();
    }, 1200);
    return () => {
      window.clearTimeout(timerId);
      if (idleId !== undefined) browser.cancelIdleCallback?.(idleId);
    };
  }, [ready]);
  return ready;
}
