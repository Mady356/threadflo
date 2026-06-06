"use client";

import { HubHeader } from "@/components/HubHeader";
import { DiscoverActions } from "@/components/QuickActions";
import { ProductCard } from "@/components/ProductCard";
import { useAppStore } from "@/lib/store";

export default function DiscoverPage() {
  const { products, partners, discoverAction } = useAppStore();
  const feed = products.filter((product) => ["discover", "saved", "sample_requested", "ordered"].includes(product.status)).slice(0, 12);
  return (
    <div>
      <HubHeader title="Discover" subtitle="A supplier image feed: mark interest, sample, order, or ignore as naturally as replying to a catalog message." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {feed.map((product) => {
          const supplier = partners.find((item) => item.id === product.supplier_id);
          return (
            <ProductCard
              key={product.id}
              product={product}
              actions={
                <div className="space-y-3">
                  <div className="rounded-md bg-mist p-3 text-sm">
                    <p className="font-semibold">{supplier?.name}</p>
                    <p className="text-ink/60">AI guess: {product.category} near Rs {product.price.toLocaleString("en-IN")}</p>
                  </div>
                  <DiscoverActions onAction={(action) => discoverAction(product.id, action)} />
                </div>
              }
            />
          );
        })}
      </div>
    </div>
  );
}
