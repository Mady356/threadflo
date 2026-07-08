"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Banknote, Barcode, ClipboardList, Factory, FileCheck2, HandCoins, Home, MessageSquareText, PackageCheck, PackageSearch, ReceiptText, Route, Settings, ShoppingBag, Truck, UserRoundSearch, UsersRound, WalletCards, Warehouse } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { normalizePersonaHref } from "@/lib/persona";
import { getFunctionAccessForPerson, getNavigationForPerson } from "@/lib/person-layout";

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

export function BottomNav() {
  const pathname = usePathname();
  const { activeUser, activeEntityId, entityAccess, personForUser } = useOSStore();
  const activePerson = personForUser(activeUser.id);
  const permissionRecord = entityAccess.find((entry) => entry.user_id === activeUser.id && entry.company_entity_id === activeEntityId);
  const functions = activePerson ? getFunctionAccessForPerson(activePerson, permissionRecord) : [];
  const visibleItems = activePerson ? getNavigationForPerson(activePerson, functions) : [];
  const activeHref = normalizePersonaHref(pathname);
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 flex gap-2 overflow-x-auto border-t border-ink/10 bg-white/95 px-2 py-2 backdrop-blur md:hidden">
      {visibleItems.map(({ href, label, icon }) => {
        const Icon = ICONS[icon] || Route;
        const itemHref = href.split("?")[0];
        const active = itemHref === "/" ? pathname === "/" : activeHref === itemHref;
        return <Link key={href} href={href} className="flex min-w-[74px] flex-col items-center justify-center gap-1 text-[11px] font-bold text-ink/60"><span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${active ? "bg-sageSoft text-ink" : "text-ink/50"}`}><Icon size={19}/></span><span className={active ? "text-ink" : ""}>{label}</span></Link>;
      })}
    </nav>
  );
}
