"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { EmptyAnalytics, OwnerFreshness } from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useWorkerFormMode } from "@/lib/worker-form-mode";
import type { InventoryAgeingBucket } from "@/lib/owner/types";

export function OwnerAgeingItemListPage() {
  const search = useSearchParams();
  const days = (Number(search.get("days") || 90) || 90) as InventoryAgeingBucket;
  const { ageing, generatedAt, demoOverlay } = useOwnerAnalytics(
    [30, 60, 90, 120].includes(days) ? days : 90,
  );
  const { isPhoneMode, hydrated } = useWorkerFormMode();
  const phone = hydrated && isPhoneMode;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [supplier, setSupplier] = useState("all");

  const categories = useMemo(
    () => ["all", ...Array.from(new Set(ageing.products.map((p) => p.category)))],
    [ageing.products],
  );
  const suppliers = useMemo(
    () => ["all", ...Array.from(new Set(ageing.products.map((p) => p.supplierName)))],
    [ageing.products],
  );

  const filtered = ageing.products.filter((row) => {
    if (category !== "all" && row.category !== category) return false;
    if (supplier !== "all" && row.supplierName !== supplier) return false;
    if (query) {
      const hay = `${row.title} ${row.code} ${row.supplierName}`.toLowerCase();
      if (!hay.includes(query.toLowerCase())) return false;
    }
    return true;
  });

  return (
    <div className="grid gap-6">
      <header className="grid gap-2">
        <Link href={`/owner/inventory/ageing?days=${days}`} className="text-sm font-semibold text-sageDark">
          ← Ageing
        </Link>
        <h1 className="font-display text-3xl text-ink">{days}+ day items</h1>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>

      <div className="grid gap-2 sm:grid-cols-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search products"
          className="h-11 rounded-xl bg-white px-3 text-sm ring-1 ring-border/60 outline-none focus:ring-sage/40"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="h-11 rounded-xl bg-white px-3 text-sm ring-1 ring-border/60"
        >
          {categories.map((c) => (
            <option key={c} value={c}>{c === "all" ? "All categories" : c}</option>
          ))}
        </select>
        <select
          value={supplier}
          onChange={(e) => setSupplier(e.target.value)}
          className="h-11 rounded-xl bg-white px-3 text-sm ring-1 ring-border/60"
        >
          {suppliers.map((s) => (
            <option key={s} value={s}>{s === "all" ? "All suppliers" : s}</option>
          ))}
        </select>
      </div>

      {!filtered.length ? (
        <EmptyAnalytics
          title="No matching items"
          body="Try clearing filters, or record more purchases and movements so ageing inventory can be calculated."
        />
      ) : phone ? (
        <div className="grid gap-3">
          {filtered.map((row) => (
            <Link
              key={row.productId}
              href={`/owner/inventory/items/${encodeURIComponent(row.productId)}?days=${days}`}
              className="rounded-2xl bg-white p-4 ring-1 ring-border/50"
            >
              <p className="font-semibold text-ink">{row.title}</p>
              <p className="mt-1 text-xs font-medium text-muted">{row.code}</p>
              <div className="mt-3 flex items-center justify-between text-sm">
                <span className="text-muted">{row.quantity} {row.unit}</span>
                <span className="font-semibold text-ink">{formatOwnerInr(row.value, { compact: false })}</span>
              </div>
              <p className="mt-2 text-xs font-semibold text-sageDark">{row.daysAged} days →</p>
            </Link>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-border/50">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-border/60 text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">Item</th>
                <th className="px-4 py-3 font-semibold">Category</th>
                <th className="px-4 py-3 font-semibold">Supplier</th>
                <th className="px-4 py-3 font-semibold">Qty</th>
                <th className="px-4 py-3 font-semibold">Value</th>
                <th className="px-4 py-3 font-semibold">Days</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.productId} className="border-b border-border/40 last:border-0">
                  <td className="px-4 py-3">
                    <Link href={`/owner/inventory/items/${encodeURIComponent(row.productId)}?days=${days}`} className="font-semibold text-ink hover:text-sageDark">
                      {row.title}
                    </Link>
                    <p className="text-xs text-muted">{row.code}</p>
                  </td>
                  <td className="px-4 py-3 text-muted">{row.category}</td>
                  <td className="px-4 py-3 text-muted">{row.supplierName}</td>
                  <td className="px-4 py-3">{row.quantity} {row.unit}</td>
                  <td className="px-4 py-3">{formatOwnerInr(row.value, { compact: false })}</td>
                  <td className="px-4 py-3 font-semibold text-sageDark">{row.daysAged}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
