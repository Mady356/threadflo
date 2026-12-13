"use client";
import { businessToday } from "@/lib/threadflo/business-calendar";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Camera, ChevronDown, FileText, Scissors, Search, ShoppingCart } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useAuth } from "@/lib/auth";
import { useOSAccess } from "@/components/os/useOSAccess";
import { newVoucher, productLine, productPhoto, recordDocuments } from "@/lib/threadflo/data";
import type { VoucherDocument, VoucherKey } from "@/lib/threadflo/voucher-config";
import { Screen, SearchInput, Sheet, Row, Photo, Empty, money } from "./ui";

type BusinessChoice = { businessId: string; name: string; role: string };

function draftStorageKey(store: ReturnType<typeof useOSStore>, form: VoucherKey) {
  return `threadflo:draft:v1:${store.businessGroup.id}:${store.activeUser.id}:${store.activeEntityId}:${form}`;
}

function readDraft(store: ReturnType<typeof useOSStore>, form: VoucherKey): VoucherDocument | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(draftStorageKey(store, form)) || "null") as { doc?: VoucherDocument } | null;
    return parsed?.doc && !parsed.doc.confirmed ? parsed.doc : null;
  } catch {
    return null;
  }
}

function writeDraft(store: ReturnType<typeof useOSStore>, doc: VoucherDocument) {
  localStorage.setItem(draftStorageKey(store, doc.form), JSON.stringify({ savedAt: Date.now(), doc }));
}

function shortDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function useBusinesses() {
  const [businesses, setBusinesses] = useState<BusinessChoice[]>([]);
  useEffect(() => {
    void fetch("/api/team/active").then(async (response) => {
      if (!response.ok) return;
      const data = await response.json();
      setBusinesses(data.businesses || []);
    }).catch(() => undefined);
  }, []);
  return businesses;
}

export function Welcome() {
  const store = useOSStore(), auth = useAuth(), access = useOSAccess();
  const businesses = useBusinesses();
  const [switching, setSwitching] = useState(false);
  const [greeting, setGreeting] = useState("Hello");
  const [purchaseDraft, setPurchaseDraft] = useState<VoucherDocument | null>(null);
  const [saleDraft, setSaleDraft] = useState<VoucherDocument | null>(null);
  const close = useCallback(() => setSwitching(false), []);
  const business = store.companyEntities.find((entity) => entity.id === store.activeEntityId);
  const name = (auth.user?.name || store.activeUser.name || "there").split(" ")[0];
  const canPurchase = access.functionAccess.includes("purchase_entry");
  const canProduction = access.functionAccess.includes("job_issue") || access.functionAccess.includes("job_receive");
  const canSales = access.functionAccess.includes("sales_entry") || access.functionAccess.includes("checkout");
  useEffect(() => {
    const hour = new Date().getHours();
    setGreeting(hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");
    setPurchaseDraft(readDraft(store, "pe"));
    setSaleDraft(readDraft(store, "si"));
  }, [store]);
  const waiting = store.purchases.filter((purchase) => purchase.company_entity_id === store.activeEntityId && purchase.status !== "confirmed" && purchase.status !== "cancelled");
  const openJobs = store.jobs.filter((job) => !["completed", "cancelled", "returned"].includes(job.status));
  const outstanding = store.jobIssueSlips.reduce((sum, slip) => sum + (slip.quantity || 0), 0);

  return (
    <Screen>
      <header className="tf-home-head">
        <Link className="tf-wordmark" href="/">thread<span>flo</span></Link>
        <button className="tf-biz" onClick={() => setSwitching(true)}><span>{business?.name || store.businessGroup.name}</span><ChevronDown size={14} /></button>
      </header>
      <h1 className="tf-greet">{greeting}, {name}</h1>
      <p className="tf-sub">Here is what needs your attention.</p>
      {canPurchase ? <Link className="tf-attn" href="/purchase"><span className="tf-mark rose"><FileText /></span><span><b>{waiting.length} invoice{waiting.length === 1 ? "" : "s"} to process</b><small>{waiting.length ? "Open the purchase inbox" : "Nothing is waiting"}</small></span></Link> : null}
      {canProduction ? <Link className="tf-attn" href="/production"><span className="tf-mark blue"><Scissors /></span><span><b>{openJobs.length} production job{openJobs.length === 1 ? "" : "s"} waiting for receipt</b><small>{outstanding ? `${outstanding} pieces issued` : "No open issues"}</small></span></Link> : null}
      {canSales && saleDraft ? <Link className="tf-attn" href="/sales/record-sale"><span className="tf-mark sand"><ShoppingCart /></span><span><b>1 draft sale</b><small>{saleDraft.lines.length} items in the cart</small></span></Link> : null}
      {canPurchase && purchaseDraft && !saleDraft ? <Link className="tf-attn" href="/purchase/purchase-entry"><span className="tf-mark sand"><FileText /></span><span><b>1 purchase draft</b><small>{purchaseDraft.lines.length} items</small></span></Link> : null}
      <div className="tf-name">Quick actions</div>
      <div className="tf-quick">
        {canPurchase ? <Link href="/purchase/purchase-entry?source=photo"><span><Camera /></span>Scan invoice</Link> : null}
        {canProduction ? <Link href="/production/job-issue"><span><Scissors /></span>New job</Link> : null}
        {canSales ? <Link href="/sales"><span><ShoppingCart /></span>New sale</Link> : null}
        <Link href="/search"><span><Search /></span>Search</Link>
      </div>
      {switching ? <Sheet title="Choose business" onClose={close}><div className="tf-list">{store.companyEntities.map((entity) => <Row key={entity.id} title={entity.name} onClick={() => { store.setActiveEntityId(entity.id); close(); }} />)}{businesses.filter((item) => item.businessId !== auth.user?.businessId).map((item) => <Row key={item.businessId} title={item.name} meta={item.role} onClick={async () => { await fetch("/api/team/active", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessId: item.businessId }) }); window.location.href = "/"; }} />)}</div></Sheet> : null}
    </Screen>
  );
}

