"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";
import { getProductDisplayCode } from "@/lib/business-product-codes";

type ProductPassportCardProps = {
  product: {
    id: string;
    title: string;
    barcode?: string | null;
    palki_sku?: string | null;
    business_product_code?: string | null;
    status: string;
    category?: string;
    color_note?: string;
  };
  stage?: string;
  location?: string;
  quantity?: number;
  unit?: string;
  imageUrl?: string | null;
  tab?: "purchase" | "production" | "inventory" | "sales" | "visual-fingerprint";
  source?: string;
  customerId?: string | null;
  showPrice?: boolean;
  price?: number;
  actions?: React.ReactNode;
};

export function ProductPassportCard({
  product,
  stage,
  location,
  quantity,
  unit = "pcs",
  imageUrl,
  tab = "inventory",
  source,
  customerId,
  showPrice,
  price,
  actions,
}: ProductPassportCardProps) {
  const router = useRouter();
  const passportHref = `/products/${product.id}?tab=${tab}${source ? `&source=${source}` : ""}${customerId ? `&customer=${customerId}` : ""}`;
  const primaryStage = stage || product.status;
  const displayCode = getProductDisplayCode(product);

  return (
    <article
      role="link"
      tabIndex={0}
      onClick={() => router.push(passportHref)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          router.push(passportHref);
        }
      }}
      className="cursor-pointer overflow-hidden rounded-2xl bg-card shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/20"
      aria-label={`Open ${product.title} passport`}
    >
      <div className="flex gap-3 p-3">
        <Link href={passportHref} className="shrink-0">
          <div className="relative h-16 w-14 overflow-hidden rounded-xl bg-sageSoft ring-1 ring-border/70">
            {imageUrl ? (
              <img src={imageUrl} alt={product.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-sageDark/45">
                <Camera size={18} />
              </div>
            )}
          </div>
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Link href={passportHref} className="min-w-0 flex-1">
              <h3 className="line-clamp-1 text-sm font-semibold text-ink">{product.title}</h3>
              <p className="mt-0.5 text-xs font-medium text-ink/45">
                {displayCode}
              </p>
            </Link>
            <StatusBadge value={primaryStage} />
          </div>

          <div className="mt-2 grid gap-1 text-xs font-medium text-ink/60">
            {location && <p>{location}</p>}
            {quantity !== undefined && <p>{quantity} {unit}</p>}
            {showPrice && price !== undefined && <p className="font-semibold text-ink">Rs {price.toLocaleString("en-IN")}</p>}
          </div>

          {actions && <div className="mt-3 flex flex-wrap gap-2" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>{actions}</div>}
        </div>
      </div>
    </article>
  );
}
