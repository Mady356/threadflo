"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight, ArrowRightLeft, BarChart3, CheckCircle2, Factory, PackageCheck, PackagePlus, Tags, Truck } from "lucide-react";
import { useOSStore } from "@/lib/os-store";

export default function ProductionLandingPage() {
  const s = useOSStore();
  const activeJobs = s.jobs.filter((job) => !["completed", "cancelled"].includes(job.status));
  const transfers = s.movements.filter((m) => m.movement_type === "transfer");
  const qcPending = s.jobs.filter((job) => job.stage === "qc" || job.status === "returned" || job.status === "correction_needed");
  const stockReady = s.products.filter((product) => ["active", "ready", "in_stock"].includes(product.status));
  const today = new Date().toISOString().slice(0, 10);
  const overdue = activeJobs.filter((job) => job.due_date && job.due_date < today).length;
  const dueToday = activeJobs.filter((job) => job.due_date === today).length;

  const flowSteps: Array<{
    name: string;
    href: string;
    icon: LucideIcon;
    count: number;
    eyebrow: string;
    tone: "neutral" | "active" | "watch" | "healthy";
  }> = [
    { name: "Received Stock", href: "/purchase/inventory-master", icon: CheckCircle2, count: stockReady.length, eyebrow: "Ready to issue", tone: "neutral" },
    { name: "Job Issue", href: "/production/job-issue", icon: Factory, count: s.jobIssueSlips.length, eyebrow: "Send to work", tone: "active" },
    { name: "WIP", href: "/production/wip", icon: PackagePlus, count: activeJobs.length, eyebrow: overdue ? `${overdue} overdue` : dueToday ? `${dueToday} due today` : "With parties", tone: overdue ? "watch" : "active" },
    { name: "Job Receive", href: "/production/job-receive", icon: PackageCheck, count: s.jobReceiveRecords.length, eyebrow: "QC and rates", tone: "watch" },
    { name: "Finished Goods Tagging", href: "/production/finished-goods-tagging", icon: Tags, count: s.finishedGoodsTags.length, eyebrow: "SKU, photo, price", tone: "healthy" },
    { name: "Godown Transfer", href: "/production/godown-transfer", icon: ArrowRightLeft, count: transfers.length, eyebrow: "Move to location", tone: "neutral" },
  ];

  const toneClass = {
    neutral: "bg-mist text-ink ring-ink/8",
    active: "bg-seekr/15 text-ink ring-seekr/25",
    watch: "bg-watch/20 text-ink ring-watch/35",
    healthy: "bg-healthy/10 text-healthy ring-healthy/20",
  } as const;

  return (
    <div className="space-y-5">
      <section className="rounded-[30px] bg-white p-4 shadow-satva ring-1 ring-ink/5 md:p-6">
        <div className="space-y-3">
          {flowSteps.map((step, index) => {
            const Icon = step.icon;
            return (
              <Link
                key={step.href}
                href={step.href}
                className="group grid min-h-24 gap-4 rounded-[24px] bg-white p-4 shadow-sm ring-1 ring-ink/8 transition hover:-translate-y-0.5 hover:shadow-soft md:grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] md:items-center"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-mist text-xs font-black text-ink/55">{String(index + 1).padStart(2, "0")}</span>
                <div className={`grid h-12 w-12 place-items-center rounded-2xl ring-1 ${toneClass[step.tone]}`}>
                  <Icon size={22} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-2xl font-black leading-tight text-ink">{step.name}</h2>
                  <p className="mt-1 text-sm font-black text-ink/45">{step.eyebrow}</p>
                </div>
                <p className="text-2xl font-black text-ink md:text-right">{step.count}</p>
                <ArrowRight className="hidden text-ink/28 transition group-hover:translate-x-1 group-hover:text-ink md:block" size={20} />
              </Link>
            );
          })}
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="rounded-[26px] bg-white p-5 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl font-black text-ink">QC / Correction</h2>
              <p className="mt-1 text-sm font-bold text-ink/45">Human checks before finished tagging</p>
            </div>
            <span className="rounded-full bg-watch/20 px-3 py-1 text-sm font-black text-ink ring-1 ring-watch/35">{qcPending.length}</span>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <Link href="/production/wip" className="rounded-2xl bg-mist p-4 font-black text-ink">Open WIP</Link>
            <Link href="/production/job-receive" className="rounded-2xl bg-mist p-4 font-black text-ink">Receive Work</Link>
            <Link href="/production/finished-goods-tagging" className="rounded-2xl bg-mist p-4 font-black text-ink">Tag Finished Goods</Link>
          </div>
        </div>

        <Link href="/production/analysis" className="rounded-[26px] bg-white p-5 shadow-satva ring-1 ring-ink/5 transition hover:-translate-y-0.5 hover:shadow-soft">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-seekr/15 text-ink ring-1 ring-seekr/25">
            <BarChart3 size={22} />
          </div>
          <h2 className="mt-6 text-2xl font-black text-ink">Analysis</h2>
          <p className="mt-1 text-sm font-bold text-ink/45">Turnaround, rates, QC, WIP aging</p>
          <div className="mt-6 flex items-center gap-2 text-sm font-black text-ink">
            Open review <ArrowRight size={16} />
          </div>
        </Link>
      </section>

      <section className="grid gap-3 md:grid-cols-3">
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/5">
          <Truck className="text-seekr" size={20} />
          <p className="mt-3 text-2xl font-black text-ink">{activeJobs.length}</p>
          <p className="text-sm font-bold text-ink/45">Active work</p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/5">
          <PackageCheck className="text-watch" size={20} />
          <p className="mt-3 text-2xl font-black text-ink">{qcPending.length}</p>
          <p className="text-sm font-bold text-ink/45">Awaiting check</p>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/5">
          <Tags className="text-healthy" size={20} />
          <p className="mt-3 text-2xl font-black text-ink">{s.finishedGoodsTags.length}</p>
          <p className="text-sm font-bold text-ink/45">Finished tags</p>
        </div>
      </section>
    </div>
  );
}