export function PurchaseInbox() {
  const store = useOSStore(), access = useOSAccess();
  const [filter, setFilter] = useState("To process");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<VoucherDocument | null>(null);
  const canEnter = access.functionAccess.includes("purchase_entry");
  const canReturn = access.functionAccess.includes("purchase_entry");
  useEffect(() => { setDraft(readDraft(store, "pe")); }, [store]);
  const partyName = (id?: string | null) => store.parties.find((party) => party.id === id)?.name || "Supplier";
  const purchases = store.purchases.filter((purchase) => purchase.company_entity_id === store.activeEntityId);
  const rows = purchases.filter((purchase) => {
    const text = `${partyName(purchase.supplier_id)} ${purchase.invoice_number || ""}`.toLowerCase();
    if (query && !text.includes(query.toLowerCase())) return false;
    if (filter === "Recent") return purchase.status === "confirmed";
    if (filter === "Drafts") return purchase.status === "draft";
    return purchase.status === "pending_review";
  });
  const counts = {
    "To process": purchases.filter((purchase) => purchase.status === "pending_review").length + (draft ? 1 : 0),
    Drafts: purchases.filter((purchase) => purchase.status === "draft").length + (draft ? 1 : 0),
    Recent: purchases.filter((purchase) => purchase.status === "confirmed").length,
  };
  const showDraft = draft && (filter === "Drafts" || filter === "To process") && (!query || "draft".includes(query.toLowerCase()));

  return (
    <Screen title="Purchase">
      <SearchInput value={query} onChange={setQuery} placeholder="Search supplier, invoice, design" />
      {canEnter ? <Link className="tf-button tf-primary tf-scan" href="/purchase/purchase-entry?source=photo"><Camera /> Scan or upload invoice</Link> : null}
      <div className="tf-quiet">
        {canEnter ? <Link href="/purchase/purchase-entry">Enter manually</Link> : <span />}
        {canReturn ? <Link href="/purchase/purchase-returns">Purchase return</Link> : null}
      </div>
      <div className="tf-chips">
        {(["To process", "Drafts", "Recent"] as const).map((item) => (
          <button key={item} className="tf-chip" aria-pressed={filter === item} onClick={() => setFilter(item)}>{item} {counts[item] ? counts[item] : ""}</button>
        ))}
      </div>
      {showDraft ? <Link className="tf-invoice" href="/purchase/purchase-entry"><span className="tf-doc"><FileText /></span><span className="tf-grow"><b>{partyName(String(draft.h.party || ""))}</b><div className="tf-meta">Draft · {draft.lines.length} items</div><span className="tf-pill-note">Continue draft</span></span></Link> : null}
      {rows.map((purchase) => {
        const media = store.media.find((item) => item.id === purchase.source_media_id)?.media_url;
        const lines = store.purchaseLines.filter((line) => line.purchase_entry_id === purchase.id);
        const needs = purchase.status === "pending_review" || lines.some((line) => !line.product_id && !line.mapped_product_passport_id);
        return (
          <Link key={purchase.id} className="tf-invoice" href={`/r/${encodeURIComponent(purchase.id)}`}>
            {media ? <img src={media} alt="" /> : <span className="tf-doc"><FileText /></span>}
            <span className="tf-grow">
              <b>{partyName(purchase.supplier_id)}</b>
              <div className="tf-meta">{purchase.invoice_number || "No number"} · {shortDate(purchase.invoice_date || purchase.created_at)}</div>
              {needs ? <span className="tf-pill-note">Needs review</span> : purchase.status === "confirmed" ? <span className="tf-pill-note ready">Received</span> : null}
              <div className="tf-meta">{lines.length} items · {money(purchase.total || 0)}</div>
            </span>
          </Link>
        );
      })}
      {!rows.length && !showDraft ? <div className="tf-card"><b>Scan your first invoice</b><p className="tf-sub">A photo or PDF fills the supplier, date and lines. You can still type an invoice by hand.</p>{canEnter ? <Link className="tf-button tf-primary tf-scan" href="/purchase/purchase-entry?source=photo"><Camera /> Scan or upload invoice</Link> : null}</div> : null}
    </Screen>
  );
}

