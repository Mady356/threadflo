"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Calculator, Factory, Home, MessageCircle, PackagePlus, Settings, ShoppingBag, UserRoundSearch, Warehouse } from "lucide-react";
import { PhasePreviewSwitcher } from "@/components/PhaseBanner";
import { usePhase } from "@/lib/phase-context";
import { useOSStore } from "@/lib/os-store";

const MAIN_NAV = [
  { href: "/", label: "Home", icon: Home, modules: ["home"] },
  { href: "/messages", label: "Messages", icon: MessageCircle, modules: ["messages"] },
  { href: "/purchase", label: "Purchase", icon: PackagePlus, modules: ["inward", "orders"] },
  { href: "/production", label: "Production", icon: Factory, modules: ["production"] },
  { href: "/sales", label: "Sales", icon: ShoppingBag, modules: ["retail"] },
  { href: "/profiles", label: "Profiles", icon: UserRoundSearch, modules: ["settings"] },
  { href: "/inventory", label: "Inventory", icon: Warehouse, modules: ["inventory"] },
  { href: "/accounting", label: "Accounting", icon: Calculator, modules: ["accounting", "exports"] },
  { href: "/settings", label: "Settings", icon: Settings, modules: ["settings"] },
] as const;

const INTERNAL_TOOLS = [
  { href: "/finance?tab=legacy", label: "Import old data" },
  { href: "/settings/phase-readiness", label: "Phase Config" },
  { href: "/settings?section=maturity", label: "Maturity checks" },
  { href: "/settings?section=seed", label: "Demo data" },
];

export function AppSidebar() {
  const pathname = usePathname();
  const { isInternalMode, isModuleEnabled } = usePhase();
  const { businessGroup, activeUser } = useOSStore();
  const roleCanAccount = ["owner", "admin", "accounts"].includes(activeUser.role);
  const nav = MAIN_NAV.filter((item) => (item.href !== "/accounting" || roleCanAccount) && item.modules.some((module) => isModuleEnabled(module as any)));

  return (
    <aside className="hidden md:fixed md:bottom-auto md:left-0 md:right-auto md:top-0 md:z-30 md:block md:h-screen md:w-64 md:border-r md:border-ink/5 md:bg-white md:px-4 md:py-5">
      <div className="mb-5 hidden items-center gap-3 md:flex">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-ink text-white"><Warehouse size={20} /></div>
        <div>
          <p className="font-display text-xl text-ink">Satvaseekr</p>
          <p className="text-xs text-ink/55">{businessGroup.name}</p>
        </div>
      </div>
      <PhasePreviewSwitcher />
      <nav className="mt-3 grid gap-1.5">
        {nav.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");
          return (
            <Link key={href} href={href} className={`flex min-h-12 items-center gap-3 rounded-2xl px-3 text-sm font-bold transition ${active ? "bg-mist text-ink shadow-sm" : "text-ink/58 hover:bg-mist hover:text-ink"}`}>
              <Icon size={18} />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
      {isInternalMode && (
        <div className="mt-5 rounded-2xl bg-mist/70 p-3">
          <p className="mb-2 text-[11px] font-black uppercase text-ink/35">Internal only</p>
          <div className="space-y-1">
            {INTERNAL_TOOLS.map((tool) => <Link key={tool.href} href={tool.href} className="block rounded-md px-2 py-1.5 text-xs font-semibold text-ink/60 hover:bg-white hover:text-ink">{tool.label}</Link>)}
          </div>
        </div>
      )}
    </aside>
  );
}
