"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Factory, Home, MessageCircle, PackagePlus, ShoppingBag } from "lucide-react";

const items = [
  { href: "/", label: "Home", icon: Home },
  { href: "/messages", label: "Messages", icon: MessageCircle },
  { href: "/add", label: "Add", icon: PackagePlus, primary: true },
  { href: "/production", label: "Production", icon: Factory },
  { href: "/sales", label: "Sales", icon: ShoppingBag },
];

export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t border-ink/10 bg-white/95 px-2 py-2 backdrop-blur md:hidden">
      {items.map(({ href, label, icon: Icon, primary }) => {
        const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
        return <Link key={href} href={href} className="flex flex-col items-center justify-center gap-1 text-[11px] font-bold text-ink/60">{primary ? <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-ink text-white shadow-satva"><Icon size={22}/></span> : <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${active ? "bg-mist text-ink" : "text-ink/50"}`}><Icon size={19}/></span>}<span className={active ? "text-ink" : ""}>{label}</span></Link>;
      })}
    </nav>
  );
}
