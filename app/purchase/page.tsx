"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Barcode, FileText, PackagePlus, ReceiptText, RotateCcw } from "lucide-react";
import { EmptyState } from "@/components/os/EmptyState";
import { EvidenceMediaCard } from "@/components/os/EvidenceMediaCard";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const tabs = ["entry", "invoices", "returns", "debit", "credit", "coding", "inward", "analysis"] as const;
type PurchaseTab = typeof tabs[number];

export default function PurchasePage() {
  const s = useOSStore();
  const [tab, setTab] = useState<PurchaseTab>("entry");
  const pending = s.purchases.filter((p) => p.status === "pending_review");

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as PurchaseTab | null;
    if (value && tabs.includes(value)) setTab(value);
  }, []);
  const changeTab = (next: PurchaseTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/purchase?tab=${next}`);
  };

  return (
    <div>
      <WorkspaceHeader title="Purchase" purpose="Goods entering the business, supplier invoices, coding, returns, and inward stock." icon={ReceiptText} metrics={[
        { label: "Need Review", value: pending.length, tone: "warning" },
        { label: "Invoices", value: s.purchases.length, tone: "active" },
        { label: "Returns", value: s.purchaseReturns.length, tone: "danger" },
        { label: "Notes", value: s.debitCreditNotes.length, tone: "neutral" },
        { label: "Inward", value: s.movements.filter((m) => m.movement_type === "inward").length, tone: "success" },
      ]} action={<Link href="/add" className="rounded-full bg-ink px-4 py-2 text-sm font-black text-white">New purchase entry</Link>} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => changeTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{formatHumanLabel(x === "entry" ? "Purchase Entry" : x === "coding" ? "Barcode / Coding" : x)}</button>)}</div>

      {tab === "entry" && <section className="grid gap-4 lg:grid-cols-[0.9fr_1.1fr]">
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <h3 className="text-xl font-black">Purchase Entry</h3>
          <p className="mt-1 text-sm text-ink/55">Attach invoice photo/PDF, review supplier, GST, HSN, item lines, and create/link products.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <Link href="/add" className="rounded-2xl bg-mist p-4 font-black text-ink">Upload invoice / product</Link>
            <button onClick={s.createPurchaseDraft} className="rounded-2xl bg-mist p-4 text-left font-black text-ink">Create manual draft</button>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">{s.media.filter((m) => m.purpose === "invoice").slice(0, 4).map((m) => <EvidenceMediaCard key={m.id} media={m} />)}</div>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <h3 className="mb-3 text-xl font-black">Entries needing review</h3>
          {pending.length ? pending.map((p) => <div key={p.id} className="mb-3 rounded-2xl bg-mist p-3"><div className="flex items-start justify-between"><div><p className="font-black">{p.invoice_number || "Draft invoice"}</p><p className="text-sm text-ink/55">{s.parties.find((x) => x.id === p.supplier_id)?.name} · Rs {p.total.toLocaleString("en-IN")}</p></div><StatusBadge value={p.status} /></div><div className="mt-3 flex gap-2"><QuickActionButton tone="success" onClick={() => s.confirmPurchase(p.id)}>Confirm inward</QuickActionButton><QuickActionButton tone="light">Review lines</QuickActionButton></div></div>) : <EmptyState title="No purchase entries need review" body="New invoice/photo entries will appear here." />}
        </div>
      </section>}

      {tab === "invoices" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.purchases.map((p) => <article key={p.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={p.status} /><p className="mt-3 font-black">{p.invoice_number || "Invoice pending"}</p><p className="text-sm text-ink/55">{s.parties.find((x) => x.id === p.supplier_id)?.name} · {p.invoice_date}</p><p className="mt-2 text-xl font-black">Rs {p.total.toLocaleString("en-IN")}</p></article>)}</section>}

      {tab === "returns" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex items-center justify-between"><h3 className="text-xl font-black">Purchase Returns</h3><QuickActionButton icon={RotateCcw} onClick={() => s.createPurchaseReturn()}>Create return</QuickActionButton></div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.purchaseReturns.map((r) => <div key={r.id} className="rounded-2xl bg-mist p-3"><StatusBadge value={r.status} /><p className="mt-2 font-black">{s.parties.find((p) => p.id === r.supplier_id)?.name}</p><p className="text-sm text-ink/55">{r.reason} · Rs {r.total_amount.toLocaleString("en-IN")}</p></div>)}</div></section>}
      {(tab === "debit" || tab === "credit") && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex items-center justify-between"><h3 className="text-xl font-black">{tab === "debit" ? "Debit Notes" : "Credit Notes"}</h3><QuickActionButton icon={FileText} onClick={() => s.createDebitCreditNote(tab === "debit" ? "debit" : "credit")}>Create {tab === "debit" ? "debit" : "credit"} note</QuickActionButton></div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.debitCreditNotes.filter((n) => n.note_type === tab).map((n) => <div key={n.id} className="rounded-2xl bg-mist p-3"><StatusBadge value={n.status} /><p className="mt-2 font-black">{formatHumanLabel(n.note_type)} note · Rs {n.amount}</p><p className="text-sm text-ink/55">{n.reason}</p></div>)}</div></section>}
      {tab === "coding" && <section className="grid gap-3 md:grid-cols-3"><div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><Barcode /><h3 className="mt-3 font-black">Barcode / Coding</h3><p className="mt-2 text-sm text-ink/55">Supplier code → internal code → price code → barcode labels.</p><QuickActionButton tone="light">Generate barcode</QuickActionButton></div>{s.purchaseLines.slice(0, 4).map((l) => <div key={l.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{l.raw_description}</p><p className="text-sm text-ink/55">{l.supplier_code} → {l.internal_code}</p></div>)}</section>}
      {tab === "inward" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.movements.filter((m) => m.movement_type === "inward").map((m) => <div key={m.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="inventory inward" /><p className="mt-3 font-black">{s.products.find((p) => p.id === m.product_id)?.title}</p><p className="text-sm text-ink/55">To {s.locations.find((l) => l.id === m.to_location_id)?.name} · Qty {m.quantity}</p></div>)}</section>}
      {tab === "analysis" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Supplier purchase volume", "Returns by supplier", "Price changes", "Reorder history"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Analysis grows from purchase entries and supplier history.</p></div>)}</section>}
    </div>
  );
}
