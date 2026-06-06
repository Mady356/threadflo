import type { LucideIcon } from "lucide-react";
import { StatusMetricCard } from "@/components/os/StatusMetricCard";
export function ModuleHero({ title, purpose, metrics, action, icon: Icon }: { title: string; purpose: string; metrics: Array<{ label: string; value: string | number; tone?: string }>; action?: React.ReactNode; icon?: LucideIcon }) {
  return <section className="mb-5 overflow-hidden rounded-xl bg-ink text-white shadow-soft">
    <div className="flex flex-col gap-5 p-5 md:flex-row md:items-end md:justify-between">
      <div className="max-w-3xl">{Icon && <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-white/10"><Icon size={22}/></div>}<h2 className="text-2xl font-black md:text-3xl">{title}</h2><p className="mt-1 text-sm text-white/70">{purpose}</p></div>
      {action}
    </div>
    <div className="grid gap-px bg-white/10 sm:grid-cols-2 lg:grid-cols-5">{metrics.map((m) => <StatusMetricCard key={m.label} {...m} inverse />)}</div>
  </section>;
}
