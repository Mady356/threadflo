"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Camera, FileText, Pencil, Store, Undo2 } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useAuth } from "@/lib/auth";
import { useOSAccess } from "@/components/os/useOSAccess";
import { getOperationalForm, type OperationalFormKey } from "@/lib/operational-form-registry";
import { recordDocuments } from "@/lib/threadflo/data";
import type { VoucherDocument, VoucherKey } from "@/lib/threadflo/voucher-config";
import { Screen, SearchInput, Row, Photo, Sheet, Empty } from "./ui";

type BusinessChoice = { businessId: string; name: string; role: string };

function draftKey(store: ReturnType<typeof useOSStore>, form: VoucherKey) {
  return `threadflo:draft:v1:${store.businessGroup.id}:${store.activeUser.id}:${store.activeEntityId}:${form}`;
}

function readDraft(store: ReturnType<typeof useOSStore>, form: VoucherKey): VoucherDocument | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(draftKey(store, form)) || "null") as { doc?: VoucherDocument } | null;
    return parsed?.doc && !parsed.doc.confirmed ? parsed.doc : null;
  } catch {
    return null;
  }
}

export function Welcome() {
  const store = useOSStore(), auth = useAuth(), access = useOSAccess();
  const [switching, setSwitching] = useState(false);
  const [query, setQuery] = useState("");
  const [businesses, setBusinesses] = useState<BusinessChoice[]>([]);
  const close = useCallback(() => setSwitching(false), []);
  const business = store.companyEntities.find((entity) => entity.id === store.activeEntityId);
  const name = (auth.user?.name || store.activeUser.name || "there").split(" ")[0];
  const [greeting, setGreeting] = useState("Hello");
  useEffect(() => {
    const hour = new Date().getHours();
    setGreeting(hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");
  }, []);
  const canPurchase = access.functionAccess.includes("purchase_entry");
  const canProduction = access.functionAccess.includes("job_issue") || access.functionAccess.includes("job_receive");
  const canSales = access.functionAccess.includes("sales_entry");
  const purchases = store.purchases.filter((purchase) => purchase.company_entity_id === store.activeEntityId);
  const openJobs = store.jobs.filter((job) => !["completed", "cancelled"].includes(job.status));
  const dueJobs = openJobs.filter((job) => job.due_date && job.due_date < new Date().toISOString().slice(0, 10));
  const sales = store.saleEntries.filter((sale) => sale.company_entity_id === store.activeEntityId);
  const [purchaseDraft, setPurchaseDraft] = useState<VoucherDocument | null>(null);
  const [saleDraft, setSaleDraft] = useState<VoucherDocument | null>(null);
  useEffect(() => {
    setPurchaseDraft(readDraft(store, "pe"));
    setSaleDraft(readDraft(store, "si"));
  }, [store]);

  useEffect(() => {
    void fetch("/api/team/active").then(async (response) => {
      if (!response.ok) return;
      const data = await response.json();
      setBusinesses(data.businesses || []);
    }).catch(() => undefined);
  }, []);

  const cards = [
    canPurchase ? { href: "/purchase", title: `${purchases.filter((purchase) => purchase.status !== "confirmed" && purchase.status !== "cancelled").length} purchases to finish`, meta: "Invoices and drafts" } : null,
    canPurchase && purchaseDraft ? { href: "/purchase/purchase-entry", title: "Continue purchase draft", meta: `${purchaseDraft.lines.length} items` } : null,
    canProduction ? { href: "/production", title: `${openJobs.length} open jobs`, meta: dueJobs.length ? `${dueJobs.length} past the expected date` : "Issue, receive, or transfer" } : null,
    canSales && saleDraft ? { href: "/sales/record-sale", title: "Continue sale draft", meta: `${saleDraft.lines.length} items` } : null,
    canSales ? { href: "/sales", title: `${sales.filter((sale) => sale.status === "confirmed").length} recorded sales`, meta: "Recent invoices" } : null,
  ].filter(Boolean) as Array<{ href: string; title: string; meta: string }>;

  return (
    <Screen>
      <header className="tf-top" style={{ padding: 0, minHeight: 44, marginTop: -4 }}>
        <Link className="tf-wordmark" href="/">thread<span>flo</span></Link>
        <button className="tf-chip" onClick={() => setSwitching(true)}><Store />{business?.name || store.businessGroup.name}</button>
      </header>
      <h1>{greeting}, {name}</h1>
      <p className="tf-sub">Here is what needs your attention.</p>
      <SearchInput value={query} onChange={setQuery} placeholder="Search supplier, invoice, design" />
      <div className="tf-list">
        {cards.filter((card) => card.title.toLowerCase().includes(query.toLowerCase()) || card.meta.toLowerCase().includes(query.toLowerCase())).map((card) => (
          <Row key={card.href + card.title} title={card.title} meta={card.meta} href={card.href} />
        ))}
      </div>
      {!cards.length ? <Empty title="Nothing waiting">Your role does not have purchase, production, or sales work on this business.</Empty> : null}
      <div className="tf-eyebrow">Next</div>
      <div className="tf-grid">
        {canPurchase ? <Link className="tf-card" href="/purchase/purchase-entry?source=photo"><Camera /> Photograph invoice</Link> : null}
        {canPurchase ? <Link className="tf-card" href="/purchase/purchase-entry?source=pdf"><FileText /> Upload PDF</Link> : null}
        {canPurchase ? <Link className="tf-card" href="/purchase/purchase-entry"><Pencil /> Enter manually</Link> : null}
        {canProduction ? <Link className="tf-card" href="/production/job-issue">Job issue</Link> : null}
        {canProduction ? <Link className="tf-card" href="/production/job-receive">Job receive</Link> : null}
        {canSales ? <Link className="tf-card" href="/sales/record-sale">New sale</Link> : null}
      </div>
      {switching ? (
        <Sheet title="Choose business" onClose={close}>
          <div className="tf-list">
            {store.companyEntities.filter((entity) => entity.id === store.activeEntityId || store.entityAccess.some((accessRow) => accessRow.user_id === store.activeUser.id && accessRow.company_entity_id === entity.id)).map((entity) => (
              <Row key={entity.id} title={entity.name} onClick={() => { store.setActiveEntityId(entity.id); close(); }} />
            ))}
            {businesses.filter((item) => item.businessId !== auth.user?.businessId).map((item) => (
              <Row key={item.businessId} title={item.name} meta={item.role} onClick={async () => {
                await fetch("/api/team/active", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessId: item.businessId }) });
                window.location.href = "/";
              }} />
            ))}
          </div>
        </Sheet>
      ) : null}
    </Screen>
  );
}

