import Link from "next/link";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { getProductDisplayCode } from "@/lib/business-product-codes";
import type * as T from "@/lib/os-types";

export function ProductThumbnailCard({ product, href }: { product: T.Product; href?: string }) {
  const card = <article className="overflow-hidden rounded-2xl bg-white shadow-canopy ring-1 ring-border/70"><div className="relative aspect-[4/5]"><TextileVisual title={product.title} color={product.color_note?.includes("blue") ? "Soft blue" : product.color_note?.includes("pink") || product.color_note?.includes("rani") ? "Rani pink" : "Ivory gold"} category={product.category}/></div><div className="space-y-2 p-3"><p className="font-semibold text-ink">{product.title}</p><p className="text-sm text-ink/55">{getProductDisplayCode(product)}</p><StatusBadge value={product.status}/></div></article>;
  return href ? <Link href={href}>{card}</Link> : card;
}
