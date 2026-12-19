"use client";

import { businessDaysFromToday } from "@/lib/threadflo/business-calendar";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Banknote, Camera, CheckCircle2, Download, Factory, FileCheck2, PackageCheck, Printer, Search, ShoppingCart, ThumbsDown, ThumbsUp, Truck } from "lucide-react";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { buildFlowItems } from "@/lib/flow";
import { getProductDisplayCode } from "@/lib/business-product-codes";
import { canPerformAction, canViewField, isMakerRole } from "@/lib/persona";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type { InteractionType, ProductionJob } from "@/lib/os-types";

function PageFrame({ action, children }: { title?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-5">
      {action && <div className="flex min-h-12 items-center justify-end gap-3">{action}</div>}
      {children}
    </div>
  );
}

function PrimaryButton({ children, onClick, href, icon: Icon = ArrowRight }: { children: React.ReactNode; onClick?: () => void; href?: string; icon?: typeof ArrowRight }) {
  const cls = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-sage px-5 text-sm font-black text-white";
  if (href) return <Link href={href} className={cls}>{children}<Icon size={16} /></Link>;
  return <button onClick={onClick} className={cls}>{children}<Icon size={16} /></button>;
}

function ProductMiniCard({ product, href = true, showMoney = false }: { product: ReturnType<typeof useOSStore>["products"][number]; href?: boolean; showMoney?: boolean }) {
  const s = useOSStore();
  const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
  const location = s.locations.find((item) => item.id === product.current_location_id || item.id === unit?.location_id);
  const supplier = s.parties.find((item) => item.id === product.supplier_id);
  const margin = unit?.selling_price && unit.cost_price ? unit.selling_price - unit.cost_price : null;
  const body = (
    <article className="overflow-hidden rounded-[24px] bg-white shadow-canopy ring-1 ring-border">
      <div className="relative aspect-[4/5] bg-sageSoft">
        <TextileVisual title={product.title} color={product.color_note.includes("blue") ? "Peacock teal" : product.color_note.includes("rani") ? "Rani pink" : "Ivory gold"} category={product.category} />
      </div>
      <div className="space-y-3 p-4">
        <div>
          <p className="line-clamp-1 font-black text-ink">{product.title}</p>
          <p className="mt-1 text-xs font-semibold text-ink/50">{location?.name || "Location pending"}</p>
        </div>
        <div className="flex flex-wrap gap-2"><StatusBadge value={product.status} /><StatusBadge value={product.category} /></div>
        <div className="grid grid-cols-2 gap-2 text-xs font-bold text-ink/55">
          <span>{getProductDisplayCode(product)}</span>
          <span>{supplier?.name || "Supplier pending"}</span>
          {showMoney && <><span>Cost Rs {(unit?.cost_price || 0).toLocaleString("en-IN")}</span><span>Sell Rs {(unit?.selling_price || 0).toLocaleString("en-IN")}</span><span className={margin && margin > 0 ? "text-sageDark" : "text-urgent"}>Margin Rs {(margin || 0).toLocaleString("en-IN")}</span></>}
        </div>
      </div>
    </article>
  );
  return href ? <Link href={`/products/${product.id}`}>{body}</Link> : body;
}

const reactionLevels: Array<{ value: number; label: string; type: InteractionType; reason: string }> = [
  { value: 1, label: "Strong no", type: "rejected", reason: "strong no" },
  { value: 2, label: "Not for them", type: "rejected", reason: "not preferred" },
  { value: 3, label: "Maybe", type: "shown", reason: "maybe" },
  { value: 4, label: "Like", type: "liked", reason: "liked" },
  { value: 5, label: "Love", type: "liked", reason: "strong like" },
];

