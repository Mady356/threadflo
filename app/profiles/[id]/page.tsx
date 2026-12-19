"use client";

import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { use, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, FileText, Package, UserRound } from "lucide-react";
import { ExternalWorkerLedger } from "@/components/person-layout/MyWorkSections";
import { PersonAccessPanel } from "@/components/person-layout/PersonAccessPanel";
import { getProfileOperationalContext } from "@/lib/person-passport";
import { formatHumanLabel } from "@/lib/os-format";
import { canPersonViewField, getFunctionAccessForPerson, normalizePersonProfileType } from "@/lib/person-layout";
import { useOSStore } from "@/lib/os-store";

type InternalTab = "current_work" | "access_functions" | "activity_history" | "assigned_records" | "profile_details";
type ExternalTab = "current_work" | "job_issues" | "receive_qc" | "rates_payments" | "quality_corrections" | "profile_details";
type RelationshipTab = "current_work" | "assigned_records" | "documents_payments" | "activity_history" | "profile_details";
type TabKey = InternalTab | ExternalTab | RelationshipTab;

const INTERNAL_TABS: Array<{ key: InternalTab; label: string }> = [
  { key: "current_work", label: "Current Work" },
  { key: "access_functions", label: "Access & Functions" },
  { key: "activity_history", label: "Activity History" },
  { key: "assigned_records", label: "Assigned Records" },
  { key: "profile_details", label: "Profile Details" },
];
const EXTERNAL_TABS: Array<{ key: ExternalTab; label: string }> = [
  { key: "current_work", label: "Current Work" },
  { key: "job_issues", label: "Job Issues" },
  { key: "receive_qc", label: "Receive / QC History" },
  { key: "rates_payments", label: "Rates & Payments" },
  { key: "quality_corrections", label: "Quality / Corrections" },
  { key: "profile_details", label: "Profile Details" },
];
const RELATIONSHIP_TABS: Array<{ key: RelationshipTab; label: string }> = [
  { key: "current_work", label: "Current Activity" },
  { key: "assigned_records", label: "Linked Records" },
  { key: "documents_payments", label: "Documents & Payments" },
  { key: "activity_history", label: "Activity History" },
  { key: "profile_details", label: "Profile Details" },
];

function contextData(s: ReturnType<typeof useOSStore>) {
  return { businessGroup: s.businessGroup, companyEntities: s.companyEntities, users: s.users, parties: s.parties, products: s.products, productVersions: s.productVersions, purchases: s.purchases, purchaseLines: s.purchaseLines, purchaseReturns: s.purchaseReturns, jobs: s.jobs, jobIssueSlips: s.jobIssueSlips, jobIssueLineItems: s.jobIssueLineItems, jobReceives: s.jobReceives, jobReceiveLines: s.jobReceiveLines, jobReceiveRecords: s.jobReceiveRecords, movements: s.movements, saleEntries: s.saleEntries, saleLines: s.saleLines, salesReturns: s.salesReturns, interactions: s.interactions, customerPassports: s.customerPassports, customerCarts: s.customerCarts, customerCartItems: s.customerCartItems, discountRequests: s.discountRequests, accounting: s.accounting, boards: s.boards, boardMessages: s.boardMessages, qcRecords: s.qcRecords, personProfiles: s.personProfiles, personDocuments: s.personDocuments, personCapabilities: s.personCapabilities, personAssignments: s.personAssignments, personPerformanceSnapshots: s.personPerformanceSnapshots, activity: s.activity };
}

function EmptyState({ children }: { children: string }) {
  return <div className="rounded-2xl bg-card p-8 text-center text-sm text-muted ring-1 ring-border/70">{children}</div>;
}

