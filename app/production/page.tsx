"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRightLeft, Factory, FileText, PackageCheck } from "lucide-react";
import { EmptyState } from "@/components/os/EmptyState";
import { ProductJourneyTimeline } from "@/components/os/ProductJourneyTimeline";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkflowStageColumn } from "@/components/os/WorkflowStageColumn";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { daysSince, formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const tabs = ["timeline", "issue", "receive", "transfer", "finished", "wip", "analysis"] as const;
const stages = ["design", "dyer", "karigar", "tailor", "finishing", "qc", "completed"] as const;
type ProductionTab = typeof tabs[number];

export default function ProductionPage() {
  const s = useOSStore();
  const [tab, setTab] = useState<ProductionTab>("timeline");
  const openJobs = s.jobs.filter((j) => !["completed", "cancelled"].includes(j.status));
  const firstJob = openJobs[0] || s.jobs[0];

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as ProductionTab | null;
    if (value && tabs.includes(value)) setTab(value);
  }, []);
  const changeTab = (next: ProductionTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/production?tab=${next}`);
  };

  return (
    <div>
      <WorkspaceHeader title="Production" purpose="Making, moving, issuing, receiving, and costing work-in-progress." icon={Factory} metrics={[
        { label: "WIP", value: openJobs.length, tone: "active" },
        { label: "Issue Slips", value: s.jobIssueSlips.length, tone: "warning" },
        { label: "Receives", value: s.jobReceiveRecords.length, tone: "success" },
        { label: "QC Pending", value: s.jobs.filter((j) => j.status === "returned" && !j.quality_status).length, tone: "danger" },
        { label: "Cost Pending", value: s.jobs.filter((j) => j.quoted_rate && !j.agreed_rate).length, tone: "warning" },
      ]} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => changeTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{formatHumanLabel(x === "issue" ? "Job Issue" : x === "receive" ? "Job Receive" : x === "transfer" ? "Godown Transfer" : x === "finished" ? "Finished Goods Tagging" : x)}</button>)}</div>

      {tab === "timeline" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
        <ProductJourneyTimeline items={["Raw fabric", "Dyer", "Karigar", "Tailor", "Finishing", "QC", "Finished goods", "Retail transfer"].map((label, i) => ({ label, status: i < 2 ? "done" : i === 3 ? "active" : "pending" }))} />
        <div className="mt-5 grid gap-4 xl:grid-cols-3">{stages.map((stage) => { const jobs = s.jobs.filter((j) => stage === "completed" ? j.status === "completed" : j.stage === stage && j.status !== "completed"); return <WorkflowStageColumn key={stage} title={formatStatusLabel(stage === "design" ? "Design/Khaka" : stage)} count={jobs.length}>{jobs.length ? jobs.map((j) => <div key={j.id} className="rounded-xl bg-mist p-3"><StatusBadge value={j.status} /><p className="mt-2 font-black">{s.products.find((p) => p.id === j.product_id)?.title}</p><p className="text-xs text-ink/55">{s.parties.find((p) => p.id === j.assigned_party_id)?.name} · {daysSince(j.created_at)} days</p></div>) : <EmptyState title={`No ${formatStatusLabel(stage)}`} body="This stage is clear." />}</WorkflowStageColumn>; })}</div>
      </section>}

      {tab === "issue" && <section className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="text-xl font-black">Job Issue</h3><p className="mt-1 text-sm text-ink/55">Issue product/component to karigar, tailor, dyer, finisher, or other party.</p><div className="mt-4 grid gap-3 md:grid-cols-2">{openJobs.map((j) => <div key={j.id} className="rounded-2xl bg-mist p-3"><p className="font-black">{s.products.find((p) => p.id === j.product_id)?.title}</p><p className="text-sm text-ink/55">{formatStatusLabel(j.stage)} · {s.parties.find((p) => p.id === j.assigned_party_id)?.name}</p><div className="mt-3 flex gap-2"><QuickActionButton icon={FileText} onClick={() => s.createJobIssueSlip(j.id)}>Create slip</QuickActionButton><Link href={`/print/job-issue/${j.id}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink ring-1 ring-ink/10">Print</Link></div></div>)}</div></div>
        <aside className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="font-black">Issue slip includes</h3><ul className="mt-3 space-y-2 text-sm text-ink/60">{["Slip number", "Party", "Product/component", "Quantity", "Instructions", "Reference image", "Expected return", "Signature area"].map((x) => <li key={x}>- {x}</li>)}</ul></aside>
      </section>}

      {tab === "receive" && <section className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex items-center justify-between"><h3 className="text-xl font-black">Job Receive</h3>{firstJob && <QuickActionButton icon={PackageCheck} onClick={() => s.receiveJob(firstJob.id)}>Receive first job</QuickActionButton>}</div><div className="mt-4 grid gap-3">{s.jobs.map((j) => <div key={j.id} className="rounded-2xl bg-mist p-3"><div className="flex items-start justify-between"><div><p className="font-black">{s.products.find((p) => p.id === j.product_id)?.title}</p><p className="text-sm text-ink/55">Quoted Rs {j.quoted_rate || 0} · Agreed Rs {j.agreed_rate || 0}</p></div><StatusBadge value={j.quality_status || j.status} /></div><div className="mt-3 flex flex-wrap gap-2"><QuickActionButton tone="success" onClick={() => s.receiveJob(j.id, { quality_status: "pass" })}>Receive / QC pass</QuickActionButton><QuickActionButton tone="warning" onClick={() => s.receiveJob(j.id, { quality_status: "rate_cut", rate_cut_reason: "Owner cut after quality review" })}>Rate cut</QuickActionButton></div></div>)}</div></div>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="font-black">Receive records</h3>{s.jobReceiveRecords.map((r) => <div key={r.id} className="rounded-xl bg-mist p-3 text-sm"><p className="font-black">Rs {r.karigar_quoted_rate} to Rs {r.owner_agreed_rate}</p><p className="text-ink/55">Difference Rs {r.rate_difference} · {formatStatusLabel(r.quality_status)}</p></div>)}</aside>
      </section>}

      {tab === "transfer" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex items-center justify-between"><h3 className="text-xl font-black">Godown Transfer</h3><QuickActionButton icon={ArrowRightLeft} onClick={() => s.moveInventory(s.products[0]?.id, "transfer")}>Create transfer</QuickActionButton></div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.movements.filter((m) => ["transfer","inter_entity_sale"].includes(m.movement_type)).map((m) => <div key={m.id} className="rounded-2xl bg-mist p-3"><StatusBadge value={m.movement_type} /><p className="mt-2 font-black">{s.products.find((p) => p.id === m.product_id)?.title}</p><p className="text-sm text-ink/55">{s.locations.find((l) => l.id === m.from_location_id)?.name || "Source"} to {s.locations.find((l) => l.id === m.to_location_id)?.name || "Destination"}</p></div>)}</div></section>}
      {tab === "finished" && <section className="grid gap-3 md:grid-cols-3">{s.products.filter((p) => ["ready","in_stock","transferred"].includes(p.status)).map((p) => <div key={p.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="finished goods" /><p className="mt-3 font-black">{p.title}</p><p className="text-sm text-ink/55">SKU {p.palki_sku || p.barcode || "pending"} · {p.price_band}</p></div>)}</section>}
      {tab === "wip" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{openJobs.map((j) => <div key={j.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={j.status} /><p className="mt-3 font-black">{s.products.find((p) => p.id === j.product_id)?.title}</p><p className="text-sm text-ink/55">{formatStatusLabel(j.stage)} · {s.parties.find((p) => p.id === j.assigned_party_id)?.name} · {daysSince(j.created_at)} days</p></div>)}</section>}
      {tab === "analysis" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Turnaround by karigar", "Quoted vs agreed rates", "Quality issues", "WIP aging"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Built from job issue, receive, QC, and cost events.</p></div>)}</section>}
    </div>
  );
}
