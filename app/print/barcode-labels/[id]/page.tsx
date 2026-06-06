"use client";

import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintBarcodeLabelsPage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const product = s.products.find((p) => p.id === id) || s.products[0];
  return <section className="mx-auto max-w-4xl bg-white p-8 text-black print:p-0"><h2 className="mb-5 text-2xl font-black">Barcode Labels</h2><div className="grid grid-cols-2 gap-4 md:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="border border-black p-3 text-center"><p className="text-xs">{s.businessGroup.name}</p><p className="mt-1 font-black">{product?.title}</p><p className="mt-2 border border-black py-2 font-mono">{product?.barcode || product?.palki_sku || product?.id}</p><p className="mt-1 text-sm">{product?.price_band}</p></div>)}</div></section>;
}
