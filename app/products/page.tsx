import { Suspense } from "react";
import { ProductPassportFinder } from "@/components/os/ProductPassportFinder";

export default function ProductsPage() {
  return (
    <Suspense fallback={<section className="rounded-2xl bg-card p-5 text-sm font-medium text-muted ring-1 ring-border/70">Loading Product Passport Finder...</section>}>
      <ProductPassportFinder context="global" />
    </Suspense>
  );
}
