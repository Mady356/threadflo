"use client";

import Link from "next/link";
import {
  EmptyAnalytics,
  OwnerFreshness,
  OwnerSection,
  ShareBars,
  StateShares,
} from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";

export function OwnerInventoryPage() {
  const { inventory, ageing, insights, generatedAt, demoOverlay } = useOwnerAnalytics(90);
  const keyInsights = insights.filter((i) => i.domain === "inventory");

  if (inventory.totalValue <= 0) {
    return (
      <EmptyAnalytics
        title="Inventory"
        body="Not enough stock records yet. As your team records purchases, transfers and sales, Satvaseekr will begin summarising inventory health."
      />
    );
  }

  return (
    <div className="grid gap-8">
      <header className="grid gap-1">
        <h1 className="font-display text-3xl text-ink">Inventory</h1>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>

      <div>
        <p className="text-xs font-medium text-muted">Total inventory value</p>
        <p className="font-display text-4xl text-ink">{formatOwnerInr(inventory.totalValue)}</p>
      </div>

      <OwnerSection title="Inventory state">
        <div className="max-w-md rounded-2xl bg-white p-4 ring-1 ring-border/50">
          <StateShares
            fast={inventory.fastShare}
            moderate={inventory.moderateShare}
            slow={inventory.slowShare}
          />
        </div>
      </OwnerSection>

      <OwnerSection title="Inventory by category">
        <div className="max-w-lg rounded-2xl bg-white p-4 ring-1 ring-border/50">
          <ShareBars rows={inventory.byCategory} />
        </div>
      </OwnerSection>

      <OwnerSection title="Key insights">
        <div className="grid gap-3">
          {keyInsights.length ? (
            keyInsights.map((insight) => (
              <Link
                key={insight.id}
                href={insight.href || `/owner/insights/${insight.id}`}
                className="rounded-2xl bg-white px-4 py-3 text-sm font-medium text-ink ring-1 ring-border/50"
              >
                {insight.title} →
              </Link>
            ))
          ) : ageing.productCount > 0 ? (
            <Link
              href="/owner/inventory/ageing?days=90"
              className="rounded-2xl bg-white px-4 py-3 text-sm font-medium text-ink ring-1 ring-border/50"
            >
              {formatOwnerInr(ageing.totalValue)} of inventory is 90+ days old →
            </Link>
          ) : (
            <p className="text-sm text-muted">No ageing concentration insights yet.</p>
          )}
          <Link href="/owner/inventory/ageing?days=90" className="text-sm font-semibold text-sageDark">
            Explore ageing →
          </Link>
        </div>
      </OwnerSection>
    </div>
  );
}
