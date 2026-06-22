"use client";

import { useState } from "react";
import { StatusBadge } from "@/components/os/StatusBadge";
import { useOSStore } from "@/lib/os-store";

export function LegacyLookupPanel({ productId }: { productId?: string }) {
  const s = useOSStore();
  const [q, setQ] = useState("");
  const rows = s.legacy.filter((l) => (!productId || l.linked_product_id === productId) && (JSON.stringify(l.raw_payload).toLowerCase().includes(q.toLowerCase()) || l.legacy_system_name.toLowerCase().includes(q.toLowerCase())));

  return (
    <section className="rounded-2xl bg-white p-4 shadow-soft ring-1 ring-border">
      <div className="mb-3">
        <h3 className="font-black">Old data lookup</h3>
        <p className="text-sm text-ink/55">Old ERP data is read-only. Satvaseekr is source of truth for new entries.</p>
      </div>
      <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search old SKU, supplier, notes" className="mb-3 min-h-11 w-full rounded-lg bg-sageSoft px-3 outline-none" />
      <div className="overflow-hidden rounded-xl ring-1 ring-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-sageSoft text-xs uppercase text-ink/55"><tr><th className="p-3">Old record</th><th>Details</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows.map((l) => <tr key={l.id} className="border-t border-ink/10"><td className="p-3 font-bold">{l.legacy_system_name}<p className="text-xs text-ink/50">{l.legacy_record_id}</p></td><td className="max-w-[420px] truncate">{JSON.stringify(l.raw_payload)}</td><td><StatusBadge value={l.enrichment_status} /></td><td><button onClick={() => { const target = productId || s.products[0]?.id; if (target) s.linkLegacy(l.id, target); }} className="rounded-md bg-sage px-3 py-2 text-xs font-black text-white">Link</button></td></tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}
