"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  OwnerEmpty,
  OwnerFreshness,
  OwnerMetricRow,
  OwnerPage,
  OwnerSection,
  OwnerShareBars,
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
  const { ageing, generatedAt, demoOverlay, input } = useOwnerAnalytics(days);
  const supplierShares = ageing.bySupplier.filter((row) => {
    const party = input.parties.find((p) => p.id === row.id || p.name === row.name);
    return !party || party.party_type === "supplier";
  });

  return (
    <OwnerPage
      title="Inventory ageing"
      actions={<Link href="/owner/inventory" className="text-sm font-semibold text-sageDark">← Inventory</Link>}
    >
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      <div className="flex flex-wrap gap-2">
        {BUCKETS.map((bucket) => (
          <button
            key={bucket}
            type="button"
            onClick={() => router.push(`/owner/inventory/ageing?days=${bucket}`)}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
              days === bucket ? "bg-sage text-white" : "bg-white text-ink ring-1 ring-[#e8dfd0]"
            }`}
          >
            {bucket}+ days
          </button>
        ))}
      </div>

      {ageing.productCount === 0 ? (
        <OwnerEmpty
          title={`${days}+ days`}
          body="Not enough movement history yet. As purchases, transfers and sales are recorded, ageing inventory will appear."
        />
      ) : (
        <>
          <OwnerMetricRow
            items={[
              { label: "Value", value: formatOwnerInr(ageing.totalValue) },
              { label: "Products", value: String(ageing.productCount) },
              { label: "Pieces", value: String(ageing.pieceCount) },
            ]}
          />

          <div className="grid gap-10 md:grid-cols-2">
            <OwnerSection title="By category">
              <OwnerShareBars rows={ageing.byCategory} />
            </OwnerSection>
            <OwnerSection title="By supplier">
              <OwnerShareBars rows={supplierShares} />
            </OwnerSection>
          </div>

          <Link
            href={`/owner/inventory/items?days=${days}`}
            className="inline-flex min-h-11 w-fit items-center text-sm font-semibold text-sageDark"
          >
            View {ageing.productCount} items →
          </Link>
        </>
      )}
    </OwnerPage>
  );
}
