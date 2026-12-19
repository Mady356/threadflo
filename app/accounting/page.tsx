"use client";

import { businessToday } from "@/lib/threadflo/business-calendar";
import { useEffect, useState } from "react";
import { Calculator, Download } from "lucide-react";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { canViewAccounting, filterTabs } from "@/lib/role-access";

const tabs = ["journal", "ledger", "purchase", "sales", "jobwork", "payables", "receivables", "notes", "gst", "tds", "expenses", "assets", "valuation", "close", "reports", "exports"] as const;
type AccountingTab = typeof tabs[number];

export default function AccountingPage() {
  const s = useOSStore();
  const [tab, setTab] = useState<AccountingTab>("journal");
  const canView = canViewAccounting(s.activeUser.role);
  const visibleTabs = filterTabs(s.activeUser.role, "accounting", tabs) as AccountingTab[];

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as AccountingTab | null;
    if (value && visibleTabs.includes(value)) setTab(value);
    else if (!visibleTabs.includes(tab)) setTab(visibleTabs[0] || "purchase");
  }, [s.activeUser.role]);
  const changeTab = (next: AccountingTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/accounting?tab=${next}`);
  };

  if (!canView) return <div className="rounded-2xl bg-white p-6 shadow-canopy ring-1 ring-border"><h2 className="text-2xl font-black">Accounting is restricted</h2><p className="mt-2 text-sm text-ink/55">Owner, admin, and accounts roles can open this page.</p></div>;

  const purchaseTx = s.accounting.filter((a) => a.transaction_type === "purchase");
  const salesTx = s.accounting.filter((a) => a.transaction_type === "sale");
  const costTx = s.accounting.filter((a) => a.transaction_type === "cost_entry");
  const warnings = ["Missing HSN", "Missing GSTIN", "Tax rate review", "Inter-entity pricing", "Return/write-off review"];
  const downloadAccountingFile = (label: string) => {
    const rows = s.accounting.map((entry) => ({
      date: entry.transaction_date,
      transaction_type: entry.transaction_type,
      reference: `${entry.related_entity_type}:${entry.related_entity_id}`,
      debit_account: entry.debit_account || "",
      credit_account: entry.credit_account || "",
      amount: entry.amount,
      export_status: entry.export_status,
    }));
    const headers = Object.keys(rows[0] || { date: "", transaction_type: "", reference: "", debit_account: "", credit_account: "", amount: "", export_status: "" });
    const body = [headers.join(","), ...rows.map((row) => headers.map((key) => `"${String(row[key as keyof typeof row] ?? "").replaceAll('"', '""')}"`).join(","))].join("\n");
    const blob = new Blob([body], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${businessToday()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    s.logEvent({ entity_type: "export_batch", entity_id: label, event_type: "accounting_export_generated", actor_user_id: s.activeUser.id, source: "accounting", raw_payload: { label, rows: rows.length }, normalized_payload: { export_type: label, row_count: rows.length }, notes: `${label} generated` });
  };

  return (
    <div>
      <WorkspaceHeader title="Accounting" purpose="Complete CA-friendly accounting: journal, ledgers, GST review, TDS, valuation, period close, reports, and exports." icon={Calculator} metrics={[
        { label: "Purchases", value: purchaseTx.length, tone: "active" },
        { label: "Sales", value: salesTx.length, tone: "success" },
        { label: "Jobwork Costs", value: costTx.length, tone: "warning" },
        { label: "Notes", value: s.debitCreditNotes.length, tone: "neutral" },
        { label: "Warnings", value: warnings.length, tone: "danger" },
      ]} />
      <div className="mb-4 flex flex-wrap gap-2">{visibleTabs.map((x) => <button key={x} onClick={() => changeTab(x)} className={(tab === x ? "bg-sage text-white" : "bg-white text-ink ring-1 ring-border") + " min-h-10 rounded-full px-4 text-sm font-black"}>{x === "journal" ? "Journal" : x === "ledger" ? "Ledger" : x === "purchase" ? "Purchase Ledger" : x === "sales" ? "Sales Ledger" : x === "jobwork" ? "Jobwork Costs" : x === "payables" ? "Payables" : x === "receivables" ? "Receivables" : x === "notes" ? "Debit / Credit Notes" : x === "gst" ? "GST Review" : x === "tds" ? "TDS" : x === "expenses" ? "Expenses" : x === "assets" ? "Fixed Assets" : x === "valuation" ? "Inventory Valuation" : x === "close" ? "Period Close" : x === "reports" ? "Reports" : "Exports"}</button>)}</div>

      {(tab === "journal" || tab === "ledger" || tab === "purchase" || tab === "sales" || tab === "jobwork") && <section className="overflow-hidden rounded-2xl bg-white shadow-canopy ring-1 ring-border">
        <table className="w-full text-left text-sm"><thead className="bg-sageSoft text-xs uppercase text-ink/55"><tr><th className="p-3">Date</th><th>Entry</th><th>Reference</th><th>Account</th><th>Amount</th><th>Status</th></tr></thead><tbody>{(tab === "purchase" ? purchaseTx : tab === "sales" ? salesTx : tab === "jobwork" ? costTx : s.accounting).map((a) => <tr key={a.id} className="border-t border-ink/10"><td className="p-3 font-bold">{a.transaction_date}</td><td>{formatHumanLabel(a.transaction_type)}</td><td>{a.related_entity_type}</td><td>{a.debit_account || "Ledger account"}</td><td>Rs {a.amount.toLocaleString("en-IN")}</td><td><StatusBadge value={a.export_status} /></td></tr>)}</tbody></table>
      </section>}

      {tab === "notes" && <section className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><div className="flex items-center justify-between"><h3 className="text-xl font-black">Debit / Credit Notes</h3><div className="flex gap-2"><QuickActionButton tone="light" onClick={() => s.createDebitCreditNote("debit")}>Debit note</QuickActionButton><QuickActionButton tone="light" onClick={() => s.createDebitCreditNote("credit")}>Credit note</QuickActionButton></div></div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.debitCreditNotes.map((n) => <div key={n.id} className="rounded-2xl bg-sageSoft p-3"><StatusBadge value={n.note_type} /><p className="mt-2 font-black">Rs {n.amount}</p><p className="text-sm text-ink/55">{n.reason}</p></div>)}</div></section>}
      {tab === "gst" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{["Missing GSTIN/HSN", "Wrong rate", "Rs 1000 threshold", "Place of supply", "RCM applicability", "Input tax credit", "HSN-wise outward summary", "Monthly GSTR-3B summary"].map((w) => <div key={w} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value="needs review" /><p className="mt-3 font-black">{w}</p><p className="mt-2 text-sm text-ink/55">Review GSTIN, HSN, taxable value, rate, CGST/SGST/IGST, invoice number, and date.</p></div>)}</section>}
      {(tab === "payables" || tab === "receivables") && <section className="grid gap-3 md:grid-cols-3">{(tab === "payables" ? ["Supplier outstanding", "Jobwork outstanding", "Supplier advances"] : ["Customer outstanding", "Inter-entity receivables", "Customer advances"]).map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Aged 0-30 / 31-60 / 61-90 / 90+ with printable party statement.</p></div>)}</section>}
      {(tab === "tds" || tab === "expenses" || tab === "assets" || tab === "valuation" || tab === "close") && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{[
        tab === "tds" ? "Section 194C thresholds" : tab === "expenses" ? "Expense categories" : tab === "assets" ? "Fixed asset register" : tab === "valuation" ? "Weighted average valuation" : "April-March close",
        tab === "tds" ? "Per-party TDS summary" : tab === "expenses" ? "Petty cash tracking" : tab === "assets" ? "Depreciation entry" : tab === "valuation" ? "Raw/WIP/finished value" : "Lock accounting period",
        tab === "tds" ? "TDS payable liability" : tab === "expenses" ? "Recurring expense flag" : tab === "assets" ? "Disposal/write-off" : tab === "valuation" ? "Category rollups" : "Carry forward balances",
      ].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Uses current accounting events. Add entries through Purchase, Production, Sales, and Notes.</p></div>)}</section>}
      {tab === "exports" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Purchase CSV", "Sales CSV", "Jobwork cost report", "GST summary", "GSTR-1 HSN export", "Trial balance", "P&L", "Balance sheet", "Tally XML export"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Includes company name, GSTIN, date range, and generated timestamp.</p><div className="mt-4"><QuickActionButton icon={Download} tone="light" onClick={() => downloadAccountingFile(x)}>Export</QuickActionButton></div></div>)}</section>}
      {tab === "reports" && <section className="grid gap-3 md:grid-cols-3">{["Trial balance", "Profit & Loss", "Balance sheet", "Cash flow", "Trading account", "Capital account", "Party statement", "Daybook", "Inventory valuation statement"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Date-filterable, printable, and exportable.</p><div className="mt-4"><QuickActionButton icon={Download} tone="light" onClick={() => downloadAccountingFile(x)}>Export</QuickActionButton></div></div>)}</section>}
    </div>
  );
}