function CatalogueReactionControl({ productId }: { productId: string }) {
  const s = useOSStore();
  const [level, setLevel] = useState(3);
  const selected = reactionLevels.find((item) => item.value === level) || reactionLevels[2];
  const commitReaction = (nextLevel = level) => {
    const reaction = reactionLevels.find((item) => item.value === nextLevel) || reactionLevels[2];
    s.addInteraction(productId, reaction.type, reaction.reason);
  };

  return (
    <div className="mt-3 rounded-[22px] bg-white p-3 shadow-sm ring-1 ring-border">
      <div className="flex items-center justify-between gap-3">
        <ThumbsDown size={18} className="text-urgent" />
        <div className="min-w-0 flex-1 px-1">
          <input
            type="range"
            min={1}
            max={5}
            step={1}
            value={level}
            aria-label="Customer reaction"
            onChange={(event) => setLevel(Number(event.target.value))}
            onPointerUp={() => commitReaction()}
            onKeyUp={(event) => {
              if (event.key === "Enter" || event.key === " ") commitReaction();
            }}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-gradient-to-r from-urgent/45 via-brass/45 to-sage/55 accent-sage"
          />
          <div className="mt-2 grid grid-cols-5 text-center text-[10px] font-black text-ink/35">
            {reactionLevels.map((item) => <span key={item.value}>{item.value}</span>)}
          </div>
        </div>
        <ThumbsUp size={18} className="text-sageDark" />
      </div>
      <p className="mt-3 text-center text-sm font-black text-ink">{selected.label}</p>
      <button onClick={() => s.addInteraction(productId, "wishlisted", "cart")} className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-sage px-4 text-sm font-black text-white">
        <ShoppingCart size={18} />
        Add to cart
      </button>
    </div>
  );
}

function JobCard({ job, makerMode = false }: { job: ProductionJob; makerMode?: boolean }) {
  const s = useOSStore();
  const product = s.products.find((item) => item.id === job.product_id);
  const party = s.parties.find((item) => item.id === job.assigned_party_id);
  const [quote, setQuote] = useState(String(job.quoted_rate || ""));
  const submitQuote = () => {
    const amount = Number(quote || 0);
    if (!amount) return;
    s.updateJob(job.id, { quoted_rate: amount, status: job.status === "sent" ? "acknowledged" : job.status });
  };
  return (
    <article className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border">
      <div className="flex gap-3">
        <Link href={`/products/${job.product_id}`} className="relative h-24 w-20 shrink-0 overflow-hidden rounded-2xl bg-sageSoft">
          <TextileVisual title={product?.title || "Work"} color={product?.color_note.includes("rani") ? "Rani pink" : "Ivory gold"} category={product?.category || formatHumanLabel(job.stage)} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><StatusBadge value={job.status} /><StatusBadge value={job.stage} /></div>
          <p className="mt-2 font-black text-ink">{product?.title || "Production work"}</p>
          <p className="mt-1 text-sm font-semibold text-ink/55">{party?.name || "Assigned party"} · Due {job.due_date || "not set"}</p>
          <p className="mt-2 rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/65">{job.instructions_text || "Instructions not added"}</p>
        </div>
      </div>
      {makerMode && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
          <input type="number" value={quote} onChange={(event) => setQuote(event.target.value)} placeholder="Quoted rate" className="min-h-11 rounded-2xl bg-sageSoft px-3 text-sm font-black outline-none" />
          <button onClick={submitQuote} className="rounded-full bg-sage px-4 py-2 text-sm font-black text-white">Quote</button>
          <button onClick={() => s.updateJob(job.id, { status: "in_progress" })} className="rounded-full bg-white px-4 py-2 text-sm font-black text-ink ring-1 ring-border">In progress</button>
          <button onClick={() => { s.addPhotoEvidence({ product_id: job.product_id, purpose: "job_receive", uploaded_by: s.activeUser.id }); s.updateJob(job.id, { status: "returned" }); }} className="rounded-full bg-sage px-4 py-2 text-sm font-black text-white">Ready</button>
        </div>
      )}
    </article>
  );
}

