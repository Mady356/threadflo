"use client";

import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintGodownTransferPage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const movement = s.movements.find((m) => m.id === id) || s.movements[0];
  const product = s.products.find((p) => p.id === movement?.product_id);
  const rows = [
    ["Business", s.businessGroup.name],
    ["Date", movement?.created_at?.slice(0, 10) || ""],
    ["Product", product?.title || "Product"],
    ["From", s.locations.find((l) => l.id === movement?.from_location_id)?.name || "Source"],
    ["To", s.locations.find((l) => l.id === movement?.to_location_id)?.name || "Destination"],
    ["Quantity", String(movement?.quantity || 0)],
    ["Reason", movement?.reason || "Stock moved"],
    ["Authorized by", s.activeUser.name],
  ];
  return <section className="mx-auto max-w-3xl bg-white p-8 text-black print:p-0"><h2 className="border-b border-black pb-3 text-2xl font-black">Godown Transfer Slip</h2><div className="mt-5 grid gap-2 text-sm">{rows.map(([k,v]) => <div key={k} className="grid grid-cols-[160px_1fr] border-b border-black/20 py-2"><strong>{k}</strong><span>{v}</span></div>)}</div><div className="mt-10 grid grid-cols-2 gap-10 text-sm"><div className="border-t border-black pt-2">Issued by</div><div className="border-t border-black pt-2">Received by</div></div></section>;
}
