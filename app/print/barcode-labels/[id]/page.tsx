"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintBarcodeLabelsPage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const [count, setCount] = useState(6);
  const product = s.products.find((p) => p.id === id) || s.products[0];
  return <section className="mx-auto max-w-4xl bg-white p-8 text-black print:p-0"><div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden"><h2 className="text-2xl font-black">Barcode Labels</h2><div className="flex items-center gap-2"><label className="text-sm font-black">Labels<input type="number" min={1} max={60} value={count} onChange={(event) => setCount(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} className="ml-2 w-20 rounded-md border border-black px-2 py-1 text-right" /></label><button onClick={() => window.print()} className="rounded-md bg-black px-4 py-2 text-sm font-black text-white">Print</button></div></div><div className="grid grid-cols-2 gap-4 md:grid-cols-3">{Array.from({ length: count }).map((_, i) => <div key={i} className="border border-black p-3 text-center"><p className="text-xs">{s.businessGroup.name}</p><p className="mt-1 line-clamp-2 min-h-10 font-black">{product?.title}</p><p className="mt-2 border border-black py-2 font-mono text-lg font-black">{product?.barcode || product?.palki_sku || product?.id}</p><p className="mt-1 font-mono text-[10px]">Item {product?.id}</p><p className="mt-1 font-mono text-[10px]">SKU {product?.palki_sku || "Pending"}</p><p className="mt-1 text-sm">{product?.price_band}</p></div>)}</div></section>;
}
