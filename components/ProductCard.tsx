"use client";

import Link from "next/link";
import { MapPin, Package, Sparkles } from "lucide-react";
import { StageBadge } from "@/components/StageBadge";
import { TextileVisual } from "@/components/TextileVisual";
import type { Product } from "@/lib/types";

export function ProductCard({ product, actions, compact = false }: { product: Product; actions?: React.ReactNode; compact?: boolean }) {
  return (
    <article className="overflow-hidden rounded-lg bg-white shadow-soft ring-1 ring-ink/10">
      <Link href={`/products/${product.id}`} className="block">
        <div className={`relative ${compact ? "aspect-[5/4]" : "aspect-[4/5]"} bg-stone-200`}>
          <TextileVisual title={product.title} color={product.color} category={product.category} />
          <div className="absolute left-3 top-3">
            <StageBadge value={product.status} />
          </div>
        </div>
      </Link>
      <div className="space-y-3 p-4">
        <div>
          <div className="flex items-start justify-between gap-3">
            <Link href={`/products/${product.id}`} className="text-base font-bold leading-tight text-ink hover:text-peacock">
              {product.title}
            </Link>
            <span className="shrink-0 text-sm font-semibold text-ink">Rs {product.price.toLocaleString("en-IN")}</span>
          </div>
          <p className="mt-1 text-sm text-ink/60">{product.sku}</p>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs text-ink/70">
          <span className="flex items-center gap-1.5"><Sparkles size={14} />{product.fabric}</span>
          <span className="flex items-center gap-1.5"><Package size={14} />Stock {product.stock}</span>
          <span className="col-span-2 flex items-center gap-1.5"><MapPin size={14} />{product.current_location}</span>
        </div>
        {actions}
      </div>
    </article>
  );
}
