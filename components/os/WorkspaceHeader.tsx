import type { LucideIcon } from "lucide-react";
import { StatusMetricCard } from "@/components/os/StatusMetricCard";

type Metric = { label: string; value: string | number; tone?: "neutral" | "active" | "success" | "warning" | "danger" };

export function WorkspaceHeader({ title, purpose, icon: Icon, metrics = [], action }: { title: string; purpose: string; icon: LucideIcon; metrics?: Metric[]; action?: React.ReactNode }) {
  return (
    <section className="mb-5 rounded-2xl bg-white p-4 shadow-soft ring-1 ring-ink/10 md:p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-mist text-peacock"><Icon size={22} /></div>
          <div>
            <h2 className="text-2xl font-black text-ink">{title}</h2>
            <p className="mt-1 max-w-2xl text-sm text-ink/60">{purpose}</p>
          </div>
        </div>
        {action}
      </div>
      {metrics.length > 0 && <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">{metrics.map((metric) => <StatusMetricCard key={metric.label} {...metric} />)}</div>}
    </section>
  );
}
