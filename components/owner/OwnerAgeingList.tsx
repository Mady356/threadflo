"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { OwnerEmpty, OwnerEntityButton, OwnerFreshness, OwnerPage, OwnerTable } from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { useWorkerFormMode } from "@/lib/worker-form-mode";
import type { InventoryAgeingBucket } from "@/lib/owner/types";

export function OwnerAgeingItemListPage() {
  const search = useSearchParams();
  const days = (Number(search.get("days") || 90) || 90) as InventoryAgeingBucket;
  const bucket = ([30, 60, 90, 120].includes(days) ? days : 90) as InventoryAgeingBucket;
  const { ageing, generatedAt, demoOverlay } = useOwnerAnalytics(bucket);
  const { openProduct, openSupplier } = useOwnerPanel();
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
    <OwnerPage
      title={`${bucket}+ day items`}
      actions={<Link href={`/owner/inventory/ageing?days=${bucket}`} className="text-sm font-semibold text-sageDark">← Ageing</Link>}
    >
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      <div className="grid gap-2 sm:grid-cols-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search products"
          className="h-11 rounded-xl bg-white px-3 text-sm ring-1 ring-[#e8dfd0] outline-none focus:ring-sage/40"
        />
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="h-11 rounded-xl bg-white px-3 text-sm ring-1 ring-[#e8dfd0]">
          {categories.map((c) => <option key={c} value={c}>{c === "all" ? "All categories" : c}</option>)}
        </select>
        <select value={supplier} onChange={(e) => setSupplier(e.target.value)} className="h-11 rounded-xl bg-white px-3 text-sm ring-1 ring-[#e8dfd0]">
          {suppliers.map((s) => <option key={s} value={s}>{s === "all" ? "All suppliers" : s}</option>)}
        </select>
      </div>

      {!filtered.length ? (
        <OwnerEmpty title="No matching items" body="Try clearing filters, or record more purchases and movements." />
      ) : phone ? (
        <div className="grid gap-3">
          {filtered.map((row) => (
            <button
              key={row.productId}
              type="button"
              onClick={() => openProduct(row.productId)}
              className="rounded-2xl border border-[#e8dfd0] bg-white p-4 text-left"
            >
              <p className="font-semibold text-ink">{row.title}</p>
              <p className="mt-1 text-xs text-muted">{row.code}</p>
              <div className="mt-3 flex justify-between text-sm">
                <span className="text-muted">{row.quantity} {row.unit}</span>
                <span>{formatOwnerInr(row.value, { compact: false })}</span>
              </div>
              <p className="mt-2 text-xs font-semibold text-sageDark">{row.daysAged} days</p>
            </button>
          ))}
        </div>
      ) : (
        <OwnerTable headers={["Item", "Category", "Supplier", "Qty", "Value", "Days"]}>
          {filtered.map((row) => (
            <tr key={row.productId} className="border-b border-[#e8dfd0]/60 last:border-0">
              <td className="py-3 pr-4">
                <OwnerEntityButton onClick={() => openProduct(row.productId)}>{row.title}</OwnerEntityButton>
                <p className="text-xs text-muted">{row.code}</p>
              </td>
              <td className="py-3 pr-4 text-muted">{row.category}</td>
              <td className="py-3 pr-4">
                {row.supplierId ? (
                  <OwnerEntityButton onClick={() => openSupplier(row.supplierId!)}>{row.supplierName}</OwnerEntityButton>
                ) : row.supplierName}
              </td>
              <td className="py-3 pr-4">{row.quantity} {row.unit}</td>
              <td className="py-3 pr-4">{formatOwnerInr(row.value, { compact: false })}</td>
              <td className="py-3 font-semibold text-sageDark">{row.daysAged}</td>
            </tr>
          ))}
        </OwnerTable>
      )}
    </OwnerPage>
  );
}
