"use client";

import { AlertTriangle } from "lucide-react";
import { NeedsAttentionCard } from "@/components/os/NeedsAttentionCard";
import { SoftCard } from "@/components/os/SoftCard";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

export default function HomePage() {
  const s = useOSStore();
  const entity = s.companyEntities.find((e) => e.id === s.activeEntityId);
  const pendingPurchase = s.purchases.filter((p) => p.status === "pending_review").length;
  const jobIssues = s.jobs.filter((j) => j.status === "sent" || j.status === "in_progress").length;
  const saleConfirm = s.saleEntries.filter((x) => x.status === "draft").length;
  const transferApprovals = s.movements.filter((m) => m.movement_type === "inter_entity_sale" || m.movement_type === "adjustment").length;
  const accountingWarnings = s.accounting.filter((a) => a.export_status === "not_exported").length;

  return (
    <div className="mx-auto max-w-5xl">
      <section className="mb-5 rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/5 md:p-7">
        <p className="text-sm font-bold text-seekr">You are in: {s.businessGroup.name} · {formatHumanLabel(s.activeUser.role)} / {entity?.name}</p>
        <h2 className="mt-3 font-display text-4xl text-ink md:text-5xl">Hi, {s.activeUser.name} 👋</h2>
        <p className="mt-2 max-w-2xl text-sm font-medium text-ink/60">Today’s work, without the noise. Open the card that needs action and keep the product story moving.</p>
      </section>

      <SoftCard>
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-mist text-ink"><AlertTriangle size={19} /></span>
          <div>
            <h3 className="text-xl font-black text-ink">Needs attention</h3>
            <p className="text-sm text-ink/55">Only the business actions that need a decision.</p>
          </div>
        </div>
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <NeedsAttentionCard href="/purchase?tab=purchases" title="Purchase review" count={pendingPurchase} />
          <NeedsAttentionCard href="/production?tab=receive" title="Job receive" count={jobIssues} tone="warning" />
          <NeedsAttentionCard href="/sales?tab=record" title="Sales confirm" count={saleConfirm} />
          <NeedsAttentionCard href="/inventory?tab=movement" title="Transfer approval" count={transferApprovals} />
          <NeedsAttentionCard href="/accounting?tab=gst" title="Accounting warnings" count={accountingWarnings} tone="danger" />
        </section>
      </SoftCard>
    </div>
  );
}
