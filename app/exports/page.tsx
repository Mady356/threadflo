"use client";

import { useMemo, useState } from "react";
import { HubHeader } from "@/components/HubHeader";
import { useAppStore } from "@/lib/store";
import { exportAccountingPlaceholder, exportInventory, exportProductMaster, exportQCReport, exportSalesFeedback } from "@/lib/exporters";

export default function ExportsPage() {
  const store = useAppStore();
  const [kind, setKind] = useState("product master");
  const output = useMemo(() => {
    if (kind === "inventory") return exportInventory(store.inventoryUnits);
    if (kind === "qc report") return exportQCReport(store.qcIssues);
    if (kind === "sales feedback") return exportSalesFeedback(store.customerFeedback);
    if (kind === "accounting placeholder") return exportAccountingPlaceholder(store.products);
    return exportProductMaster(store.products);
  }, [kind, store]);
  return <div>
    <HubHeader title="Imports / Exports" subtitle="Lightweight CSV exports for operations and accounting handoff. Old data imports are handled through Settings and Finance." />
    <div className="rounded-lg bg-white p-4 shadow-soft ring-1 ring-ink/10">
      <select value={kind} onChange={(event) => setKind(event.target.value)} className="mb-3 min-h-11 rounded-md border border-ink/10 bg-mist px-3 font-semibold outline-none">
        {["product master", "inventory", "qc report", "sales feedback", "accounting placeholder"].map((item) => <option key={item}>{item}</option>)}
      </select>
      <textarea readOnly value={output} className="h-[520px] w-full rounded-md border border-ink/10 bg-mist p-3 font-mono text-xs outline-none" />
    </div>
  </div>;
}
