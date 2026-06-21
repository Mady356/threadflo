"use client";

import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintSelectedBarcodesPage() {
  return (
    <Suspense fallback={<section className="mx-auto max-w-5xl bg-white p-8 text-black">Loading labels...</section>}>
      <PrintSelectedBarcodesContent />
    </Suspense>
  );
}

function PrintSelectedBarcodesContent() {
  const s = useOSStore();
  const searchParams = useSearchParams();
  const [copies, setCopies] = useState(1);
  const ids = useMemo(() => (searchParams.get("ids") || "").split(",").map((id) => id.trim()).filter(Boolean), [searchParams]);
  const products = ids.map((id) => s.products.find((product) => product.id === id)).filter(Boolean);

  return (
    <section className="mx-auto max-w-5xl bg-white p-8 text-black print:p-0">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h2 className="text-2xl font-black">Barcode Labels</h2>
          <p className="mt-1 text-sm font-bold text-black/55">{products.length} selected item{products.length === 1 ? "" : "s"}</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm font-black">
            Copies
            <input
              type="number"
              min={1}
              max={20}
              value={copies}
              onChange={(event) => setCopies(Math.max(1, Math.min(20, Number(event.target.value) || 1)))}
              className="ml-2 w-20 rounded-md border border-black px-2 py-1 text-right"
            />
          </label>
          <button onClick={() => window.print()} className="rounded-md bg-black px-4 py-2 text-sm font-black text-white">Print</button>
        </div>
      </div>

      {products.length ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          {products.flatMap((product) => Array.from({ length: copies }).map((_, index) => (
            <div key={`${product!.id}-${index}`} className="break-inside-avoid border border-black p-3 text-center">
              <p className="text-xs">{s.businessGroup.name}</p>
              <p className="mt-1 line-clamp-2 min-h-10 font-black">{product!.title}</p>
              <p className="mt-2 border border-black py-2 font-mono text-lg font-black">{product!.barcode || product!.palki_sku || product!.id}</p>
              <p className="mt-1 font-mono text-[10px]">Item {product!.id}</p>
              <p className="mt-1 font-mono text-[10px]">SKU {product!.palki_sku || "Pending"}</p>
              <p className="mt-1 text-sm">{product!.price_band}</p>
            </div>
          )))}
        </div>
      ) : (
        <div className="rounded-xl border border-black p-6 text-center">
          <p className="font-black">No selected items found.</p>
        </div>
      )}
    </section>
  );
}
