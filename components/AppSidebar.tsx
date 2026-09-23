"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Banknote, Barcode, ClipboardList, Factory, FileCheck2, HandCoins, Home, MessageSquareText, PackageCheck, PackageSearch, PanelLeftClose, PanelLeftOpen, ReceiptText, Route, Settings, ShoppingBag, Truck, UserRoundSearch, UsersRound, WalletCards, Warehouse } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { getFunctionAccessForPerson, getNavigationForPerson, getOwnerWorkspaceNavigation } from "@/lib/person-layout";
import { BRAND } from "@/lib/branding";

const ICONS: Record<string, LucideIcon> = {
  home: Home,
  messages: MessageSquareText,
  purchase: ReceiptText,
  production: Factory,
  inventory: Warehouse,
  accounting: Banknote,
  settings: Settings,
  products: PackageSearch,
  flow: Route,
  people: UserRoundSearch,
  approvals: FileCheck2,
  receive: PackageCheck,
  issue: Factory,
  transfer: Truck,
  stock: Warehouse,
  work: ClipboardList,
  materials: Barcode,
  rates: HandCoins,
  catalogue: PackageSearch,
  customers: UsersRound,
  sales: ShoppingBag,
  alterations: Factory,
  purchases: ReceiptText,
  payments: WalletCards,
  gst: Banknote,
  reports: FileCheck2,
  requests: ClipboardList,
};

export function AppSidebar({
  collapsed,
  onCollapsedChange,
  businessLabel,
  ownerMode = false,
}: {
  collapsed: boolean;
  onCollapsedChange: (next: boolean) => void;
  businessLabel?: string | null;
  ownerMode?: boolean;
}) {
  const pathname = usePathname();
  const { businessGroup, activeUser, activeEntityId, entityAccess, personForUser } = useOSStore();
  const activePerson = personForUser(activeUser.id);
  const permissionRecord = entityAccess.find((entry) => entry.user_id === activeUser.id && entry.company_entity_id === activeEntityId);
  const functions = activePerson ? getFunctionAccessForPerson(activePerson, permissionRecord) : [];
  const nav = ownerMode || pathname.startsWith("/owner")
    ? getOwnerWorkspaceNavigation()
    : activePerson
      ? getNavigationForPerson(activePerson, functions)
      : [];
  const label = businessLabel || businessGroup.name;

  const askIndex = nav.findIndex((item) => item.href === "/owner/ask");
  const primaryNav = askIndex >= 0 ? nav.slice(0, askIndex) : nav;
  const askNav = askIndex >= 0 ? nav.slice(askIndex) : [];

  return (
    <aside className={`hidden md:fixed md:bottom-auto md:left-0 md:right-auto md:top-0 md:z-30 md:block md:h-screen md:w-[var(--satvaseekr-sidebar-width)] md:border-r md:border-border/70 md:bg-paper md:py-5 md:transition-[width,padding] md:duration-200 md:ease-out ${collapsed ? "md:px-3" : "md:px-4"}`}>
      <div className={`mb-5 hidden md:flex ${collapsed ? "flex-col items-center gap-2" : "items-center justify-between gap-3"}`}>
        <div className={`flex min-w-0 items-center ${collapsed ? "justify-center" : "gap-3"}`}>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-sage text-white"><Route size={20} /></div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate font-display text-xl text-ink">{BRAND.name}</p>
              <p className="truncate text-xs font-medium text-ink/55">{label}{ownerMode ? " · Owner" : ""}</p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => onCollapsedChange(!collapsed)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-white text-sageDark ring-1 ring-border/70 transition hover:bg-sageSoft focus:outline-none focus:ring-2 focus:ring-sage/40"
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>
      <nav className="mt-3 grid gap-1.5">
        {primaryNav.map(({ href, label: itemLabel, icon }) => {
          const Icon = ICONS[icon] || Route;
          const itemHref = href.split("?")[0];
          const active = itemHref === "/owner"
            ? pathname === "/owner"
            : pathname === itemHref || pathname.startsWith(`${itemHref}/`);
          return (
            <Link
              key={href}
              href={href}
              title={itemLabel}
              aria-label={collapsed ? itemLabel : undefined}
              className={`group relative flex min-h-10 items-center rounded-xl border-l-4 text-sm font-medium transition ${collapsed ? "justify-center px-0" : "gap-3 px-3"} ${active ? "border-sage bg-sageSoft text-sageDark shadow-none" : "border-transparent text-ink/65 hover:bg-surface/40 hover:text-ink"}`}
            >
              <Icon size={18} />
              <span className={collapsed ? "sr-only" : ""}>{itemLabel}</span>
              {collapsed && (
                <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 hidden -translate-y-1/2 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-xs font-medium text-white shadow-canopy group-hover:block group-focus-visible:block">
                  {itemLabel}
                </span>
              )}
            </Link>
          );
        })}
        {askNav.length ? (
          <>
            <div className={`my-2 border-t border-border/60 ${collapsed ? "mx-1" : "mx-2"}`} />
            {askNav.map(({ href, label: itemLabel, icon }) => {
              const Icon = ICONS[icon] || Route;
              const active = pathname === href || pathname.startsWith(`${href}/`);
              return (
                <Link
                  key={href}
                  href={href}
                  title={itemLabel}
                  aria-label={collapsed ? itemLabel : undefined}
                  className={`group relative flex min-h-10 items-center rounded-xl border-l-4 text-sm font-medium transition ${collapsed ? "justify-center px-0" : "gap-3 px-3"} ${active ? "border-sage bg-sageSoft text-sageDark shadow-none" : "border-transparent text-ink/65 hover:bg-surface/40 hover:text-ink"}`}
                >
                  <Icon size={18} />
                  <span className={collapsed ? "sr-only" : ""}>{itemLabel}</span>
                </Link>
              );
            })}
          </>
        ) : null}
      </nav>
    </aside>
  );
}
