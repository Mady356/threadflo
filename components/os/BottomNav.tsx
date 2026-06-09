"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Calculator, Factory, Home, MessageCircle, PackagePlus, Settings, ShoppingBag, UserRoundSearch, Warehouse } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useOSStore } from "@/lib/os-store";

const items: Array<{ href: string; label: string; icon: LucideIcon; accountsOnly?: boolean }> = [
  { href: "/", label: "Home", icon: Home },
  { href: "/messages", label: "Messages", icon: MessageCircle },
  { href: "/purchase", label: "Purchase", icon: PackagePlus },
  { href: "/production", label: "Production", icon: Factory },
  { href: "/sales", label: "Sales", icon: ShoppingBag },
  { href: "/profiles", label: "Profiles", icon: UserRoundSearch },
  { href: "/inventory", label: "Inventory", icon: Warehouse },
  { href: "/accounting", label: "Accounting", icon: Calculator, accountsOnly: true },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function BottomNav() {
  const pathname = usePathname();
  const { activeUser } = useOSStore();
  const roleCanAccount = ["owner", "admin", "accounts"].includes(activeUser.role);
  const visibleItems = items.filter((item) => !item.accountsOnly || roleCanAccount);
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 flex gap-2 overflow-x-auto border-t border-ink/10 bg-white/95 px-2 py-2 backdrop-blur md:hidden">
      {visibleItems.map(({ href, label, icon: Icon }) => {
        const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
        return <Link key={href} href={href} className="flex min-w-[74px] flex-col items-center justify-center gap-1 text-[11px] font-bold text-ink/60"><span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${active ? "bg-mist text-ink" : "text-ink/50"}`}><Icon size={19}/></span><span className={active ? "text-ink" : ""}>{label}</span></Link>;
      })}
    </nav>
  );
}
