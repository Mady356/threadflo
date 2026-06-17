"use client";
import { useState } from "react";
import Link from "next/link";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { useOSStore } from "@/lib/os-store";
import type { InteractionType } from "@/lib/os-types";
export default function SalesCustomerFeedbackPage() {
  const s = useOSStore();
  const [productId, setProductId] = useState(s.products[0]?.id || "");
  const [type, setType] = useState<InteractionType>("liked");
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState("");
  const saveFeedback = () => {
    if (!productId) {
      setStatus("Select a product before saving feedback.");
      return;
    }
    const record = s.addInteraction(productId, type, reason || undefined);
    setStatus(record ? "Feedback saved." : "Could not save feedback.");
    if (record) setReason("");
  };
  return <div className="space-y-4"><section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="grid gap-3 md:grid-cols-[1fr_220px_1fr_auto]"><select value={productId} onChange={(event) => setProductId(event.target.value)} className="rounded-2xl bg-mist px-3 py-3 text-sm font-black text-ink outline-none">{s.products.map((product) => <option key={product.id} value={product.id}>{product.title}</option>)}</select><select value={type} onChange={(event) => setType(event.target.value as InteractionType)} className="rounded-2xl bg-mist px-3 py-3 text-sm font-black text-ink outline-none">{["liked", "rejected", "asked_similar", "shown", "wishlisted"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select><input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason or note" className="rounded-2xl bg-mist px-3 py-3 text-sm font-black text-ink outline-none placeholder:text-ink/35" /><QuickActionButton onClick={saveFeedback}>Save</QuickActionButton></div>{status && <p className="mt-3 rounded-2xl bg-mist p-3 text-sm font-black text-ink/60">{status}</p>}</section><section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.interactions.map((item) => <Link key={item.id} href={`/products/${item.product_id}`} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={item.interaction_type} /><p className="mt-3 font-black">{s.products.find((product) => product.id === item.product_id)?.title || "Product"}</p><p className="mt-1 text-sm font-bold text-ink/55">{item.reason || item.notes || "Customer interaction"} · {item.occasion || "No occasion"}</p></Link>)}{s.interactions.length === 0 && <div className="rounded-2xl bg-white p-5 font-black text-ink shadow-satva ring-1 ring-ink/5">No feedback yet.</div>}</section></div>;
}
