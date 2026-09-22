"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  EmptyAnalytics,
  OwnerFreshness,
  OwnerSection,
  ShareBars,
} from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import type { InventoryAgeingBucket } from "@/lib/owner/types";

const BUCKETS: InventoryAgeingBucket[] = [30, 60, 90, 120];

export function OwnerInventoryAgeingPage() {
  const search = useSearchParams();
  const router = useRouter();
  const raw = Number(search.get("days") || 90);
  const days = (BUCKETS.includes(raw as InventoryAgeingBucket) ? raw : 90) as InventoryAgeingBucket;
  const { ageing, generatedAt, demoOverlay } = useOwnerAnalytics(days);

  return (
    <div className="grid gap-8">
      <header className="grid gap-2">
        <Link href="/owner/inventory" className="text-sm font-semibold text-sageDark">
          ← Inventory
        </Link>
        <h1 className="font-display text-3xl text-ink">Inventory ageing</h1>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>

      <div className="flex flex-wrap gap-2">
        {BUCKETS.map((bucket) => (
          <button
            key={bucket}
            type="button"
            onClick={() => router.push(`/owner/inventory/ageing?days=${bucket}`)}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
              days === bucket ? "bg-sage text-white" : "bg-white text-ink ring-1 ring-border/60"
            }`}
          >
            {bucket}+ days
          </button>
        ))}
      </div>

      {ageing.productCount === 0 ? (
        <EmptyAnalytics
          title={`${days}+ days`}
          body="Not enough movement history yet. As your team records purchases, transfers and sales, Satvaseekr will begin identifying ageing inventory."
        />
      ) : (
        <>
          <div className="grid gap-1">
            <p className="font-display text-3xl text-ink">{formatOwnerInr(ageing.totalValue)}</p>
            <p className="text-sm text-muted">
              {ageing.productCount} products · {ageing.pieceCount} pieces
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            <OwnerSection title="By category">
              <div className="rounded-2xl bg-white p-4 ring-1 ring-border/50">
                <ShareBars rows={ageing.byCategory} />
              </div>
            </OwnerSection>
            <OwnerSection title="By supplier">
              <div className="rounded-2xl bg-white p-4 ring-1 ring-border/50">
                <ShareBars rows={ageing.bySupplier} />
              </div>
            </OwnerSection>
          </div>

          <Link
            href={`/owner/inventory/items?days=${days}`}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-sage px-5 text-sm font-semibold text-white"
          >
            View {ageing.productCount} items
          </Link>
        </>
      )}
    </div>
  );
}
