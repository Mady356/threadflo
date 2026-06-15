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
    "bg-mist text-ink ring-ink/8",
    "bg-seekr/15 text-ink ring-seekr/25",
    "bg-watch/20 text-ink ring-watch/35",
    "bg-healthy/10 text-healthy ring-healthy/20",
  ];

  return (
    <div className="space-y-5">
      {primaryAction && <div className="flex justify-end">{primaryAction}</div>}

      <section className="rounded-[30px] bg-white p-4 shadow-satva ring-1 ring-ink/5 md:p-6">
        <div className="space-y-3">
        {subtabs.map((tab, index) => {
          const Icon = tab.icon;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className="group grid min-h-24 gap-4 rounded-[24px] bg-white p-4 shadow-sm ring-1 ring-ink/8 transition hover:-translate-y-0.5 hover:shadow-soft md:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] md:items-center"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-mist text-xs font-black text-ink/50">{String(index + 1).padStart(2, "0")}</span>
              <div className={`grid h-12 w-12 place-items-center rounded-2xl ring-1 ${toneClasses[index % toneClasses.length]}`}>
                <Icon size={22} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-2xl font-black text-ink">{tab.name}</h2>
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
