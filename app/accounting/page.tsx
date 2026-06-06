"use client";

import { useEffect, useState } from "react";
import { Calculator, Download } from "lucide-react";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const tabs = ["purchase", "sales", "jobwork", "notes", "gst", "exports", "outstanding", "reports"] as const;
type AccountingTab = typeof tabs[number];

export default function AccountingPage() {
  const s = useOSStore();
  const [tab, setTab] = useState<AccountingTab>("purchase");
  const canView = ["owner", "admin", "accounts"].includes(s.activeUser.role);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as AccountingTab | null;
    if (value && tabs.includes(value)) setTab(value);
  }, []);
  const changeTab = (next: AccountingTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/accounting?tab=${next}`);
  };

  if (!canView) return <div className="rounded-2xl bg-white p-6 shadow-satva ring-1 ring-ink/5"><h2 className="text-2xl font-black">Accounting is restricted</h2><p className="mt-2 text-sm text-ink/55">Owner, admin, and accounts roles can open this page.</p></div>;

  const purchaseTx = s.accounting.filter((a) => a.transaction_type === "purchase");
  const salesTx = s.accounting.filter((a) => a.transaction_type === "sale");
  const costTx = s.accounting.filter((a) => a.transaction_type === "cost_entry");
  const warnings = ["Missing HSN", "Missing GSTIN", "Tax rate review", "Inter-entity pricing", "Return/write-off review"];

  return (
    <div>
      <WorkspaceHeader title="Accounting" purpose="CA-friendly ledgers, jobwork costs, debit/credit notes, GST review, exports, and outstanding balances." icon={Calculator} metrics={[
        { label: "Purchases", value: purchaseTx.length, tone: "active" },
        { label: "Sales", value: salesTx.length, tone: "success" },
        { label: "Jobwork Costs", value: costTx.length, tone: "warning" },
        { label: "Notes", value: s.debitCreditNotes.length, tone: "neutral" },
        { label: "Warnings", value: warnings.length, tone: "danger" },
      ]} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => changeTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{formatHumanLabel(x === "gst" ? "GST Review" : x === "notes" ? "Debit / Credit Notes" : x)}</button>)}</div>

      {(tab === "purchase" || tab === "sales" || tab === "jobwork") && <section className="overflow-hidden rounded-2xl bg-white shadow-satva ring-1 ring-ink/5">
        <table className="w-full text-left text-sm"><thead className="bg-mist text-xs uppercase text-ink/55"><tr><th className="p-3">Type</th><th>Reference</th><th>Entity</th><th>Amount</th><th>Status</th></tr></thead><tbody>{(tab === "purchase" ? purchaseTx : tab === "sales" ? salesTx : costTx).map((a) => <tr key={a.id} className="border-t border-ink/10"><td className="p-3 font-bold">{formatHumanLabel(a.transaction_type)}</td><td>{a.related_entity_type}</td><td>{s.companyEntities.find((e) => e.id === a.company_entity_id)?.name}</td><td>Rs {a.amount.toLocaleString("en-IN")}</td><td><StatusBadge value={a.export_status} /></td></tr>)}</tbody></table>
      </section>}

      {tab === "notes" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex items-center justify-between"><h3 className="text-xl font-black">Debit / Credit Notes</h3><div className="flex gap-2"><QuickActionButton tone="light" onClick={() => s.createDebitCreditNote("debit")}>Debit note</QuickActionButton><QuickActionButton tone="light" onClick={() => s.createDebitCreditNote("credit")}>Credit note</QuickActionButton></div></div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.debitCreditNotes.map((n) => <div key={n.id} className="rounded-2xl bg-mist p-3"><StatusBadge value={n.note_type} /><p className="mt-2 font-black">Rs {n.amount}</p><p className="text-sm text-ink/55">{n.reason}</p></div>)}</div></section>}
      {tab === "gst" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{warnings.map((w) => <div key={w} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="needs review" /><p className="mt-3 font-black">{w}</p><p className="mt-2 text-sm text-ink/55">Review HSN, GSTIN, CGST/SGST/IGST, threshold, and missing fields.</p></div>)}</section>}
      {tab === "exports" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Purchase CSV", "Sales CSV", "GST Summary", "Tally/ClearTax placeholder"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Generated from captured workflow records.</p><div className="mt-4"><QuickActionButton icon={Download} tone="light">Export</QuickActionButton></div></div>)}</section>}
      {tab === "outstanding" && <section className="grid gap-3 md:grid-cols-3">{["Supplier outstanding", "Karigar outstanding", "Customer outstanding"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Payment status is optional in this MVP.</p></div>)}</section>}
      {tab === "reports" && <section className="grid gap-3 md:grid-cols-3">{["Purchase report", "Sales report", "Jobwork cost report"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Basic CA-friendly report placeholder.</p></div>)}</section>}
    </div>
  );
}
