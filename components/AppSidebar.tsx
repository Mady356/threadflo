"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Banknote, Barcode, ClipboardList, Factory, FileCheck2, HandCoins, Home, MessageSquareText, PackageCheck, PackageSearch, ReceiptText, Route, Settings, ShoppingBag, Truck, UserRoundSearch, UsersRound, WalletCards, Warehouse } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { getRoleNavigation, normalizePersonaHref } from "@/lib/persona";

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

export function AppSidebar() {
  const pathname = usePathname();
  const { businessGroup, activeUser } = useOSStore();
  const activeHref = normalizePersonaHref(pathname);
  const nav = getRoleNavigation(activeUser.role);

  return (
    <aside className="hidden md:fixed md:bottom-auto md:left-0 md:right-auto md:top-0 md:z-30 md:block md:h-screen md:w-64 md:border-r md:border-ink/5 md:bg-white md:px-4 md:py-5">
      <div className="mb-5 hidden items-center gap-3 md:flex">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-ink text-white"><Route size={20} /></div>
        <div>
          <p className="font-display text-xl text-ink">Satvaseekr</p>
          <p className="text-xs text-ink/55">{businessGroup.name}</p>
        </div>
      </div>
      <nav className="mt-3 grid gap-1.5">
        {nav.map(({ href, label, icon }) => {
          const Icon = ICONS[icon] || Route;
          const active = href === "/" ? pathname === "/" : activeHref === href;
          return (
            <Link key={href} href={href} className={`flex min-h-12 items-center gap-3 rounded-2xl px-3 text-sm font-bold transition ${active ? "bg-mist text-ink shadow-sm" : "text-ink/58 hover:bg-mist hover:text-ink"}`}>
              <Icon size={18} />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
