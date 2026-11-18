"use client";
import Link from "next/link";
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
  return <nav className="tf-tabbar" aria-label="Main navigation">
    {MODULES.map(({ href, label, icon: Icon }) => <Link key={href} href={href} prefetch
      className="tf-tab" aria-current={current === href ? "page" : undefined}
      onClick={event => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0 && pathname !== href) onNavigate(href);
      }}><ApprovedIcon name={label.toLowerCase() as 'purchase'|'production'|'sales'|'more'} active={current===href}/>{label}</Link>)}
  </nav>;
}
