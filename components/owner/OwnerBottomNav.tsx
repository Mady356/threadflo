"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, MessageSquareText, MoreHorizontal, ShoppingBag, Warehouse } from "lucide-react";

const PRIMARY = [
  { href: "/owner", label: "Home", icon: Home, match: (p: string) => p === "/owner" },
  { href: "/owner/inventory", label: "Inventory", icon: Warehouse, match: (p: string) => p.startsWith("/owner/inventory") },
  { href: "/owner/sales", label: "Sales", icon: ShoppingBag, match: (p: string) => p.startsWith("/owner/sales") },
  { href: "/owner/more", label: "More", icon: MoreHorizontal, match: (p: string) => p.startsWith("/owner/more") || ["/owner/production", "/owner/customers", "/owner/suppliers", "/owner/decisions", "/owner/ask"].some((x) => p.startsWith(x)) },
];

export function OwnerBottomNav() {
  const pathname = usePathname();
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-ink/10 bg-[#fbf8f1]/95 px-2 py-2 backdrop-blur md:hidden">
      <div className="flex gap-1">
        {PRIMARY.map((item) => {
          const active = item.match(pathname);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-bold text-ink/60"
            >
              <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${active ? "bg-sageSoft text-ink" : "text-ink/50"}`}>
                <Icon size={19} />
              </span>
              <span className={active ? "text-ink" : ""}>{item.label}</span>
            </Link>
          );
        })}
      </div>
      <Link
        href="/owner/ask"
        className="mx-auto mt-2 flex max-w-sm items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-muted ring-1 ring-border/60"
      >
        <MessageSquareText size={14} className="text-sageDark" />
        Ask Satvaseekr
      </Link>
    </nav>
  );
}