export function ReceiveScreen() {
  const s = useOSStore();
  const [status, setStatus] = useState("");
  const returnedJob = s.jobs.find((job) => job.status === "returned") || s.jobs[0];
  const addInward = () => {
    setStatus("Saving inward...");
    void s.createInwardProduct({ title: "New Saree Inward", category: "saree", product_type: "saree", price: 14500, quantity: 1, supplier_id: s.parties.find((p) => p.party_type === "supplier")?.id, location_id: s.locations[0]?.id, color_note: "manual entry", notes: "Created from Receive" })
      .then((result) => setStatus(result ? "Purchase inward confirmed." : "Could not create inward."));
  };
  const receiveJob = () => {
    const result = returnedJob ? s.receiveJob(returnedJob.id, { quality_status: "needs_review" }) : null;
    setStatus(result ? "Job receipt captured." : "No job to receive.");
  };
  return (
    <PageFrame title="Receive" action={<PrimaryButton onClick={addInward} icon={PackageCheck}>Purchase inward</PrimaryButton>}>
      <section className="grid gap-4 md:grid-cols-2">
        <button onClick={addInward} className="rounded-2xl bg-white p-4 text-left shadow-canopy ring-1 ring-border/70"><PackageCheck className="text-sageDark" /><p className="mt-3 text-xl font-semibold text-ink">Purchase Inward</p></button>
        <button onClick={receiveJob} className="rounded-2xl bg-white p-4 text-left shadow-canopy ring-1 ring-border/70"><Factory className="text-muted" /><p className="mt-3 text-xl font-semibold text-ink">Job Receipt</p></button>
      </section>
      {status && <div className="rounded-2xl bg-sageSoft p-4 text-sm font-black text-ink">{status}</div>}
      <section className="grid gap-3 md:grid-cols-2">{s.purchases.slice(0, 4).map((purchase) => <div key={purchase.id} className="rounded-[22px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={purchase.status} /><p className="mt-3 font-black">{purchase.invoice_number || purchase.id}</p></div>)}{s.jobs.slice(0, 2).map((job) => <JobCard key={job.id} job={job} />)}</section>
    </PageFrame>
  );
}

export function IssueScreen() {
  const s = useOSStore();
  const [result, setResult] = useState<{ slipId: string; jobId: string } | null>(null);
  const issue = async () => {
    const product = s.products.find((item) => item.status !== "sold") || s.products[0];
    const party = s.parties.find((item) => ["karigar", "tailor", "dyer", "finisher"].includes(item.party_type));
    if (!product || !party) return;
    const output = await s.createJobIssueEntry({ party_id: party.id, stage: party.party_type === "dyer" ? "dyer" : party.party_type === "tailor" ? "tailor" : "karigar", expected_return_date: businessDaysFromToday(5), instructions: "Work as discussed. Return with product photo and slip.", lines: [{ item_code: getProductDisplayCode(product), quantity: 1, unit: "pcs", rate: 0 }] });
    if (output) setResult(output);
  };
  return (
    <PageFrame title="Issue" action={<PrimaryButton onClick={issue} icon={Factory}>Create issue</PrimaryButton>}>
      <section className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <SoftCard><div className="grid gap-3 md:grid-cols-2">{s.products.filter((p) => p.status !== "sold").slice(0, 6).map((product) => <ProductMiniCard key={product.id} product={product} showMoney={false} />)}</div></SoftCard>
        <aside className="space-y-3">{s.parties.filter((p) => ["karigar", "tailor", "dyer", "finisher"].includes(p.party_type)).map((party) => <div key={party.id} className="rounded-[22px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={party.party_type} /><p className="mt-3 font-black">{party.name}</p></div>)}{result && <Link href={`/print/job-issue/${result.slipId}`} className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-sage px-4 text-sm font-black text-white"><Printer size={16} /> Print slip</Link>}</aside>
      </section>
    </PageFrame>
  );
}

export function TransferScreen() {
  const s = useOSStore();
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const transfer = async () => {
    setError(null);
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const productIds = (params?.get("productIds") || "").split(",").map((id) => id.trim()).filter(Boolean);
    const toLocationId = params?.get("toLocationId") || "";
    const product = (productIds[0] ? s.products.find((p) => p.id === productIds[0]) : null) || s.products.find((p) => ["in_stock", "reserved", "ready", "active", "wip_received"].includes(p.status)) || s.products[0];
    const target = (toLocationId ? s.locations.find((location) => location.id === toLocationId) : null)
      || s.locations.find((location) => location.id !== product?.current_location_id)
      || s.locations[0];
    if (!product || !target) {
      setError("No product or destination location available for transfer.");
      return;
    }
    const output = await s.createGodownTransferEntry({
      item_code: getProductDisplayCode(product),
      to_location_id: target.id,
      from_location_id: product.current_location_id || undefined,
      quantity: 1,
      reason: params?.get("from") === "owner" ? "Owner-requested stock transfer" : "Stock transfer",
    });
    if (output) setResult(output.movementId);
    else setError("Transfer could not be created for the selected product.");
  };
  return (
    <PageFrame title="Transfer" action={<PrimaryButton onClick={transfer} icon={Truck}>Create transfer</PrimaryButton>}>
      <section className="grid gap-4 md:grid-cols-3">{s.locations.map((loc) => <div key={loc.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={loc.location_type} /><p className="mt-3 text-xl font-black">{loc.name}</p><p className="mt-2 text-3xl font-black text-ink">{s.inventoryUnits.filter((unit) => unit.location_id === loc.id && ["in_stock", "reserved", "in_production"].includes(unit.status)).reduce((sum, unit) => sum + Math.max(0, Number(unit.quantity) || 0), 0)}</p></div>)}</section>
      {error && <p className="text-sm font-semibold text-red-700">{error}</p>}
      {result && <Link href={`/print/godown-transfer/${result}`} className="inline-flex rounded-full bg-sage px-4 py-2 text-sm font-black text-white">Print transfer slip</Link>}
    </PageFrame>
  );
}

export function StockScreen() {
  const s = useOSStore();
  const [query, setQuery] = useState("");
  const products = s.products.filter((product) => {
    const q = query.trim().toLowerCase();
    const location = s.locations.find((item) => item.id === product.current_location_id)?.name || "";
    return !q || [product.title, product.id, product.barcode, product.business_product_code, product.barcode_value, product.supplier_item_code, product.category, location].some((value) => String(value || "").toLowerCase().includes(q));
  });
  return (
    <PageFrame title="Stock" action={<PrimaryButton href="/transfer" icon={Truck}>Move stock</PrimaryButton>}>
      <label className="flex min-h-11 items-center gap-3 rounded-xl bg-white px-3.5 shadow-canopy ring-1 ring-border/70"><Search className="text-ink/35" size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search stock" className="w-full bg-transparent text-sm font-medium outline-none" /></label>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{products.map((product) => <ProductMiniCard key={product.id} product={product} showMoney={canViewField(s.activeUser.role, "cost_price")} />)}</section>
    </PageFrame>
  );
}

function makerJobs(store: ReturnType<typeof useOSStore>) {
  const partyId = store.activeUser.external_party_id;
  return store.jobs.filter((job) => !["completed", "cancelled"].includes(job.status) && (!partyId || job.assigned_party_id === partyId));
}

export function MyWorkScreen() {
  const s = useOSStore();
  const jobs = makerJobs(s);
  return <PageFrame title="My Work" action={<PrimaryButton onClick={() => jobs[0] && s.updateJob(jobs[0].id, { status: "acknowledged" })} icon={CheckCircle2}>Accept next</PrimaryButton>}><section className="grid gap-3">{jobs.map((job) => <JobCard key={job.id} job={job} makerMode />)}{!jobs.length && <SoftCard><p className="font-black text-ink">No assigned work</p></SoftCard>}</section></PageFrame>;
}

export function MaterialsScreen() {
  const s = useOSStore();
  const partyId = s.activeUser.external_party_id;
  const slips = s.jobIssueSlips.filter((slip) => !partyId || slip.issued_to_party_id === partyId);
  return <PageFrame title="Materials" action={<PrimaryButton href="/my-work">Open work</PrimaryButton>}><section className="grid gap-3 md:grid-cols-2">{slips.map((slip) => <div key={slip.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value="issued" /><p className="mt-3 font-black">{slip.slip_number}</p><p className="mt-2 text-sm font-semibold text-ink/55">{slip.quantity} item(s) · Due {slip.expected_return_date || "not set"}</p>{slip.lines?.map((line) => <p key={line.id} className="mt-2 rounded-2xl bg-sageSoft p-3 text-sm font-black text-ink">{line.description} · {line.quantity} {line.unit}</p>)}</div>)}</section></PageFrame>;
}

export function RatesScreen() {
  const s = useOSStore();
  const jobs = makerJobs(s);
  return <PageFrame title="Rates" action={<PrimaryButton href="/my-work" icon={Banknote}>Quote work</PrimaryButton>}><section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{jobs.map((job) => <div key={job.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={job.status} /><p className="mt-3 font-black">{s.products.find((p) => p.id === job.product_id)?.title}</p><div className="mt-4 grid grid-cols-2 gap-2 text-sm font-black"><div className="rounded-2xl bg-sageSoft p-3">Quoted<br/>Rs {(job.quoted_rate || 0).toLocaleString("en-IN")}</div><div className="rounded-2xl bg-sageSoft p-3">Final<br/>Rs {(job.agreed_rate || 0).toLocaleString("en-IN")}</div></div></div>)}</section></PageFrame>;
}

export function CatalogueScreen() {
  const s = useOSStore();
  const [query, setQuery] = useState("");
  const sellableStages = new Set(["finished_good", "ready_for_sale"]);
  const products = s.products.filter((product) => {
    const version = s.getCurrentProductVersion(product.id);
    const sellable = product.status !== "sold" && (["in_stock", "ready", "active"].includes(product.status) || sellableStages.has(version?.stage || ""));
    return sellable && (!query || [product.title, product.category, product.color_note, product.price_band].join(" ").toLowerCase().includes(query.toLowerCase()));
  });
  return (
    <PageFrame title="Catalogue" action={<PrimaryButton href="/sales" icon={Banknote}>Record sale</PrimaryButton>}>
      <label className="flex min-h-11 items-center gap-3 rounded-xl bg-white px-3.5 shadow-canopy ring-1 ring-border/70"><Search className="text-ink/35" size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search pink saree, wedding lehenga..." className="w-full bg-transparent text-sm font-medium outline-none" /></label>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{products.map((product) => <div key={product.id} className="rounded-[24px] bg-white p-3 shadow-canopy ring-1 ring-border"><ProductMiniCard product={product} href={false} showMoney={false} /><CatalogueReactionControl productId={product.id} /></div>)}</section>
    </PageFrame>
  );
}

export function CustomersScreen() {
  const s = useOSStore();
  const customers = s.parties.filter((party) => party.party_type === "customer");
  return <PageFrame title="Customers" action={<PrimaryButton href="/sales" icon={Banknote}>Record sale</PrimaryButton>}><section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{customers.map((customer) => <div key={customer.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><p className="text-xl font-black text-ink">{customer.name}</p><p className="mt-1 text-sm font-semibold text-ink/55">{customer.phone || "Phone pending"}</p><div className="mt-4 grid grid-cols-2 gap-2 text-sm font-black"><div className="rounded-2xl bg-sageSoft p-3">{s.saleEntries.filter((sale) => sale.customer_id === customer.id).length}<br/>Purchases</div><div className="rounded-2xl bg-sageSoft p-3">{s.interactions.filter((i) => i.customer_id === customer.id).length}<br/>Feedback</div></div></div>)}</section></PageFrame>;
}

export function SalesEntryScreen() {
  const s = useOSStore();
  const [status, setStatus] = useState("");
  const sellableStages = new Set(["finished_good", "ready_for_sale"]);
  const product = s.products.find((item) => {
    const version = s.getCurrentProductVersion(item.id);
    return item.status !== "sold" && (["in_stock", "ready", "active"].includes(item.status) || sellableStages.has(version?.stage || ""));
  });
  const sell = async () => {
    if (!product) {
      setStatus("No sellable item available. Tag a finished good first.");
      return;
    }
    const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
    try {
      const result = await s.createSaleEntry({ customer_name: "Walk-in Customer", customer_phone: "9999999999", occasion: "wedding", age_range: "30-45", looking_for: product.category, sale_channel: "retail", lines: [{ product_id: product.id, quantity: 1, rate: unit?.selling_price || 10000, discount: 0, hsn_code: "6214", gst_rate: 5 }], payment_amount: unit?.selling_price || 10000, payment_mode: "cash" });
      setStatus(result ? `Sale recorded: ${result.invoiceNumber}` : "Sale could not be recorded.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Sale could not be recorded.");
    }
  };
  return <PageFrame title="Sales" action={<PrimaryButton onClick={sell} icon={Banknote}>Confirm sale</PrimaryButton>}><section className="grid gap-4 lg:grid-cols-[360px_1fr]">{product && <ProductMiniCard product={product} showMoney={false} />}<SoftCard>{status ? <p className="font-black text-sageDark">{status}</p> : <p className="font-black text-ink">Select product, customer, price, discount, and confirm.</p>}<div className="mt-4 grid gap-3 md:grid-cols-2">{s.saleEntries.slice(0, 4).map((sale) => <div key={sale.id} className="rounded-2xl bg-sageSoft p-3"><StatusBadge value={sale.status} /><p className="mt-2 font-black">{sale.invoice_number}</p><p className="text-sm text-ink/55">Rs {sale.total.toLocaleString("en-IN")}</p></div>)}</div></SoftCard></section></PageFrame>;
}

export function AlterationsScreen() {
  const s = useOSStore();
  const [result, setResult] = useState<string | null>(null);
  const create = () => {
    const product = s.products[0];
    if (!product) return;
    const output = s.createAlterationEntry({ product_id: product.id, instructions: "Customer fitting adjustment", request_type: "alteration", charging_decision: "customer_pays" });
    if (output) setResult(output.grnNumber || output.alterationId);
  };
  return <PageFrame title="Alterations" action={<PrimaryButton onClick={create} icon={Factory}>Create request</PrimaryButton>}><section className="grid gap-3 md:grid-cols-2">{s.alterationRequests.map((item) => <div key={item.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={item.status} /><p className="mt-3 font-black">{s.products.find((p) => p.id === item.product_id)?.title}</p><p className="mt-1 text-sm font-semibold text-ink/55">{item.instructions}</p></div>)}{result && <div className="rounded-[24px] bg-sageSoft p-4 font-black text-ink">Created {result}</div>}</section></PageFrame>;
}

export function ApprovalsScreen() {
  const s = useOSStore();
  const approvalCards = [
    ...s.jobs.filter((job) => (job.quoted_rate || 0) !== (job.agreed_rate || 0)).map((job) => ({ id: `job-${job.id}`, title: "Rate approval", body: `${s.parties.find((p) => p.id === job.assigned_party_id)?.name || "Party"} · Rs ${job.quoted_rate || 0} → Rs ${job.agreed_rate || 0}`, entity: "production_job", entityId: job.id })),
    ...s.saleEntries.filter((sale) => sale.discount_total > 0).map((sale) => ({ id: `sale-${sale.id}`, title: "Discount approval", body: `${sale.invoice_number} · Rs ${sale.discount_total}`, entity: "sale_entry", entityId: sale.id })),
    ...s.accounting.filter((row) => row.export_status === "not_exported" || row.amount === 0).map((row) => ({ id: `acct-${row.id}`, title: "Accounting warning", body: `${formatHumanLabel(row.transaction_type)} · Rs ${row.amount.toLocaleString("en-IN")}`, entity: "accounting_transaction", entityId: row.id })),
    ...s.purchases.filter((purchase) => purchase.status === "pending_review").map((purchase) => ({ id: `pur-${purchase.id}`, title: "Purchase review", body: `${purchase.invoice_number || purchase.id} · Rs ${purchase.total.toLocaleString("en-IN")}`, entity: "purchase_entry", entityId: purchase.id })),
  ];
  const decide = (item: typeof approvalCards[number], action: "approved" | "rejected" | "clarification_requested") => s.logEvent({ entity_type: item.entity, entity_id: item.entityId, event_type: action, actor_user_id: s.activeUser.id, source: "approvals", raw_payload: item, normalized_payload: { action }, notes: `${item.title} ${formatHumanLabel(action)}` });
  return <PageFrame title="Approvals" action={<PrimaryButton href="/flow" icon={FileCheck2}>Open flow</PrimaryButton>}><section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{approvalCards.map((item) => <div key={item.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value="needs approval" /><p className="mt-3 text-xl font-black text-ink">{item.title}</p><p className="mt-1 text-sm font-semibold text-ink/55">{item.body}</p><div className="mt-4 flex flex-wrap gap-2"><button onClick={() => decide(item, "approved")} className="rounded-full bg-sage px-3 py-2 text-xs font-black text-white">Approve</button><button onClick={() => decide(item, "rejected")} className="rounded-full bg-urgent px-3 py-2 text-xs font-black text-white">Reject</button><button onClick={() => decide(item, "clarification_requested")} className="rounded-full bg-sageSoft px-3 py-2 text-xs font-black text-ink">Ask</button></div></div>)}</section></PageFrame>;
}

export function PurchasesScreen() {
  const s = useOSStore();
  return <PageFrame title="Purchases" action={<PrimaryButton href="/reports" icon={FileCheck2}>Export</PrimaryButton>}><section className="overflow-hidden rounded-[24px] bg-white shadow-canopy ring-1 ring-border"><table className="w-full text-left text-sm"><thead className="bg-sageSoft text-xs uppercase text-ink/45"><tr><th className="p-3">Invoice</th><th className="p-3">Supplier</th><th className="p-3">Status</th><th className="p-3 text-right">Total</th></tr></thead><tbody>{s.purchases.map((purchase) => <tr key={purchase.id} className="border-t border-ink/5"><td className="p-3 font-black">{purchase.invoice_number || purchase.id}</td><td className="p-3">{s.parties.find((p) => p.id === purchase.supplier_id)?.name}</td><td className="p-3"><StatusBadge value={purchase.status} /></td><td className="p-3 text-right font-black">Rs {purchase.total.toLocaleString("en-IN")}</td></tr>)}</tbody></table></section></PageFrame>;
}

export function PaymentsScreen() {
  const s = useOSStore();
  const rows = s.accounting.filter((row) => row.export_status === "not_exported");
  return <PageFrame title="Payments" action={<PrimaryButton href="/reports" icon={FileCheck2}>Report</PrimaryButton>}><section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((row) => <div key={row.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={row.transaction_type} /><p className="mt-3 font-black">{row.credit_account || row.debit_account || row.related_entity_type}</p><p className="mt-1 text-2xl font-black text-ink">Rs {row.amount.toLocaleString("en-IN")}</p></div>)}</section></PageFrame>;
}

export function GstScreen() {
  const s = useOSStore();
  const warnings = s.accounting.filter((row) => row.amount === 0 || row.export_status === "not_exported" || row.gst_fields?.warning);
  return <PageFrame title="GST" action={<PrimaryButton href="/reports" icon={FileCheck2}>Export GST</PrimaryButton>}><section className="grid gap-3 md:grid-cols-3"><div className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><p className="text-3xl font-black text-urgent">{warnings.length}</p><p className="font-black text-ink/55">Needs review</p></div><div className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><p className="text-3xl font-black text-sageDark">{s.accounting.length - warnings.length}</p><p className="font-black text-ink/55">Ready</p></div><div className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><p className="text-3xl font-black text-ink">{s.accounting.length}</p><p className="font-black text-ink/55">Transactions</p></div></section><section className="overflow-hidden rounded-[24px] bg-white shadow-canopy ring-1 ring-border"><table className="w-full text-left text-sm"><thead className="bg-sageSoft text-xs uppercase text-ink/45"><tr><th className="p-3">Type</th><th className="p-3">Warning</th><th className="p-3 text-right">Amount</th></tr></thead><tbody>{warnings.map((row) => <tr key={row.id} className="border-t border-ink/5"><td className="p-3 font-black">{formatHumanLabel(row.transaction_type)}</td><td className="p-3">{String(row.gst_fields?.warning || row.export_status)}</td><td className="p-3 text-right font-black">Rs {row.amount.toLocaleString("en-IN")}</td></tr>)}</tbody></table></section></PageFrame>;
}

export function ReportsScreen() {
  const s = useOSStore();
  const reports = ["Purchase export", "Sales export", "GST summary", "Jobwork cost report", "Outstanding report"];
  const downloadReport = (report: string) => {
    const rows =
      report === "Purchase export" ? s.purchases.map((item) => ({ invoice: item.invoice_number, supplier: s.parties.find((party) => party.id === item.supplier_id)?.name, total: item.total, status: item.status }))
      : report === "Sales export" ? s.saleEntries.map((item) => ({ invoice: item.invoice_number, customer: item.customer_name, total: item.total, status: item.status }))
      : report === "GST summary" ? s.accounting.map((item) => ({ type: item.transaction_type, amount: item.amount, export_status: item.export_status, gst: JSON.stringify(item.gst_fields || {}) }))
      : report === "Jobwork cost report" ? s.jobReceiveRecords.map((item) => ({ receive: item.id, job: item.job_id, quoted: item.karigar_quoted_rate, agreed: item.owner_agreed_rate, difference: item.rate_difference }))
      : s.accounting.filter((item) => item.export_status === "not_exported").map((item) => ({ type: item.transaction_type, account: item.credit_account || item.debit_account, amount: item.amount }));
    const headers = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
    const csv = [headers.join(","), ...rows.map((row) => headers.map((key) => `"${String((row as Record<string, unknown>)[key] ?? "").replaceAll('"', '""')}"`).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${report.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    s.logEvent({ entity_type: "report", entity_id: null, event_type: "accounting_export_generated", actor_user_id: s.activeUser.id, source: "reports", raw_payload: { report, rows: rows.length }, normalized_payload: { report, rows: rows.length }, notes: `${report} downloaded` });
  };
  return <PageFrame title="Reports"><section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{reports.map((report) => <div key={report} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><p className="text-xl font-black text-ink">{report}</p><button onClick={() => downloadReport(report)} className="mt-4 inline-flex items-center gap-2 rounded-full bg-sageSoft px-4 py-2 text-sm font-black text-ink"><Download size={15} />Download</button></div>)}</section></PageFrame>;
}

export function RequestsScreen() {
  const s = useOSStore();
  const [status, setStatus] = useState("");
  const nextOrder = s.orders.find((order) => ["draft", "sent"].includes(order.status));
  const acceptNext = () => {
    if (!nextOrder) {
      setStatus("No pending request to accept.");
      return;
    }
    s.updateOrder(nextOrder.id, "accepted");
    setStatus(`${nextOrder.id} accepted.`);
  };
  return <PageFrame title="Requests" action={<PrimaryButton onClick={acceptNext} icon={CheckCircle2}>Accept next</PrimaryButton>}>{status && <p className="rounded-2xl bg-sageSoft p-3 text-sm font-black text-ink/60">{status}</p>}<section className="grid gap-3 md:grid-cols-2">{s.orders.map((order) => <div key={order.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={order.status} /><p className="mt-3 font-black">{s.parties.find((p) => p.id === order.external_party_id)?.name}</p><p className="mt-1 text-sm font-semibold text-ink/55">{s.orderItems.filter((item) => item.order_request_id === order.id).length} item(s)</p></div>)}</section></PageFrame>;
}

export function SupplierProductsScreen() {
  const s = useOSStore();
  const partyId = s.activeUser.external_party_id;
  const products = s.products.filter((product) => !partyId || product.supplier_id === partyId);
  return <PageFrame title="Products" action={<PrimaryButton href="/requests">Requests</PrimaryButton>}><section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{products.map((product) => <ProductMiniCard key={product.id} product={product} showMoney={false} />)}</section></PageFrame>;
}

export function FlowOwnerScreen() {
  const s = useOSStore();
  const items = buildFlowItems(s);
  const stages = [
    { label: "Received", match: ["intake", "review", "coding"] },
    { label: "In Stock", match: ["inventory"] },
    { label: "In Work", match: ["work_issue", "work_receive", "quality_check"] },
    { label: "Ready", match: ["finished_goods"] },
    { label: "Displayed", match: ["sales"] },
    { label: "Sold / Returned", match: ["closed"] },
  ];
  return (
    <PageFrame title="Flow" action={<PrimaryButton href="/approvals" icon={FileCheck2}>Approvals</PrimaryButton>}>
      <section className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">{stages.map((stage) => {
        const stageItems = items.filter((item) => stage.match.includes(item.stage));
        const value = stageItems.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        return <Link key={stage.label} href={`/flow?scope=all`} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><p className="font-black text-ink">{stage.label}</p><p className="mt-3 text-4xl font-black text-ink">{stageItems.length}</p><p className="mt-1 text-sm font-bold text-ink/45">Rs {value.toLocaleString("en-IN")}</p>{stageItems.some((item) => item.priority === "urgent") && <p className="mt-3 rounded-full bg-urgent/10 px-3 py-1 text-xs font-black text-urgent">Bottleneck</p>}</Link>;
      })}</section>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{items.filter((item) => item.priority === "urgent").slice(0, 8).map((item) => {
        const product = s.products.find((p) => p.id === item.productId);
        return product ? <ProductMiniCard key={item.id} product={product} showMoney={canViewField(s.activeUser.role, "margin")} /> : <div key={item.id} className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={item.stage} /><p className="mt-3 font-black">{item.title}</p></div>;
      })}</section>
    </PageFrame>
  );
}

export function RoleHomeScreen() {
  const s = useOSStore();
  if (isMakerRole(s.activeUser.role)) return <MyWorkScreen />;
  if (s.activeUser.role === "warehouse") return <ReceiveScreen />;
  if (s.activeUser.role === "salesperson") return <CatalogueScreen />;
  if (s.activeUser.role === "accounts") return <PurchasesScreen />;
  if (["owner", "admin", "production_manager"].includes(s.activeUser.role)) return <FlowOwnerScreen />;
  if (["supplier", "manufacturer"].includes(s.activeUser.role)) return <RequestsScreen />;
  if (s.activeUser.role === "viewer") return <SupplierProductsScreen />;
  return <FlowOwnerScreen />;
}