function StatusPill({ value }: { value: string }) {
  const lower = value.toLowerCase();
  const style = lower.includes("overdue") || lower.includes("rejected") || lower.includes("blocked")
    ? "bg-urgentSoft text-urgent"
    : lower.includes("review") || lower.includes("pending") || lower.includes("correction")
      ? "bg-brassSoft text-brass"
      : lower.includes("active") || lower.includes("verified") || lower.includes("completed") || lower.includes("received")
        ? "bg-sageSoft text-sageDark"
        : "bg-surface text-muted";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${style}`}>{formatHumanLabel(value)}</span>;
}

export default function PersonPassportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const store = useOSStore();
  const viewerPerson = store.personForUser(store.activeUser.id);
  const viewerAccessRecord = store.entityAccess.find((entry) => entry.user_id === store.activeUser.id && entry.company_entity_id === store.activeEntityId);
  const viewerFunctions = viewerPerson ? getFunctionAccessForPerson(viewerPerson, viewerAccessRecord) : [];
  const context = useMemo(() => getProfileOperationalContext({ data: contextData(store), personProfileId: id, viewerRole: store.activeUser.role, viewerPersonId: viewerPerson?.id || null }), [id, store, viewerPerson?.id]);
  const [activeTab, setActiveTab] = useState<TabKey>("current_work");

  if (!context) return <p className="rounded-2xl bg-card p-4 font-semibold text-ink ring-1 ring-border">Person not found.</p>;

  const profileType = normalizePersonProfileType(context.person);
  const isInternal = profileType === "internal_user";
  const isExternalWorker = profileType === "external_worker";
  const tabs = isInternal ? INTERNAL_TABS : isExternalWorker ? EXTERNAL_TABS : RELATIONSHIP_TABS;
  const targetAccessRecord = context.person.linked_user_id ? store.entityAccess.find((entry) => entry.user_id === context.person.linked_user_id && entry.company_entity_id === (context.person.entity_id || store.activeEntityId)) : null;
  const canManageAccess = ["owner", "admin"].includes(store.activeUser.role) || viewerFunctions.includes("manage_permissions");
  const canSeeRates = Boolean(viewerPerson && canPersonViewField(viewerPerson, "karigar_rate"));

  const partyId = context.person.linked_external_party_id;
  const workerJobs = partyId ? store.jobs.filter((job) => job.assigned_party_id === partyId) : [];
  const workerJobIds = new Set(workerJobs.map((job) => job.id));
  const workerIssues = partyId ? store.jobIssueSlips.filter((slip) => slip.issued_to_party_id === partyId) : [];
  const workerIssueIds = new Set(workerIssues.map((slip) => slip.id));
  const workerReceives = store.jobReceives.filter((receive) => workerIssueIds.has(receive.job_issue_id));
  const workerReceiveRecords = store.jobReceiveRecords.filter((receive) => workerJobIds.has(receive.job_id) || Boolean(receive.issue_slip_id && workerIssueIds.has(receive.issue_slip_id)));
  const workerQc = store.qcRecords.filter((qc) => Boolean(qc.production_job_id && workerJobIds.has(qc.production_job_id)));
  const openWorkerJobs = workerJobs.filter((job) => !["completed", "cancelled"].includes(job.status));
  const pendingRateTotal = canSeeRates ? workerJobs.filter((job) => job.payment_ready).reduce((sum, job) => sum + Number(job.agreed_rate || job.quoted_rate || 0), 0) : null;

  const currentRows = context.currentWork.map((item) => ({ id: item.id, title: item.title, detail: [item.detail, item.recordLabel, item.dueDate ? `Due ${item.dueDate}` : null].filter(Boolean).join(" · "), href: item.href }));
  const issueRows = workerIssues.map((slip) => ({ id: slip.id, title: `${slip.slip_number} · ${formatHumanLabel(slip.work_type || "production work")}`, detail: `${slip.quantity} item(s) · issued ${slip.issue_date}${slip.expected_return_date ? ` · due ${slip.expected_return_date}` : ""}`, href: `/print/job-issue/${slip.id}` }));
  const receiveRows = [
    ...workerReceives.map((receive) => ({ id: receive.id, title: `Receive ${receive.id}`, detail: `${formatHumanLabel(receive.status)} · ${receive.received_date}` })),
    ...workerReceiveRecords.map((receive) => ({ id: receive.id, title: receive.output_title || "Work received", detail: `${receive.quantity_received} received · ${receive.quantity_rejected} rejected · ${formatHumanLabel(receive.quality_status)}`, href: receive.output_product_id ? `/products/${receive.output_product_id}?tab=production` : undefined })),
  ];
  const qualityRows = workerQc.map((qc) => ({ id: qc.id, title: `${formatHumanLabel(qc.issue_type)} · ${formatHumanLabel(qc.severity)}`, detail: `${qc.description} · ${formatHumanLabel(qc.resolution_status)}`, href: `/products/${qc.product_id}?tab=production` }));

  return (
    <div className="space-y-5">
      <Link href="/profiles" className="inline-flex items-center gap-2 text-sm font-semibold text-muted transition hover:text-ink"><ArrowLeft size={16} />People</Link>

      <section className="rounded-2xl bg-card p-4 ring-1 ring-border/70">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="flex gap-3">{context.person.photo_url ? <img src={context.person.photo_url} alt="" className="h-16 w-16 rounded-2xl object-cover ring-1 ring-border" /> : <div className="grid h-16 w-16 place-items-center rounded-2xl bg-sageSoft text-xl font-semibold text-sageDark ring-1 ring-border">{context.person.name.slice(0, 1)}</div>}<div><div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-bold text-ink">{context.person.name}</h1><StatusPill value={context.person.status} /></div><p className="mt-1 text-sm text-muted">{context.roleLabel} · {formatHumanLabel(profileType)} · {context.profileCode}</p><p className="mt-1 text-sm text-muted">{context.contactLabel} · {context.locationLabel}</p></div></div>
          {isExternalWorker ? <div className="grid min-w-[280px] grid-cols-3 gap-2"><div className="rounded-xl bg-surface/60 p-3 ring-1 ring-border/60"><p className="text-xl font-semibold text-ink">{openWorkerJobs.length}</p><p className="text-xs text-muted">Current work</p></div><div className="rounded-xl bg-surface/60 p-3 ring-1 ring-border/60"><p className="text-xl font-semibold text-ink">{workerQc.filter((qc) => qc.resolution_status === "open").length}</p><p className="text-xs text-muted">Quality issues</p></div><div className="rounded-xl bg-surface/60 p-3 ring-1 ring-border/60"><p className="text-xl font-semibold text-ink">{pendingRateTotal == null ? "Hidden" : `Rs ${Math.round(pendingRateTotal).toLocaleString("en-IN")}`}</p><p className="text-xs text-muted">Payment pending</p></div></div> : <div className="max-w-md rounded-xl bg-surface/60 px-3 py-2 ring-1 ring-border/70"><p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Current responsibility</p><p className="mt-1 text-sm font-medium text-ink">{context.primaryResponsibility}</p></div>}
        </div>
        {isExternalWorker && viewerFunctions.includes("assign_work_to_external_worker") && partyId && <div className="mt-4 border-t border-border/60 pt-3"><Link href={`/production/job-issue?party=${partyId}`} className="inline-flex min-h-10 items-center rounded-xl bg-sage px-4 text-sm font-semibold text-white">Assign production work</Link></div>}
      </section>

      <div className="flex gap-1 overflow-x-auto rounded-xl bg-card p-1 ring-1 ring-border/70">{tabs.map((tab) => <button key={tab.key} type="button" onClick={() => setActiveTab(tab.key)} className={`${activeTab === tab.key ? "bg-sage text-white" : "text-muted hover:bg-sageSoft hover:text-sageDark"} whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition`}>{tab.label}</button>)}</div>

      {activeTab === "current_work" && <ExternalWorkerLedger rows={currentRows} emptyText="No current work assigned" />}
      {activeTab === "access_functions" && isInternal && <PersonAccessPanel person={context.person} access={targetAccessRecord} canManage={canManageAccess} onSave={(input) => store.updatePersonAccess(context.person.id, input)} />}
      {activeTab === "job_issues" && isExternalWorker && <ExternalWorkerLedger rows={issueRows} emptyText="No job issues recorded" />}
      {activeTab === "receive_qc" && isExternalWorker && <ExternalWorkerLedger rows={receiveRows} emptyText="No receive or QC history recorded" />}
      {activeTab === "quality_corrections" && isExternalWorker && <ExternalWorkerLedger rows={qualityRows} emptyText="No quality issues or corrections recorded" />}

      {activeTab === "rates_payments" && isExternalWorker && (
        canSeeRates ? <section className="grid gap-3">{workerJobs.length ? workerJobs.map((job) => <div key={job.id} className="rounded-2xl bg-card p-4 ring-1 ring-border/70"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-semibold text-ink">{formatHumanLabel(job.stage)} · {job.id}</p><p className="mt-1 text-xs text-muted">Quoted Rs {Number(job.quoted_rate || 0).toLocaleString("en-IN")} · Agreed {job.agreed_rate == null ? "pending" : `Rs ${job.agreed_rate.toLocaleString("en-IN")}`}</p></div><StatusPill value={job.payment_ready ? "payment pending" : "not ready for payment"} /></div></div>) : <EmptyState>No rates or payment records are linked yet.</EmptyState>}</section> : <EmptyState>Rate and payment fields are not available for your access.</EmptyState>
      )}

      {activeTab === "assigned_records" && <section className="grid gap-3">{context.assignedProducts.length ? context.assignedProducts.map((product) => <Link key={product.id} href={product.href} className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 ring-1 ring-border/70"><div className="flex min-w-0 items-center gap-3"><div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-sageSoft text-sageDark"><Package size={18} /></div><div><p className="text-sm font-semibold text-ink">{product.name}</p><p className="text-xs text-muted">{product.code} · {product.stage} · {product.relationship}</p></div></div><StatusPill value={product.status} /></Link>) : <EmptyState>No assigned or linked records yet.</EmptyState>}</section>}

      {activeTab === "documents_payments" && <section className="grid gap-3">{context.documentsAndPayments.length ? context.documentsAndPayments.map((item) => <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 ring-1 ring-border/70"><div className="flex items-center gap-3"><FileText size={18} className="text-muted" /><div><p className="text-sm font-semibold text-ink">{item.label}</p><p className="text-xs text-muted">{item.detail}</p></div></div><StatusPill value={item.status} /></div>) : <EmptyState>No documents or payment records are linked yet.</EmptyState>}</section>}

      {activeTab === "activity_history" && <section className="grid gap-3">{context.historyEvents.length ? context.historyEvents.map((event) => <div key={event.id} className="rounded-2xl bg-card p-4 ring-1 ring-border/70"><p className="text-sm font-semibold text-ink">{event.label}</p><p className="mt-1 text-sm text-muted">{event.detail}</p><p className="mt-2 text-xs text-muted">{businessDateOf(event.createdAt)}</p></div>) : <EmptyState>No history has been recorded for this profile yet.</EmptyState>}</section>}

      {activeTab === "profile_details" && <section className="grid gap-3 lg:grid-cols-2"><div className="rounded-2xl bg-card p-4 ring-1 ring-border/70"><div className="flex items-center gap-2 text-sm font-semibold text-ink"><UserRound size={17} />Identity</div><dl className="mt-4 space-y-3 text-sm"><div className="flex justify-between gap-3"><dt className="text-muted">Name</dt><dd className="font-medium text-ink">{context.person.name}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted">Type</dt><dd className="font-medium text-ink">{formatHumanLabel(profileType)}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted">Role / worker type</dt><dd className="font-medium text-ink">{context.roleLabel}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted">Phone</dt><dd className="font-medium text-ink">{context.contactLabel}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted">Location</dt><dd className="font-medium text-ink">{context.locationLabel}</dd></div></dl></div><div className="rounded-2xl bg-card p-4 ring-1 ring-border/70"><p className="text-sm font-semibold text-ink">Capabilities and notes</p>{context.capabilities.length ? <div className="mt-3 flex flex-wrap gap-2">{context.capabilities.map((capability) => <span key={capability.id} className="rounded-full bg-sageSoft px-3 py-1.5 text-xs font-semibold text-sageDark">{capability.capability_name}</span>)}</div> : <p className="mt-3 text-sm text-muted">No capabilities recorded.</p>}{context.person.payment_terms && <p className="mt-4 rounded-xl bg-surface px-3 py-2 text-sm text-muted ring-1 ring-border/60">{context.person.payment_terms}</p>}{context.person.notes && <p className="mt-3 text-sm text-muted">{context.person.notes}</p>}</div></section>}
    </div>
  );
}
