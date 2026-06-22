"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";

export type ModuleLandingSubtab = {
  name: string;
  href: string;
  icon: LucideIcon;
  description?: string;
  count?: number | string;
  status?: string;
};

export function ModuleLandingPage({
  title,
  subtabs,
  primaryAction,
}: {
  title: string;
  moduleName?: string;
  subtabs: ModuleLandingSubtab[];
  primaryAction?: React.ReactNode;
}) {
  void title;
  const toneClasses = [
    "bg-sageSoft text-ink ring-border",
    "bg-sageSoft text-ink ring-border",
    "bg-surface text-ink ring-brass/35",
    "bg-sage/10 text-sageDark ring-border",
  ];

  return (
    <div className="space-y-5">
      {primaryAction && <div className="flex justify-end">{primaryAction}</div>}

      <section className="rounded-2xl bg-white p-3 shadow-canopy ring-1 ring-border/70 md:p-4">
        <div className="space-y-3">
        {subtabs.map((tab, index) => {
          const Icon = tab.icon;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className="group grid min-h-20 gap-3 rounded-2xl bg-white p-3 shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/15 md:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] md:items-center"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-sageSoft text-xs font-medium text-ink/50">{String(index + 1).padStart(2, "0")}</span>
              <div className={`grid h-12 w-12 place-items-center rounded-2xl ring-1 ${toneClasses[index % toneClasses.length]}`}>
                <Icon size={22} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold text-ink">{tab.name}</h2>
                {tab.status && <StatusBadge value={tab.status} />}
                </div>
                {tab.description && <p className="mt-1 line-clamp-1 text-sm font-black text-ink/45">{tab.description}</p>}
              </div>
              {tab.count !== undefined && <p className="text-2xl font-black text-ink md:text-right">{tab.count}</p>}
              <ArrowRight className="hidden text-ink/28 transition group-hover:translate-x-1 group-hover:text-ink md:block" size={20} />
            </Link>
          );
        })}
        </div>
      </section>
    </div>
  );
}
