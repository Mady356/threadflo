"use client";
import { useState } from "react";
import { StatusBadge } from "@/components/os/StatusBadge";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { useOSStore } from "@/lib/os-store";
export default function SalesDiscountApprovalPage() {
  const s = useOSStore();
  const [status, setStatus] = useState("");
  const rows = s.saleEntries.filter((sale) => sale.discount_total > 0 && !["approved", "rejected"].includes(sale.discount_approval_status || "requested"));
  const decide = (saleId: string, action: "approved" | "rejected") => {
    const result = s.updateDiscountApproval(saleId, action);
    setStatus(result ? `Discount ${action}.` : "Could not update discount request.");
  };
  return <div className="space-y-3">{status && <p className="rounded-2xl bg-mist p-3 text-sm font-black text-ink/60">{status}</p>}<section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((sale) => <article key={sale.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="needs approval" /><p className="mt-3 font-black">{sale.invoice_number || sale.id}</p><p className="mt-1 text-sm font-bold text-ink/55">Discount Rs {sale.discount_total.toLocaleString("en-IN")} · Total Rs {sale.total.toLocaleString("en-IN")}</p><div className="mt-4 flex flex-wrap gap-2"><QuickActionButton tone="success" onClick={() => decide(sale.id, "approved")}>Approve</QuickActionButton><QuickActionButton tone="danger" onClick={() => decide(sale.id, "rejected")}>Reject</QuickActionButton></div></article>)}{!rows.length && <div className="rounded-2xl bg-white p-5 font-black text-ink shadow-satva ring-1 ring-ink/5">No discount approvals pending.</div>}</section></div>;
}
