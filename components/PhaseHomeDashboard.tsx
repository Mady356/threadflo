"use client";

import { HubHeader } from "@/components/HubHeader";
import { OSCard } from "@/components/OSCard";
import { usePhase } from "@/lib/phase-context";
import { useOSStore } from "@/lib/os-store";

type CardDef = { name: string; count: number; href: string; phases: string[] };

export function PhaseHomeDashboard() {
  const s = useOSStore();
  const { effectivePhase, isInternalMode, isModuleEnabled } = usePhase();

  const overdue = s.jobs.filter((j) => j.due_date && new Date(j.due_date) < new Date() && j.status !== "completed");
  const returns = s.jobs.filter((j) => j.status === "returned" && !j.quality_status);
  const pendingTransfer = s.accounting.filter((a) => a.transaction_type === "inter_entity_sale" && a.amount === 0);
  const notExported = s.accounting.filter((a) => a.export_status === "not_exported");
  const unlinkedBoard = s.boardMessages.filter((m) => m.message_type === "image" && !m.linked_product_id && !m.linked_order_id && !m.linked_job_id);
  const recentSales = s.saleEntries.filter((x) => x.status === "confirmed").slice(0, 5);
  const shownNotSold = s.interactions.filter((i) => i.interaction_type === "shown").length;
  const rejected = s.interactions.filter((i) => i.interaction_type === "rejected").length;
  const costPending = s.jobs.filter((j) => j.status === "completed" && !j.agreed_rate).length;

  const allCards: CardDef[] = [
    // Phase 1
    { name: "Purchase review", count: s.purchases.filter((p) => p.status === "pending_review").length, href: "/inward", phases: ["phase1", "phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Items without photos", count: s.products.filter((p) => !s.media.some((m) => m.product_id === p.id && m.purpose === "product_photo")).length, href: "/inventory?tab=passport", phases: ["phase1", "phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Godown mismatches", count: s.movements.filter((m) => m.movement_type === "adjustment").length, href: "/inventory", phases: ["phase1", "phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Accounting export pending", count: notExported.length, href: "/accounting", phases: ["phase1", "phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Legacy enrichment", count: s.legacy.filter((l) => l.enrichment_status === "not_started").length, href: "/legacy", phases: ["phase1", "phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Entity pricing review", count: pendingTransfer.length, href: "/finance", phases: ["phase1", "phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Alterations pending", count: s.movements.filter((m) => m.movement_type === "alteration_send").length, href: "/inventory", phases: ["phase1", "phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Write-offs auth", count: s.movements.filter((m) => m.movement_type === "write_off").length, href: "/inventory", phases: ["phase1", "phase2", "phase3", "phase4", "phase5", "internal"] },
    // Phase 2
    { name: "WIP jobs", count: s.jobs.filter((j) => !["completed", "cancelled"].includes(j.status)).length, href: "/production", phases: ["phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Jobs overdue", count: overdue.length, href: "/production", phases: ["phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Returns need QC", count: returns.length, href: "/production", phases: ["phase2", "phase3", "phase4", "phase5", "internal"] },
    { name: "Cost entries pending", count: costPending, href: "/production", phases: ["phase2", "phase3", "phase4", "phase5", "internal"] },
    // Phase 3
    { name: "Recent sales", count: recentSales.length, href: "/retail", phases: ["phase3", "phase4", "phase5", "internal"] },
    { name: "Shown but not sold", count: shownNotSold, href: "/retail", phases: ["phase3", "phase4", "phase5", "internal"] },
    { name: "Rejected products", count: rejected, href: "/retail", phases: ["phase3", "phase4", "phase5", "internal"] },
    { name: "Discount approvals", count: s.saleEntries.filter((x) => x.discount_total > 0 && x.status === "draft").length, href: "/retail", phases: ["phase3", "phase4", "phase5", "internal"] },
    { name: "Dead stock candidates", count: s.inventoryUnits.filter((u) => u.status === "in_stock").length, href: "/insights", phases: ["phase3", "phase4", "phase5", "internal"] },
    // Phase 4
    { name: "Active boards", count: s.boards.length, href: "/messages", phases: ["phase4", "phase5", "internal"] },
    { name: "Unlinked board photos", count: unlinkedBoard.length, href: "/messages", phases: ["phase4", "phase5", "internal"] },
    // Phase 5
    { name: "Visual insights ready", count: s.products.length, href: "/insights", phases: ["phase5", "internal"] },
    { name: "Supplier patterns", count: s.parties.filter((p) => p.party_type === "supplier").length, href: "/insights", phases: ["phase5", "internal"] },
    { name: "Karigar performance", count: s.parties.filter((p) => ["karigar", "tailor", "dyer", "finisher"].includes(p.party_type)).length, href: "/insights", phases: ["phase5", "internal"] },
    { name: "AI suggestions", count: 0, href: "/insights", phases: ["phase5", "internal"] },
  ];

  const cards = allCards.filter((c) => c.phases.includes(effectivePhase));

  const subtitles: Record<string, string> = {
    phase1: "Phase 1 focus: purchase entries, product photos, godown movements, GST export, legacy enrichment.",
    phase2: "Phase 2 adds: WIP jobs, overdue jobwork, QC returns, cost entries.",
    phase3: "Phase 3 adds: recent sales, catalog interactions, discount approvals, dead stock.",
    phase4: "Phase 4 adds: active boards, unlinked supplier/karigar messages.",
    phase5: "Phase 5 adds: visual insights, supplier/karigar performance, AI suggestions.",
    internal: "Internal view: all attention cards across every phase.",
  };

  return (
    <div>
      <HubHeader
        title="Home / Needs Attention"
        subtitle={subtitles[effectivePhase] ?? subtitles.internal}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map(({ name, count, href }) => (
          <OSCard key={name} href={href} title={String(count)} subtitle={name} />
        ))}
      </div>
      <section className="mt-6 grid gap-4 lg:grid-cols-2">
        <OSCard
          title="OS-first shift"
          subtitle="AI is not required. Workflow events, photos, movements, messages, and accounting side-effects drive the system."
          tone="bg-white"
        />
        <OSCard
          title="Progressive exposure"
          subtitle={
            effectivePhase === "internal"
              ? "Internal mode shows everything. Switch phase preview to simulate pilot views."
              : `Current phase: ${effectivePhase}. Hidden modules remain built — they unlock in later phases.`
          }
          tone="bg-white"
        />
      </section>
      {isInternalMode && isModuleEnabled("raw_event_log") && (
        <section className="mt-4">
          <OSCard title={`${s.rawEvents.length} raw events`} subtitle="Event log tagged with active_phase for analytics." tone="bg-sageSoft/30" />
        </section>
      )}
    </div>
  );
}
