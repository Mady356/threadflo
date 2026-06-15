"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Banknote, Camera, CheckCircle2, Clock3, Factory, Filter, Layers3, PackageCheck, Route, Search, ShieldAlert, Truck, UserRoundCog, Warehouse } from "lucide-react";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { buildFlowItems, canUserWorkItem, FLOW_STAGES, flowSummary, groupFlowItems, type FlowStageId, type FlowWorkItem } from "@/lib/flow";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type { ProductionJob } from "@/lib/os-types";
import { FlowOwnerScreen } from "@/components/persona/RoleScreens";

const stageTint: Record<FlowStageId, string> = {
  intake: "bg-seekr/10 text-ink ring-seekr/25",
  review: "bg-watch/20 text-ink ring-watch/45",
  coding: "bg-mist text-ink ring-ink/10",
  inventory: "bg-healthy/10 text-healthy ring-healthy/20",
  work_issue: "bg-seekr/15 text-ink ring-seekr/30",
  work_receive: "bg-watch/20 text-ink ring-watch/45",
  quality_check: "bg-urgent/10 text-urgent ring-urgent/20",
  finished_goods: "bg-healthy/10 text-healthy ring-healthy/20",
  sales: "bg-white text-ink ring-ink/10",
  accounts_review: "bg-urgent/10 text-urgent ring-urgent/20",
  closed: "bg-mist text-ink/55 ring-ink/10",
};

const priorityCopy: Record<FlowWorkItem["priority"], string> = {
  urgent: "Needs decision",
  watch: "Watch",
  normal: "On track",
  done: "Complete",
};

const makerRoles = ["karigar", "tailor", "dyer", "finisher"];
const assignmentRoles = ["warehouse", "designer", "production_manager", "salesperson", "accounts", "owner"] as const;

type DeskConfig = {
  title: string;
  stages: FlowStageId[];
  actions: Array<{ label: string; href: string; icon: typeof Route }>;
};

const deskConfig: Record<string, DeskConfig> = {
  owner: {
    title: "Owner Desk",
    stages: ["review", "work_receive", "quality_check", "accounts_review", "inventory", "sales"],
    actions: [
      { label: "Review exceptions", href: "/flow?scope=all", icon: ShieldAlert },
      { label: "Approve rates", href: "/production/job-receive", icon: Banknote },
      { label: "Check stock", href: "/inventory", icon: Warehouse },
    ],
  },
  admin: {
    title: "Admin Desk",
    stages: ["intake", "review", "coding", "work_issue", "work_receive", "accounts_review"],
    actions: [
      { label: "Assign work", href: "/flow?scope=all", icon: UserRoundCog },
      { label: "Review intake", href: "/purchase/inventory-master", icon: PackageCheck },
      { label: "Open production", href: "/production", icon: Factory },
    ],
  },
  warehouse: {
    title: "Warehouse Desk",
    stages: ["intake", "coding", "inventory", "finished_goods", "work_receive"],
    actions: [
      { label: "Add product photo", href: "/purchase/inventory-master", icon: Camera },
      { label: "Code / barcode", href: "/purchase/inventory-master", icon: PackageCheck },
      { label: "Move stock", href: "/inventory", icon: Truck },
    ],
  },
  designer: {
    title: "Design Review Desk",
    stages: ["review", "work_issue", "finished_goods"],
    actions: [
      { label: "Review flagged items", href: "/flow?stage=review", icon: ShieldAlert },
      { label: "Add khaka", href: "/production/job-issue", icon: Camera },
      { label: "Send to work", href: "/production/job-issue", icon: Factory },
    ],
  },
  production_manager: {
    title: "Production Desk",
    stages: ["work_issue", "work_receive", "quality_check", "finished_goods"],
    actions: [
      { label: "Issue work", href: "/production/job-issue", icon: Factory },
      { label: "Receive work", href: "/production/job-receive", icon: PackageCheck },
      { label: "Settle rates", href: "/production/job-receive", icon: Banknote },
    ],
  },
  salesperson: {
    title: "Sales Desk",
    stages: ["finished_goods", "sales", "closed"],
    actions: [
      { label: "Open catalogue", href: "/sales/catalogue", icon: PackageCheck },
      { label: "Record sale", href: "/sales/record-sale", icon: Banknote },
      { label: "Customer feedback", href: "/sales/customer-feedback", icon: CheckCircle2 },
    ],
  },
  accounts: {
    title: "Accounts Desk",
    stages: ["accounts_review", "closed"],
    actions: [
      { label: "GST review", href: "/accounting?tab=gst", icon: ShieldAlert },
      { label: "Jobwork costs", href: "/accounting?tab=jobwork", icon: Banknote },
      { label: "Exports", href: "/accounting?tab=exports", icon: PackageCheck },
    ],
  },
  viewer: {
    title: "Read-only Desk",
    stages: ["inventory", "work_issue", "finished_goods", "sales", "closed"],
    actions: [
      { label: "Search products", href: "/products", icon: Search },
      { label: "Open flow", href: "/flow", icon: Route },
    ],
  },
};

