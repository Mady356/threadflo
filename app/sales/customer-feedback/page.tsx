"use client";
import Link from "next/link";
import { StatusBadge } from "@/components/os/StatusBadge";
import { useOSStore } from "@/lib/os-store";
export default function SalesCustomerFeedbackPage() {
  const s = useOSStore();
  return <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.interactions.map((item) => <Link key={item.id} href={`/products/${item.product_id}`} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={item.interaction_type} /><p className="mt-3 font-black">{s.products.find((product) => product.id === item.product_id)?.title || "Product"}</p><p className="mt-1 text-sm font-bold text-ink/55">{item.reason || item.notes || "Customer interaction"} · {item.occasion || "No occasion"}</p></Link>)}</section>;
}
