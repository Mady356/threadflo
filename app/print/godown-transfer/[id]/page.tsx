"use client";

import { businessDateOf, businessToday } from "@/lib/threadflo/business-calendar";
import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintGodownTransferPage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const movement = s.movements.find((item) => item.id === id) || s.movements[0];
  const product = s.products.find((item) => item.id === movement?.product_id);
  const from = s.locations.find((item) => item.id === movement?.from_location_id);
  const to = s.locations.find((item) => item.id === movement?.to_location_id);

  return <section className="mx-auto max-w-4xl bg-white p-8 text-black print:p-0">
    <div className="flex items-start justify-between border-b-2 border-black pb-3"><div><h1 className="text-2xl font-black">GODOWN TRANSFER SLIP</h1><p className="text-sm font-bold">{s.businessGroup.name}</p><p className="text-xs">Internal inventory movement record</p></div><div className="text-right"><p className="text-xs uppercase">Transfer No.</p><p className="font-black">{movement?.id || "Draft"}</p><p className="mt-2 text-xs uppercase">Date</p><p className="font-black">{businessDateOf(movement?.created_at) || businessToday()}</p></div></div>
    <table className="mt-5 w-full border-collapse text-sm"><thead><tr className="bg-black text-left text-white">{["Item Code", "Item", "From", "To", "Qty", "Reason"].map((h) => <th key={h} className="border border-black px-2 py-2">{h}</th>)}</tr></thead><tbody><tr><td className="border border-black px-2 py-2 font-bold">{product?.id || product?.barcode || "Item"}</td><td className="border border-black px-2 py-2">{product?.title || "Product"}</td><td className="border border-black px-2 py-2">{from?.name || "Source"}</td><td className="border border-black px-2 py-2">{to?.name || "Destination"}</td><td className="border border-black px-2 py-2">{movement?.quantity || 0}</td><td className="border border-black px-2 py-2">{movement?.reason || "Stock moved"}</td></tr></tbody></table>
    <div className="mt-5 grid grid-cols-2 gap-3 text-sm"><Info label="Authorized By" value={s.users.find((item) => item.id === movement?.authorized_by)?.name || s.activeUser.name} /><Info label="Movement Type" value={movement?.movement_type || "transfer"} /></div>
    <div className="mt-12 grid grid-cols-3 gap-8 text-sm"><div className="border-t border-black pt-2">Issued by</div><div className="border-t border-black pt-2">Transported by</div><div className="border-t border-black pt-2">Received by</div></div>
  </section>;
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="border border-black/40 p-2"><p className="text-[10px] font-black uppercase">{label}</p><p className="mt-1 font-bold">{value}</p></div>;
}