const makerDesk = (role: string): DeskConfig => ({
  title: `${formatHumanLabel(role)} Desk`,
  stages: ["work_issue", "work_receive", "quality_check"],
  actions: [
    { label: "See assigned work", href: "/flow?scope=my", icon: Factory },
    { label: "Check materials", href: "/inventory/wip", icon: Warehouse },
    { label: "Quote rate", href: "/flow?scope=my", icon: Banknote },
  ],
});

function currentDesk(role: string) {
  if (makerRoles.includes(role)) return makerDesk(role);
  return deskConfig[role] || deskConfig.viewer;
}

function FlowCard({ item, compact = false, canOverride = false, onOverride }: { item: FlowWorkItem; compact?: boolean; canOverride?: boolean; onOverride?: (item: FlowWorkItem, role: string) => void }) {
  const tone =
    item.priority === "urgent" ? "border-urgent/30 bg-urgent/[0.04]" :
    item.priority === "watch" ? "border-watch/40 bg-watch/[0.06]" :
    item.priority === "done" ? "border-healthy/20 bg-healthy/[0.04]" :
    "border-ink/8 bg-white";

  return (
    <article className={`rounded-[22px] border p-3 shadow-sm ${tone}`}>
      <div className="flex gap-3">
        {item.productId ? (
          <Link href={`/products/${item.productId}`} className="relative h-16 w-14 shrink-0 overflow-hidden rounded-2xl bg-mist">
            <TextileVisual title={item.title} color={item.subtitle.toLowerCase().includes("blue") ? "Peacock teal" : item.subtitle.toLowerCase().includes("rani") ? "Rani pink" : "Ivory gold"} category={item.subtitle} />
          </Link>
        ) : (
          <div className="flex h-16 w-14 shrink-0 items-center justify-center rounded-2xl bg-mist text-ink/45">
            <Layers3 size={22} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-black text-ink">{item.title}</p>
              <p className="mt-0.5 line-clamp-2 text-xs font-semibold leading-snug text-ink/50">{item.subtitle}</p>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-black ring-1 ${stageTint[item.stage]}`}>
              {priorityCopy[item.priority]}
            </span>
          </div>

          {!compact && (
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] font-bold text-ink/55">
              <span>{item.assignedTo}</span>
              <span>{item.ageDays} day{item.ageDays === 1 ? "" : "s"}</span>
              <span>{item.evidenceCount} evidence</span>
              <span>{item.dueDate ? `Due ${item.dueDate}` : formatHumanLabel(item.status)}</span>
            </div>
          )}

          {item.blockedReason && <p className="mt-2 rounded-xl bg-white px-2 py-1.5 text-xs font-bold text-urgent ring-1 ring-urgent/15">{item.blockedReason}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href={item.actionHref} className="inline-flex items-center gap-1 rounded-full bg-ink px-3 py-1.5 text-xs font-black text-white">
              {item.actionLabel} <ArrowRight size={13} />
            </Link>
            <Link href={item.href} className="inline-flex items-center rounded-full bg-white px-3 py-1.5 text-xs font-black text-ink ring-1 ring-ink/10">
              Details
            </Link>
            {canOverride && !compact && (
              <select
                value={item.assignedRole}
                onChange={(event) => onOverride?.(item, event.target.value)}
                className="rounded-full bg-white px-3 py-1.5 text-xs font-black text-ink ring-1 ring-ink/10"
                aria-label={`Reassign ${item.title}`}
              >
                {assignmentRoles.map((role) => <option key={role} value={role}>{formatHumanLabel(role)}</option>)}
              </select>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

function DeskMetric({ label, value, tone = "ink" }: { label: string; value: number; tone?: "ink" | "urgent" | "watch" | "healthy" }) {
  const color = tone === "urgent" ? "text-urgent" : tone === "watch" ? "text-watch" : tone === "healthy" ? "text-healthy" : "text-ink";
  return (
    <div className="rounded-[22px] bg-white p-4 shadow-satva ring-1 ring-ink/5">
      <p className={`text-3xl font-black ${color}`}>{value}</p>
      <p className="mt-1 text-xs font-black uppercase text-ink/45">{label}</p>
    </div>
  );
}

function CaptureBranch({ cleanCount, reviewCount }: { cleanCount: number; reviewCount: number }) {
  return (
    <section className="grid gap-3 lg:grid-cols-[1fr_auto_1fr]">
      <div className="rounded-[24px] bg-white p-4 shadow-satva ring-1 ring-ink/5">
        <StatusBadge value="captured" />
        <p className="mt-3 text-xl font-black text-ink">Captured</p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-sm font-black">
          <Link href="/flow?stage=review" className="rounded-2xl bg-watch/20 p-3 text-ink">Flagged · {reviewCount}</Link>
          <Link href="/flow?stage=coding" className="rounded-2xl bg-healthy/10 p-3 text-healthy">Clean · {cleanCount}</Link>
        </div>
      </div>
      <div className="hidden items-center px-1 text-ink/35 lg:flex"><ArrowRight size={26} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Link href="/flow?stage=review" className="rounded-[24px] bg-white p-4 shadow-satva ring-1 ring-watch/25">
          <StatusBadge value="Needs review" />
          <p className="mt-3 font-black text-ink">Assigned review</p>
          <p className="mt-1 text-3xl font-black text-ink">{reviewCount}</p>
        </Link>
        <Link href="/flow?stage=coding" className="rounded-[24px] bg-white p-4 shadow-satva ring-1 ring-healthy/20">
          <StatusBadge value="Coding / barcode" />
          <p className="mt-3 font-black text-ink">Ready to code</p>
          <p className="mt-1 text-3xl font-black text-healthy">{cleanCount}</p>
        </Link>
      </div>
    </section>
  );
}

function MakerJobActions({ job }: { job: ProductionJob }) {
  const s = useOSStore();
  const [quote, setQuote] = useState(String(job.quoted_rate || ""));
  const quoted = Number(quote || 0);
  const agreed = Number(job.agreed_rate || 0);
  const difference = quoted && agreed ? quoted - agreed : 0;

  const submitQuote = () => {
    if (!quoted) return;
    s.updateJob(job.id, { quoted_rate: quoted, status: job.status === "draft" || job.status === "sent" ? "acknowledged" : job.status });
  };

  return (
    <div className="mt-3 rounded-2xl bg-mist p-3">
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs font-black text-ink/55">
          Quoted rate
          <input type="number" value={quote} onChange={(event) => setQuote(event.target.value)} className="mt-1 min-h-10 w-full rounded-xl bg-white px-3 text-sm font-black text-ink outline-none ring-1 ring-ink/10" />
        </label>
        <div className="rounded-xl bg-white p-3 ring-1 ring-ink/10">
          <p className="text-xs font-black text-ink/45">Agreed rate</p>
          <p className="mt-1 font-black text-ink">Rs {agreed.toLocaleString("en-IN")}</p>
        </div>
        <div className="rounded-xl bg-white p-3 ring-1 ring-ink/10">
          <p className="text-xs font-black text-ink/45">Difference</p>
          <p className={`mt-1 font-black ${difference > 0 ? "text-urgent" : "text-healthy"}`}>Rs {difference.toLocaleString("en-IN")}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={submitQuote} className="rounded-full bg-ink px-3 py-2 text-xs font-black text-white">Submit quote</button>
        <button onClick={() => s.updateJob(job.id, { status: "acknowledged" })} className="rounded-full bg-white px-3 py-2 text-xs font-black text-ink ring-1 ring-ink/10">Acknowledge</button>
        <button onClick={() => s.addPhotoEvidence({ product_id: job.product_id, purpose: "job_receive", uploaded_by: s.activeUser.id })} className="rounded-full bg-white px-3 py-2 text-xs font-black text-ink ring-1 ring-ink/10">Add return photo</button>
        <button onClick={() => s.updateJob(job.id, { status: "returned" })} className="rounded-full bg-healthy px-3 py-2 text-xs font-black text-white">Mark returned</button>
      </div>
    </div>
  );
}

function MakerDeskPanel({ items }: { items: FlowWorkItem[] }) {
  const s = useOSStore();
  const party = s.activeUser.external_party_id ? s.parties.find((item) => item.id === s.activeUser.external_party_id) : s.parties.find((item) => item.party_type === s.activeUser.role);
  const jobs = s.jobs.filter((job) => (party ? job.assigned_party_id === party.id : true) && !["completed", "cancelled"].includes(job.status));
  const availableMaterials = s.inventoryUnits
    .filter((unit) => ["in_stock", "reserved"].includes(unit.status))
    .map((unit) => ({ unit, product: s.products.find((product) => product.id === unit.product_id), location: s.locations.find((location) => location.id === unit.location_id) }))
    .filter((row) => row.product)
    .slice(0, 6);

  return (
    <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <SoftCard>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <StatusBadge value={party?.party_type || s.activeUser.role} />
            <h3 className="mt-3 text-2xl font-black text-ink">{party?.name || s.activeUser.name}</h3>
          </div>
          <Link href="/profiles" className="rounded-full bg-mist px-4 py-2 text-sm font-black text-ink">Profile</Link>
        </div>
        <div className="grid gap-3">
          {items.length ? items.map((item) => {
            const job = s.jobs.find((candidate) => candidate.id === item.entityId);
            return (
              <div key={`maker-${item.id}`}>
                <FlowCard item={item} />
                {job && <MakerJobActions job={job} />}
              </div>
            );
          }) : <div className="rounded-[24px] bg-mist p-8 text-center"><CheckCircle2 className="mx-auto text-healthy" /><p className="mt-3 font-black text-ink">No assigned work</p></div>}
        </div>
      </SoftCard>

      <aside className="space-y-4">
        <SoftCard>
          <h3 className="text-lg font-black text-ink">Material view</h3>
          <div className="mt-3 space-y-2">
            {availableMaterials.map(({ unit, product, location }) => (
              <Link key={unit.id} href={`/products/${product!.id}`} className="block rounded-2xl bg-mist p-3">
                <p className="text-sm font-black text-ink">{product!.title}</p>
                <p className="text-xs font-semibold text-ink/50">{unit.quantity} pcs · {location?.name || "Location pending"}</p>
              </Link>
            ))}
          </div>
        </SoftCard>
        <SoftCard>
          <h3 className="text-lg font-black text-ink">Rate status</h3>
          <div className="mt-3 grid gap-2">
            <div className="rounded-2xl bg-mist p-3"><p className="text-2xl font-black text-ink">{jobs.filter((job) => job.quoted_rate && !job.agreed_rate).length}</p><p className="text-xs font-black text-ink/45">Quotes pending agreement</p></div>
            <div className="rounded-2xl bg-mist p-3"><p className="text-2xl font-black text-healthy">{jobs.filter((job) => job.agreed_rate).length}</p><p className="text-xs font-black text-ink/45">Agreed rates</p></div>
          </div>
        </SoftCard>
      </aside>
    </section>
  );
}

function OperationalFlowPage() {
  const s = useOSStore();
  const [scope, setScope] = useState<"my" | "all">("my");
  const [query, setQuery] = useState("");
  const [activeStage, setActiveStage] = useState<FlowStageId | "all">("all");
  const [assignmentOverrides, setAssignmentOverrides] = useState<Record<string, string>>({});

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedScope = params.get("scope");
    const requestedStage = params.get("stage");
    if (requestedScope === "all" || requestedScope === "my") setScope(requestedScope);
    if (requestedStage && FLOW_STAGES.some((stage) => stage.id === requestedStage)) setActiveStage(requestedStage as FlowStageId);
  }, []);

  const desk = currentDesk(s.activeUser.role);
  const isManager = ["owner", "admin"].includes(s.activeUser.role);
  const isMaker = makerRoles.includes(s.activeUser.role);
  const routedItems = useMemo(() => buildFlowItems(s), [s.products, s.purchases, s.purchaseLines, s.inventoryUnits, s.movements, s.jobs, s.qcRecords, s.saleEntries, s.saleLines, s.accounting, s.media, s.activeUser.role]);
  const flowItems = useMemo(() => routedItems.map((item) => {
    const overrideRole = assignmentOverrides[item.id];
    if (!overrideRole) return item;
    const user = s.users.find((candidate) => candidate.role === overrideRole) || s.users.find((candidate) => ["owner", "admin"].includes(candidate.role));
    return {
      ...item,
      assignedRole: overrideRole,
      assignedUserId: user?.id || item.assignedUserId,
      assignedTo: user ? `${user.name} · ${formatHumanLabel(user.role)}` : formatHumanLabel(overrideRole),
    };
  }), [assignmentOverrides, routedItems, s.users]);
  const scopedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return flowItems.filter((item) => {
      if (scope === "my" && !canUserWorkItem(s.activeUser, item)) return false;
      if (scope === "my" && !isManager && !desk.stages.includes(item.stage)) return false;
      if (activeStage !== "all" && item.stage !== activeStage) return false;
      if (!q) return true;
      return [item.title, item.subtitle, item.assignedTo, item.status, item.blockedReason, item.partyName, item.locationName].some((value) => String(value || "").toLowerCase().includes(q));
    });
  }, [activeStage, desk.stages, flowItems, isManager, query, s.activeUser, scope]);
  const visibleItems = useMemo(() => {
    if (!isMaker) return scopedItems;
    const jobProductIds = new Set(scopedItems.filter((item) => item.kind === "job" && item.productId).map((item) => item.productId));
    return scopedItems.filter((item) => item.kind === "job" || !item.productId || !jobProductIds.has(item.productId));
  }, [isMaker, scopedItems]);
  const boardStages = scope === "all" && isManager ? FLOW_STAGES.map((stage) => stage.id) : desk.stages;
  const grouped = groupFlowItems(visibleItems).filter((stage) => boardStages.includes(stage.id));
  const summary = flowSummary(flowItems);
  const myItems = flowItems.filter((item) => canUserWorkItem(s.activeUser, item) && item.stage !== "closed");
  const urgentMine = myItems.filter((item) => item.priority === "urgent");
  const reviewItems = flowItems.filter((item) => item.stage === "review");
  const codingItems = flowItems.filter((item) => item.stage === "coding");
  const nextActions = visibleItems.filter((item) => item.stage !== "closed").slice(0, 8);
  const canOverrideAssignments = isManager;
  const overrideAssignment = (item: FlowWorkItem, role: string) => {
    setAssignmentOverrides((current) => ({ ...current, [item.id]: role }));
    s.logEvent({
      entity_type: item.kind,
      entity_id: item.entityId,
      event_type: "flow_assignment_overridden",
      actor_user_id: s.activeUser.id,
      source: "operations_flow",
      raw_payload: { item_id: item.id, previous_role: item.assignedRole, next_role: role, stage: item.stage },
      normalized_payload: { assigned_role: role, stage: item.stage },
      notes: `${item.title} reassigned to ${formatHumanLabel(role)}`,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-end gap-2">
        <button onClick={() => setScope("my")} className={`rounded-full px-4 py-2 text-sm font-black ${scope === "my" ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10"}`}>My Work</button>
        {isManager && <button onClick={() => setScope("all")} className={`rounded-full px-4 py-2 text-sm font-black ${scope === "all" ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10"}`}>Business Flow</button>}
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <DeskMetric label="My open work" value={myItems.length} tone={myItems.length ? "watch" : "healthy"} />
        <DeskMetric label="Needs decision" value={urgentMine.length} tone={urgentMine.length ? "urgent" : "healthy"} />
        <DeskMetric label="In review" value={reviewItems.length} tone={reviewItems.length ? "watch" : "healthy"} />
        <DeskMetric label="Tracked records" value={summary.total} />
      </section>

      <section className="grid gap-3 md:grid-cols-3">
        {desk.actions.map(({ label, href, icon: Icon }) => (
          <Link key={label} href={href} className="flex min-h-24 items-center justify-between rounded-[24px] bg-white p-4 shadow-satva ring-1 ring-ink/5 transition hover:-translate-y-0.5">
            <span className="flex items-center gap-3 text-lg font-black text-ink"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-mist"><Icon size={20} /></span>{label}</span>
            <ArrowRight size={18} className="text-seekr" />
          </Link>
        ))}
      </section>

      {!isMaker && <CaptureBranch cleanCount={codingItems.length} reviewCount={reviewItems.length} />}

      <SoftCard>
        <div className="grid gap-3 xl:grid-cols-[1fr_auto]">
          <label className="flex min-h-14 items-center gap-3 rounded-2xl bg-mist px-4">
            <Search size={19} className="text-ink/40" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search product, barcode, supplier, karigar, location, customer, or issue" className="w-full bg-transparent text-sm font-bold text-ink outline-none placeholder:text-ink/35" />
          </label>
          <div className="flex items-center gap-2 overflow-x-auto">
            <button onClick={() => setActiveStage("all")} className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-black ${activeStage === "all" ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10"}`}>
              All
            </button>
            {FLOW_STAGES.filter((stage) => boardStages.includes(stage.id)).map((stage) => (
              <button key={stage.id} onClick={() => setActiveStage(stage.id)} className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-black ${activeStage === stage.id ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10"}`}>
                {stage.shortLabel}
              </button>
            ))}
          </div>
        </div>
      </SoftCard>

      {isMaker ? <MakerDeskPanel items={nextActions} /> : (
        <section className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="overflow-x-auto pb-2">
            <div className="flex min-w-full gap-3">
              {grouped.map((stage) => {
                const visible = stage.items.slice(0, 10);
                return (
                  <section key={stage.id} className="w-[280px] shrink-0 rounded-[24px] bg-white p-3 shadow-satva ring-1 ring-ink/5">
                    <button onClick={() => setActiveStage(stage.id)} className="mb-3 w-full text-left">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`rounded-full px-2.5 py-1 text-[11px] font-black ring-1 ${stageTint[stage.id]}`}>{stage.label}</span>
                        <span className="text-sm font-black text-ink">{stage.items.length}</span>
                      </div>
                    </button>
                    <div className="space-y-3">
                      {visible.map((item) => <FlowCard key={item.id} item={item} compact />)}
                      {!stage.items.length && <div className="rounded-2xl bg-mist px-3 py-8 text-center text-xs font-bold text-ink/40">Clear</div>}
                      {stage.items.length > visible.length && <p className="rounded-2xl bg-mist px-3 py-2 text-center text-xs font-black text-ink/50">+{stage.items.length - visible.length} more. Use search.</p>}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>

          <aside className="space-y-4">
            <SoftCard>
              <div className="mb-3 flex items-center gap-2">
                <Filter size={18} className="text-seekr" />
                <h3 className="text-lg font-black text-ink">{scope === "my" ? "My next actions" : "Priority actions"}</h3>
              </div>
              <div className="space-y-3">
                {nextActions.length ? nextActions.map((item) => <FlowCard key={`next-${item.id}`} item={item} canOverride={canOverrideAssignments} onOverride={overrideAssignment} />) : <p className="rounded-2xl bg-mist p-4 text-sm font-bold text-ink/50">No open actions in this view.</p>}
              </div>
            </SoftCard>

            <SoftCard>
              <h3 className="text-lg font-black text-ink">Assignment</h3>
              <div className="mt-3 grid gap-2">
                {desk.stages.map((stageId) => {
                  const stage = FLOW_STAGES.find((item) => item.id === stageId);
                  const count = myItems.filter((item) => item.stage === stageId).length;
                  return <Link key={stageId} href={`/flow?stage=${stageId}`} className="flex items-center justify-between rounded-2xl bg-mist p-3 text-sm font-black text-ink"><span>{stage?.label || formatHumanLabel(stageId)}</span><span>{count}</span></Link>;
                })}
              </div>
            </SoftCard>
          </aside>
        </section>
      )}
    </div>
  );
}

export default function FlowPage() {
  const s = useOSStore();
  if (["owner", "admin"].includes(s.activeUser.role)) return <FlowOwnerScreen />;
  return <OperationalFlowPage />;
}