export function ProductionBoard() {
  const store = useOSStore(), access = useOSAccess();
  const [filter, setFilter] = useState("Needs action");
  const [query, setQuery] = useState("");
  const today = businessToday();
  const canIssue = access.functionAccess.includes("job_issue");
  const jobs = store.jobs.filter((job) => {
    const product = store.products.find((item) => item.id === job.product_id);
    const party = store.parties.find((item) => item.id === job.assigned_party_id);
    const text = `${product?.title || ""} ${product?.business_product_code || ""} ${party?.name || ""} ${job.id}`.toLowerCase();
    if (query && !text.includes(query.toLowerCase())) return false;
    if (filter === "Completed") return ["completed", "cancelled", "returned"].includes(job.status);
    if (filter === "In progress") return job.status === "in_progress";
    return ["draft", "sent", "acknowledged", "correction_needed"].includes(job.status);
  });
  return (
    <Screen title="Production" action={canIssue ? <Link className="tf-mini primary" href="/production/job-issue">New job</Link> : null}>
      <SearchInput value={query} onChange={setQuery} placeholder="Search job, design or karigar" />
      <div className="tf-chips">
        {["Needs action", "In progress", "Completed"].map((item) => <button key={item} className="tf-chip" aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}
      </div>
      {jobs.slice(0, 30).map((job) => {
        const product = store.products.find((item) => item.id === job.product_id);
        const party = store.parties.find((item) => item.id === job.assigned_party_id);
        const slips = store.jobIssueSlips.filter((slip) => slip.job_id === job.id || slip.product_id === job.product_id);
        const slip = slips[0];
        const received = store.jobReceiveRecords.filter((record) => record.job_id === job.id || (slip && record.issue_slip_id === slip.id)).reduce((sum, record) => sum + record.quantity_received, 0);
        const issued = slip?.quantity || slips.reduce((sum, item) => sum + item.quantity, 0);
        const outstanding = Math.max(0, issued - received);
        const overdue = Boolean(job.due_date && job.due_date < today && !["completed", "cancelled"].includes(job.status));
        return (
          <article key={job.id} className="tf-job">
            <Photo src={product ? productPhoto(store, product.id) : undefined} />
            <div className="tf-grow">
              <Link href={`/production/jobs/${job.id}`}><b>{product?.business_product_code || product?.title || "Job"}</b></Link>
              <div className="tf-meta">{party?.name || "Karigar"} · {job.stage}</div>
              <div className="tf-meta">{outstanding || issued} pcs outstanding{job.due_date ? ` · due ${shortDate(job.due_date)}` : ""}</div>
              {overdue ? <span className="tf-pill-note">Past the expected date</span> : null}
              <div className="tf-horizontal" style={{ marginTop: 8 }}>
                <Link className="tf-mini primary" href={slip ? `/production/job-receive?against=${encodeURIComponent(slip.id)}` : `/production/jobs/${job.id}`}>Receive</Link>
                <Link className="tf-mini" href={`/production/jobs/${job.id}`}>Open</Link>
              </div>
            </div>
          </article>
        );
      })}
      {!jobs.length ? <div className="tf-card"><b>No jobs in this view</b><p className="tf-sub">Issue material to a karigar and it will show up here.</p>{canIssue ? <Link className="tf-button tf-primary tf-scan" href="/production/job-issue">New job</Link> : null}</div> : null}
      {access.functionAccess.includes("godown_transfer") ? <Link className="tf-quiet" href="/production/godown-transfer">Godown transfer</Link> : null}
    </Screen>
  );
}

export function JobTimeline({ id }: { id: string }) {
  const store = useOSStore();
  const job = store.jobs.find((item) => item.id === id);
  const slips = store.jobIssueSlips.filter((slip) => slip.job_id === id || slip.id === id);
  const product = store.products.find((item) => item.id === (job?.product_id || slips[0]?.product_id));
  const focus = slips[0];
  return (
    <Screen title={focus?.slip_number || "Job"} back="/production" detail>
      <div className="tf-card tf-horizontal">
        <Photo src={product ? productPhoto(store, product.id) : undefined} />
        <div>
          <b>{product?.title || "Production job"}</b>
          <div className="tf-meta">{product?.business_product_code || ""} · {slips.length || 1} stage{slips.length === 1 ? "" : "s"}</div>
        </div>
      </div>
      {slips.length ? slips.map((slip) => {
        const party = store.parties.find((item) => item.id === slip.issued_to_party_id);
        const records = store.jobReceiveRecords.filter((record) => record.issue_slip_id === slip.id || record.job_id === slip.job_id);
        const received = records.reduce((sum, record) => sum + (record.quantity_received || 0), 0);
        const rejected = records.reduce((sum, record) => sum + (record.quantity_rejected || 0), 0);
        const outstanding = Math.max(0, (slip.quantity || 0) - received - rejected);
        return (
          <article key={slip.id} className="tf-card">
            <b>{slip.work_type || "Issue"}</b>
            <div className="tf-meta">{party?.name || "Karigar"} · {shortDate(slip.issue_date)}</div>
            <div className="tf-kv"><span>Issued</span><b>{slip.quantity} pcs</b></div>
            <div className="tf-kv"><span>Received</span><b>{received} pcs</b></div>
            <div className="tf-kv"><span>Rejected</span><b>{rejected} pcs</b></div>
            <div className="tf-kv"><span>Outstanding</span><b>{outstanding} pcs</b></div>
            {outstanding > 0 ? <Link className="tf-button tf-primary tf-scan" href={`/production/job-receive?against=${encodeURIComponent(slip.id)}`}>Receive remaining work</Link> : <Link className="tf-button tf-scan" href="/production/job-issue">Issue to next stage</Link>}
          </article>
        );
      }) : <Empty title="This job has no issue slip yet" />}
    </Screen>
  );
}

export function SalesDesk() {
  const store = useOSStore();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [customerOpen, setCustomerOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const [cart, setCart] = useState<VoucherDocument | null>(null);
  const close = useCallback(() => setCustomerOpen(false), []);
  useEffect(() => { setCart(readDraft(store, "si") || newVoucher(store, "si")); }, [store]);
  const categories = useMemo(() => ["All", ...Array.from(new Set(store.products.map((product) => product.category))).slice(0, 6)], [store.products]);
  const products = store.products.filter((product) => {
    if (category !== "All" && product.category !== category) return false;
    const text = `${product.title} ${product.business_product_code || ""} ${product.barcode || ""} ${product.design_number || ""}`.toLowerCase();
    return !query || text.includes(query.toLowerCase());
  }).slice(0, 40);
  const party = store.parties.find((item) => item.id === cart?.h.party) || store.customerPassports.find((item) => item.id === cart?.h.party);
  const qty = cart?.lines.reduce((sum, line) => sum + Number(line.qty || 0), 0) || 0;
  const amount = cart?.lines.reduce((sum, line) => sum + Number(line.qty || 0) * Number(line.rate || 0), 0) || 0;
  function add(productId: string) {
    const product = store.products.find((item) => item.id === productId);
    if (!product) return;
    const next = cart || newVoucher(store, "si");
    const existing = next.lines.find((line) => line.pid === product.id);
    if (existing) existing.qty = Number(existing.qty || 0) + 1;
    else next.lines.push(productLine(store, product, "si"));
    writeDraft(store, next);
    setCart({ ...next, lines: next.lines.slice() });
  }
  return (
    <Screen title="New sale" action={<button className="tf-mini" onClick={() => setCustomerOpen(true)}>{party && "name" in party ? party.name : party && "display_name" in party ? party.display_name : "Walk-in"}</button>}>
      <SearchInput value={query} onChange={setQuery} placeholder="Search design or SKU" />
      <div className="tf-chips">{categories.map((item) => <button key={item} className="tf-chip" aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}</div>
      <div className="tf-catalog">
        {products.map((product) => {
          const stock = store.inventoryUnits.filter((unit) => unit.product_id === product.id && unit.status === "in_stock").reduce((sum, unit) => sum + unit.quantity, 0);
          const price = store.inventoryUnits.find((unit) => unit.product_id === product.id)?.selling_price || store.itemMasters.find((item) => item.id === product.item_master_id)?.sale_rate || 0;
          return (
            <article key={product.id} className="tf-tile">
              {productPhoto(store, product.id) ? <img src={productPhoto(store, product.id)} alt="" /> : <Photo />}
              <div className="tf-pad">
                <b>{product.business_product_code || product.title}</b>
                <div className="tf-meta">{money(Number(price || 0))} · {stock} pcs</div>
                <button className="tf-add" onClick={() => add(product.id)}>Add</button>
              </div>
            </article>
          );
        })}
      </div>
      {!products.length ? <Empty title="No products match" /> : null}
      <div className="tf-quiet"><button type="button" onClick={() => setHistory((value) => !value)}>{history ? "Back to products" : "Sales history"}</button><Link href="/sales/sales-returns">Sales return</Link></div>
      {history ? <div className="tf-list">{store.saleEntries.filter((sale) => sale.company_entity_id === store.activeEntityId).slice(0, 20).map((sale) => <Row key={sale.id} title={sale.invoice_number || sale.customer_name || "Sale"} meta={`${shortDate(sale.sale_date)} · ${money(sale.total)}`} href={`/r/${encodeURIComponent(sale.id)}`} />)}</div> : null}
      {qty ? <div className="tf-cartbar"><span>{qty} items · {money(amount)}</span><Link href="/sales/record-sale">View cart</Link></div> : null}
      {customerOpen ? <Sheet title="Customer" onClose={close}><div className="tf-list">{store.customerPassports.slice(0, 30).map((customer) => <Row key={customer.id} title={customer.display_name} onClick={() => { if (!cart) return; const next = { ...cart, h: { ...cart.h, party: customer.id } }; writeDraft(store, next); setCart(next); close(); }} />)}</div></Sheet> : null}
    </Screen>
  );
}
