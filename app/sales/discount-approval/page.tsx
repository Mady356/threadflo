"use client";
import { StatusBadge } from "@/components/os/StatusBadge";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { useOSStore } from "@/lib/os-store";
export default function SalesDiscountApprovalPage() {
  const s = useOSStore();
  const rows = s.saleEntries.filter((sale) => sale.discount_total > 0);
  const decide = (saleId: string, action: "discount_approved" | "discount_rejected") => s.logEvent({ entity_type: "sale_entry", entity_id: saleId, event_type: action, actor_user_id: s.activeUser.id, source: "sales_discount", raw_payload: { sale_id: saleId }, normalized_payload: { action }, notes: action === "discount_approved" ? "Discount approved" : "Discount rejected" });
  return <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((sale) => <article key={sale.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="needs approval" /><p className="mt-3 font-black">{sale.invoice_number || sale.id}</p><p className="mt-1 text-sm font-bold text-ink/55">Discount Rs {sale.discount_total.toLocaleString("en-IN")} · Total Rs {sale.total.toLocaleString("en-IN")}</p><div className="mt-4 flex flex-wrap gap-2"><QuickActionButton tone="success" onClick={() => decide(sale.id, "discount_approved")}>Approve</QuickActionButton><QuickActionButton tone="danger" onClick={() => decide(sale.id, "discount_rejected")}>Reject</QuickActionButton></div></article>)}{!rows.length && <div className="rounded-2xl bg-white p-5 font-black text-ink shadow-satva ring-1 ring-ink/5">No discount approvals pending.</div>}</section>;
}
