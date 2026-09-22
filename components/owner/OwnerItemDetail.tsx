"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { ActionList, OwnerFreshness } from "@/components/owner/ui";
import { buildAgeingRecommendedActions } from "@/lib/owner/actions";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import type { InventoryAgeingBucket } from "@/lib/owner/types";

export function OwnerItemDetailPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const days = (Number(search.get("days") || 90) || 90) as InventoryAgeingBucket;
  const productId = decodeURIComponent(params.id || "");
  const { ageing, input, generatedAt, demoOverlay } = useOwnerAnalytics(
    [30, 60, 90, 120].includes(days) ? days : 90,
  );
  const [tab, setTab] = useState<"overview" | "movement" | "purchase" | "sales">("overview");

  const row = ageing.products.find((p) => p.productId === productId)
    || (() => {
      // Fall back to any product in analytics input
      const product = input.products.find((p) => p.id === productId);
      if (!product) return null;
      const units = input.inventoryUnits.filter((u) => u.product_id === productId);
      const master = input.itemMasters.find((m) => m.id === product.item_master_id);
      const qty = units.reduce((s, u) => s + (Number(u.quantity) || 0), 0);
      const value = units.reduce((s, u) => s + (Number(u.cost_price || 0) * Number(u.quantity || 0)), 0);
      return {
        productId,
        itemMasterId: product.item_master_id || null,
        title: product.title,
        code: product.business_product_code || productId,
        category: product.category,
        supplierId: product.supplier_id || null,
        supplierName: input.parties.find((p) => p.id === product.supplier_id)?.name || "—",
        quantity: qty,
        unit: master?.default_unit || "pcs",
        value,
        daysAged: 0,
        locationId: product.current_location_id || null,
        colour: master?.colour || product.color_note,
        fabric: master?.fabric || null,
        lastMovementAt: units[0]?.received_date || null,
      };
    })();

  const movements = useMemo(
    () => input.movements.filter((m) => m.product_id === productId).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [input.movements, productId],
  );
  const sales = useMemo(
    () => input.saleLines.filter((line) => line.product_id === productId),
    [input.saleLines, productId],
  );
  const purchases = useMemo(
    () => input.purchaseLines.filter((line) => line.product_id === productId || line.mapped_product_passport_id === productId),
    [input.purchaseLines, productId],
  );

  if (!row) {
    return (
      <div className="py-16 text-center">
        <p className="font-display text-2xl text-ink">Product not found</p>
        <Link href={`/owner/inventory/items?days=${days}`} className="mt-4 inline-block text-sm font-semibold text-sageDark">
          ← Back to items
        </Link>
      </div>
    );
  }

  const actions = buildAgeingRecommendedActions(ageing).map((action) => ({
    ...action,
    entityIds: [productId],
    href: action.type === "transfer_stock"
      ? `/transfer?from=owner&productIds=${encodeURIComponent(productId)}`
      : action.href,
  }));

  return (
    <div className="grid gap-6 lg:grid-cols-[1.4fr_0.9fr]">
      <div className="grid gap-6">
        <header className="grid gap-2">
          <Link href={`/owner/inventory/items?days=${days}`} className="text-sm font-semibold text-sageDark">
            ← Items
          </Link>
          <h1 className="font-display text-3xl text-ink">{row.title}</h1>
          <p className="text-sm font-medium text-muted">{row.code}</p>
          <div className="flex flex-wrap gap-2">
            {row.daysAged >= 90 ? (
              <span className="rounded-full bg-sageSoft px-2.5 py-1 text-xs font-semibold text-sageDark">Slow moving</span>
            ) : null}
            {row.daysAged > 0 ? (
              <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-ink ring-1 ring-border/60">{row.daysAged} days</span>
            ) : null}
          </div>
          <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
        </header>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/50">
            <p className="text-xs text-muted">Stock</p>
            <p className="mt-1 font-display text-xl">{row.quantity} {row.unit}</p>
          </div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/50">
            <p className="text-xs text-muted">Value</p>
            <p className="mt-1 font-display text-xl">{formatOwnerInr(row.value, { compact: false })}</p>
          </div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/50">
            <p className="text-xs text-muted">Category</p>
            <p className="mt-1 font-semibold">{row.category}</p>
          </div>
          <div className="rounded-2xl bg-white p-3 ring-1 ring-border/50">
            <p className="text-xs text-muted">Supplier</p>
            <p className="mt-1 font-semibold">{row.supplierName}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(["overview", "movement", "purchase", "sales"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold capitalize ${
                tab === key ? "bg-sage text-white" : "bg-white text-ink ring-1 ring-border/60"
              }`}
            >
              {key}
            </button>
          ))}
        </div>

        <div className="rounded-2xl bg-white p-4 ring-1 ring-border/50">
          {tab === "overview" ? (
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-muted">Material</dt><dd className="font-semibold text-ink">{row.fabric || "—"}</dd></div>
              <div><dt className="text-muted">Colour</dt><dd className="font-semibold text-ink">{row.colour || "—"}</dd></div>
              <div><dt className="text-muted">Last movement</dt><dd className="font-semibold text-ink">{row.lastMovementAt ? new Date(row.lastMovementAt).toLocaleDateString("en-IN") : "—"}</dd></div>
              <div><dt className="text-muted">Location</dt><dd className="font-semibold text-ink">{row.locationId || "—"}</dd></div>
            </dl>
          ) : null}
          {tab === "movement" ? (
            movements.length ? (
              <ul className="grid gap-2 text-sm">
                {movements.map((m) => (
                  <li key={m.id} className="flex justify-between gap-3 border-b border-border/40 py-2 last:border-0">
                    <span>{m.movement_type} · {m.quantity}</span>
                    <span className="text-muted">{new Date(m.created_at).toLocaleDateString("en-IN")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">No movement history recorded.</p>
          ) : null}
          {tab === "purchase" ? (
            purchases.length ? (
              <ul className="grid gap-2 text-sm">
                {purchases.map((line) => (
                  <li key={line.id} className="flex justify-between gap-3 border-b border-border/40 py-2 last:border-0">
                    <span>{line.normalized_description || line.raw_description}</span>
                    <span className="text-muted">{line.quantity} @ {formatOwnerInr(line.rate, { compact: false })}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">No purchase lines linked yet.</p>
          ) : null}
          {tab === "sales" ? (
            sales.length ? (
              <ul className="grid gap-2 text-sm">
                {sales.map((line) => (
                  <li key={line.id} className="flex justify-between gap-3 border-b border-border/40 py-2 last:border-0">
                    <span>{line.quantity} sold</span>
                    <span className="text-muted">{formatOwnerInr(line.line_total || 0, { compact: false })}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">No sales recorded for this product.</p>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-3">
          <Link href={`/inventory/movements?product=${encodeURIComponent(productId)}`} className="inline-flex min-h-11 items-center rounded-xl bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border/70">
            View movement history
          </Link>
          <Link href={`/transfer?from=owner&productIds=${encodeURIComponent(productId)}`} className="inline-flex min-h-11 items-center rounded-xl bg-sage px-4 text-sm font-semibold text-white">
            Take Action
          </Link>
        </div>
      </div>

      <aside className="grid gap-4 lg:sticky lg:top-24 lg:self-start">
        <h2 className="font-display text-xl text-ink">Recommended actions</h2>
        <ActionList actions={actions.slice(0, 3)} />
        <Link href={`/owner/ask?insight=${encodeURIComponent("insight-inventory-ageing-90")}&q=${encodeURIComponent("Why is this stock not moving?")}`} className="text-sm font-semibold text-sageDark">
          Ask Satvaseekr about this item →
        </Link>
      </aside>
    </div>
  );
}