export function Launcher({ section }: { section: "purchase" | "production" | "sales" }) {
  const access = useOSAccess(), store = useOSStore();
  const [filter, setFilter] = useState("All");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<VoucherDocument | null>(null);
  const form: VoucherKey = section === "purchase" ? "pe" : section === "production" ? "ji" : "si";
  const allowed = (key: OperationalFormKey) => getOperationalForm(key).allowed_functions.some((item) => access.functionAccess.includes(item));

  useEffect(() => { setDraft(readDraft(store, form)); }, [store, form]);

  const partyName = (id?: string) => store.parties.find((party) => party.id === id)?.name || "No party yet";
  const records = recordDocuments(store).filter((doc) => doc.form === form);
  const jobs = store.jobs.filter((job) => !query || [job.id, store.products.find((product) => product.id === job.product_id)?.title, store.parties.find((party) => party.id === job.assigned_party_id)?.name].join(" ").toLowerCase().includes(query.toLowerCase()));
  const statusOf = (id: string) => section === "purchase" ? store.purchases.find((purchase) => purchase.id === id)?.status : store.saleEntries.find((sale) => sale.id === id)?.status;
  const visible = records.filter((doc) => {
    const text = `${partyName(String(doc.h.party || ""))} ${doc.h.vchr || ""} ${doc.h.bill_no || ""}`.toLowerCase();
    if (query && !text.includes(query.toLowerCase())) return false;
    const status = statusOf(doc.id);
    if (filter === "Drafts") return false;
    if (filter === "Processing") return status === "pending_review" || status === "draft";
    if (filter === "Completed") return !status || status === "confirmed";
    return true;
  });
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Screen title={section[0].toUpperCase() + section.slice(1)}>
      <SearchInput value={query} onChange={setQuery} placeholder={section === "purchase" ? "Supplier, invoice, design" : section === "production" ? "Job, design, karigar" : "Customer, design, invoice"} />
      {section === "purchase" && allowed("purchase_entry") ? <Link className="tf-button tf-primary" href="/purchase/purchase-entry" style={{ width: "100%" }}>New purchase</Link> : null}
      {section === "production" && allowed("job_issue") ? <Link className="tf-button tf-primary" href="/production/job-issue" style={{ width: "100%" }}>Job issue</Link> : null}
      {section === "sales" && allowed("sales_invoice") ? <Link className="tf-button tf-primary" href="/sales/record-sale" style={{ width: "100%" }}>New sale</Link> : null}
      <div className="tf-chips">
        {(section === "production" ? ["All", "Open", "In progress", "Completed"] : ["All", "Drafts", "Processing", "Completed"]).map((item) => (
          <button key={item} className="tf-chip" aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>
        ))}
      </div>
      {filter === "Drafts" || filter === "All" ? (draft ? <Row title="Unfinished draft" meta={`${partyName(String(draft.h.party || ""))} · ${draft.lines.length} items`} href={section === "purchase" ? "/purchase/purchase-entry" : section === "sales" ? "/sales/record-sale" : "/production/job-issue"} watch /> : filter === "Drafts" ? <Empty title="No draft on this device" /> : null) : null}
      <div className="tf-list">
        {section === "production" ? jobs.filter((job) => filter === "Completed" ? ["completed", "cancelled", "returned"].includes(job.status) : filter === "In progress" ? ["in_progress", "correction_needed"].includes(job.status) : filter === "Open" ? ["draft", "sent", "acknowledged"].includes(job.status) : true).slice(0, 30).map((job) => {
          const product = store.products.find((item) => item.id === job.product_id);
          const party = store.parties.find((item) => item.id === job.assigned_party_id);
          const overdue = Boolean(job.due_date && job.due_date < today && !["completed", "cancelled", "returned"].includes(job.status));
          return <Row key={job.id} title={product?.title || "Job"} meta={`${party?.name || "Karigar"} · ${job.status.replaceAll("_", " ")}${job.due_date ? ` · due ${job.due_date}` : ""}`} href="/production/job-receive" watch={overdue} />;
        }) : visible.slice(0, 30).map((doc) => (
          <Row key={doc.id} title={partyName(String(doc.h.party || ""))} meta={`${doc.h.bill_no || doc.h.vchr || "Record"} · ${doc.h.date || ""}`} href={`/r/${encodeURIComponent(doc.recordId || doc.id)}`} />
        ))}
      </div>
      {!visible.length && section !== "production" && filter !== "Drafts" ? <Empty title="No records yet" /> : null}
      <div className="tf-eyebrow">Also</div>
      <div className="tf-list">
        {section === "purchase" && allowed("purchase_entry") ? <>
          <Row title="Photograph invoice" href="/purchase/purchase-entry?source=photo" photo={<Photo icon={<Camera />} />} />
          <Row title="Upload PDF" href="/purchase/purchase-entry?source=pdf" photo={<Photo icon={<FileText />} />} />
          <Row title="Enter manually" href="/purchase/purchase-entry" photo={<Photo icon={<Pencil />} />} />
        </> : null}
        {section === "purchase" && allowed("purchase_return") ? <Row title="Purchase return" meta="Against an earlier purchase" href="/purchase/purchase-returns" photo={<Photo icon={<Undo2 />} />} /> : null}
        {section === "production" && allowed("job_receive") ? <Row title="Job receive" meta={`${store.jobs.filter((job) => !["completed", "cancelled"].includes(job.status)).length} open`} href="/production/job-receive" /> : null}
        {section === "production" && allowed("godown_transfer") ? <Row title="Godown transfer" href="/production/godown-transfer" /> : null}
        {section === "sales" && allowed("sales_return") ? <Row title="Sales return" href="/sales/sales-returns" /> : null}
      </div>
      {!allowed(section === "purchase" ? "purchase_entry" : section === "production" ? "job_issue" : "sales_invoice") ? <Empty title="No forms available">Your role does not include this work.</Empty> : null}
    </Screen>
  );
}
