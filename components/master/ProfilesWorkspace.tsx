"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowRight, MapPin, Plus, Save, Search, UserRound } from "lucide-react";
import { FilterDropdown } from "@/components/os/FilterDropdown";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { SoftCard } from "@/components/os/SoftCard";
import { formatHumanLabel } from "@/lib/os-format";
import { getProfileOperationalContext } from "@/lib/person-passport";
import { isMakerRole } from "@/lib/persona";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";
import { normalizePersonProfileType } from "@/lib/person-layout";

type DisplayGroup =
  | "suppliers"
  | "manufacturers"
  | "karigars"
  | "tailors"
  | "dyers"
  | "finishers"
  | "staff"
  | "customers";

type ProfilePassportFilter = DisplayGroup | "all";
type StatusFilter = "all" | T.PersonStatus;
type OpenWorkFilter = "all" | "open" | "none";
type AttentionFilter = "all" | "needs_attention" | "clear";
type PersonTypeFilter = "all" | "internal_user" | "external_worker" | "relationships";

const groupLabels: Record<DisplayGroup, string> = {
  suppliers: "Suppliers",
  manufacturers: "Manufacturers",
  karigars: "Karigars",
  tailors: "Tailors",
  dyers: "Dyers",
  finishers: "Finishers",
  staff: "Staff",
  customers: "Customers",
};

const passportFilterLabels: Record<ProfilePassportFilter, string> = {
  all: "All roles",
  suppliers: "Suppliers",
  manufacturers: "Manufacturers",
  karigars: "Karigars",
  tailors: "Tailors",
  dyers: "Dyers",
  finishers: "Finishers",
  customers: "Customers",
  staff: "Staff",
};

const profileFilterOptions = (Object.keys(passportFilterLabels) as ProfilePassportFilter[]).map((value) => ({
  value,
  label: passportFilterLabels[value],
}));

const statusFilterOptions: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "invited", label: "Invited" },
  { value: "inactive", label: "Inactive" },
  { value: "blocked", label: "Blocked" },
];

const openWorkOptions: { value: OpenWorkFilter; label: string }[] = [
  { value: "all", label: "All work" },
  { value: "open", label: "Has open work" },
  { value: "none", label: "No open work" },
];

const attentionOptions: { value: AttentionFilter; label: string }[] = [
  { value: "all", label: "All attention" },
  { value: "needs_attention", label: "Needs owner attention" },
  { value: "clear", label: "No owner attention" },
];

function personDisplayGroup(person: T.PersonProfile): DisplayGroup {
  const partyType = person.metadata?.party_type || person.metadata?.external_party_type;
  if (partyType === "supplier") return "suppliers";
  if (partyType === "manufacturer") return "manufacturers";
  if (partyType === "karigar" || person.role_label === "karigar") return "karigars";
  if (partyType === "tailor" || person.role_label === "tailor") return "tailors";
  if (partyType === "dyer" || person.role_label === "dyer") return "dyers";
  if (partyType === "finisher" || person.role_label === "finisher") return "finishers";
  if (["embroiderer", "jobber", "external_workshop"].includes(String(partyType))) return "karigars";
  if (partyType === "customer" || person.role_label === "customer") return "customers";
  if (person.linked_user_id) return "staff";
  return "customers";
}

function canSeeProfile(viewerRole: string, activePersonId: string | null, profile: T.PersonProfile) {
  if (["owner", "admin", "accounts", "manager"].includes(viewerRole)) return true;
  if (activePersonId && profile.id === activePersonId) return true;
  if (viewerRole === "warehouse") return ["warehouse", "production_partner", "supplier_manufacturer"].includes(profile.role_category);
  if (["designer", "production_manager"].includes(viewerRole)) return ["production_partner", "warehouse", "supplier_manufacturer", "owner"].includes(profile.role_category);
  if (viewerRole === "purchase") return ["supplier_manufacturer", "warehouse", "owner"].includes(profile.role_category);
  if (viewerRole === "salesperson") return profile.role_category === "salesperson";
  if (isMakerRole(viewerRole)) return profile.id === activePersonId;
  return profile.role_category === "viewer";
}

function statusClass(status: string) {
  if (status === "active") return "bg-sageSoft text-sageDark";
  if (status === "blocked") return "bg-urgentSoft text-urgent";
  if (status === "invited") return "bg-brassSoft text-brass";
  return "bg-surface text-muted";
}

function contextData(s: ReturnType<typeof useOSStore>) {
  return {
    businessGroup: s.businessGroup,
    companyEntities: s.companyEntities,
    users: s.users,
    parties: s.parties,
    products: s.products,
    productVersions: s.productVersions,
    purchases: s.purchases,
    purchaseLines: s.purchaseLines,
    purchaseReturns: s.purchaseReturns,
    jobs: s.jobs,
    jobIssueSlips: s.jobIssueSlips,
    jobIssueLineItems: s.jobIssueLineItems,
    jobReceives: s.jobReceives,
    jobReceiveLines: s.jobReceiveLines,
    jobReceiveRecords: s.jobReceiveRecords,
    movements: s.movements,
    saleEntries: s.saleEntries,
    saleLines: s.saleLines,
    salesReturns: s.salesReturns,
    interactions: s.interactions,
    customerPassports: s.customerPassports,
    customerCarts: s.customerCarts,
    customerCartItems: s.customerCartItems,
    discountRequests: s.discountRequests,
    accounting: s.accounting,
    boards: s.boards,
    boardMessages: s.boardMessages,
    qcRecords: s.qcRecords,
    personProfiles: s.personProfiles,
    personDocuments: s.personDocuments,
    personCapabilities: s.personCapabilities,
    personAssignments: s.personAssignments,
    personPerformanceSnapshots: s.personPerformanceSnapshots,
    activity: s.activity,
  };
}

export function ProfilesWorkspace({ group }: { group?: DisplayGroup }) {
  const s = useOSStore();
  const activePersonId = s.personForUser(s.activeUser.id)?.id || null;
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<ProfilePassportFilter>(group || "all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [openWorkFilter, setOpenWorkFilter] = useState<OpenWorkFilter>("all");
  const [attentionFilter, setAttentionFilter] = useState<AttentionFilter>("all");
  const [personTypeFilter, setPersonTypeFilter] = useState<PersonTypeFilter>("all");
  const [showForm, setShowForm] = useState(false);
  const [formKind, setFormKind] = useState<"staff" | "contact">("contact");
  const [saveStatus, setSaveStatus] = useState("");
  const [staffForm, setStaffForm] = useState({ name: "", role: "warehouse", phone: "", email: "", entityId: s.activeEntityId });
  const [contactForm, setContactForm] = useState({ name: "", party_type: "karigar" as T.PartyType, phone: "", gstin: "", location: "", supplier_code: "", designer_code: "", default_payment_terms: "", capability: "", notes: "" });

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("type");
    if (value === "internal_user" || value === "external_worker" || value === "relationships") setPersonTypeFilter(value);
  }, []);

  const contexts = useMemo(() => {
    const data = contextData(s);
    return s.personProfiles
      .filter((person) => canSeeProfile(s.activeUser.role, activePersonId, person))
      .map((person) => getProfileOperationalContext({ data, personProfileId: person.id, viewerRole: s.activeUser.role, viewerPersonId: activePersonId }))
      .filter((context): context is NonNullable<typeof context> => Boolean(context));
  }, [s, activePersonId]);

  const locationOptions = useMemo(() => {
    const values = Array.from(new Set(contexts.map((context) => context.locationLabel).filter(Boolean))).sort();
    return [{ value: "all", label: "All locations" }, ...values.map((value) => ({ value, label: value }))];
  }, [contexts]);

  const filteredContexts = useMemo(() => {
    const clean = query.trim().toLowerCase();
    return contexts
      .filter((context) => !group || personDisplayGroup(context.person) === group)
      .filter((context) => {
        if (personTypeFilter === "all") return true;
        const type = normalizePersonProfileType(context.person);
        if (personTypeFilter === "relationships") return ["supplier", "customer", "other"].includes(type);
        return type === personTypeFilter;
      })
      .filter((context) => roleFilter === "all" || personDisplayGroup(context.person) === roleFilter)
      .filter((context) => statusFilter === "all" || context.person.status === statusFilter)
      .filter((context) => locationFilter === "all" || context.locationLabel === locationFilter)
      .filter((context) => openWorkFilter === "all" || (openWorkFilter === "open" ? context.currentWork.length > 0 : context.currentWork.length === 0))
      .filter((context) => attentionFilter === "all" || (attentionFilter === "needs_attention" ? context.ownerAttention.length > 0 : context.ownerAttention.length === 0))
      .filter((context) => !clean || context.searchText.includes(clean))
      .sort((a, b) => {
        if (a.ownerAttention.length !== b.ownerAttention.length) return b.ownerAttention.length - a.ownerAttention.length;
        if (a.currentWork.length !== b.currentWork.length) return b.currentWork.length - a.currentWork.length;
        return a.person.name.localeCompare(b.person.name);
      });
  }, [attentionFilter, contexts, group, locationFilter, openWorkFilter, personTypeFilter, query, roleFilter, statusFilter]);

  const saveProfile = () => {
    if (formKind === "staff") {
      const result = s.createUserProfile({
        name: staffForm.name,
        role: staffForm.role,
        phone: staffForm.phone,
        email: staffForm.email,
        default_company_entity_id: staffForm.entityId,
      });
      setSaveStatus(result ? `${result.name} added.` : "Add a name first.");
      if (result) setStaffForm({ name: "", role: "warehouse", phone: "", email: "", entityId: s.activeEntityId });
      return;
    }
    const result = s.createExternalParty(contactForm);
    setSaveStatus(result ? `${result.name} added.` : "Add a name first.");
    if (result) setContactForm({ name: "", party_type: "karigar", phone: "", gstin: "", location: "", supplier_code: "", designer_code: "", default_payment_terms: "", capability: "", notes: "" });
  };

  const addProfileForm = showForm && (
    <section className="rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {(["contact", "staff"] as const).map((kind) => (
            <button
              key={kind}
              onClick={() => setFormKind(kind)}
              className={(formKind === kind ? "bg-sage text-white" : "bg-white text-ink ring-1 ring-border") + " rounded-xl px-4 py-2 text-sm font-semibold"}
            >
              {kind === "staff" ? "Staff login" : "External contact"}
            </button>
          ))}
        </div>
        <QuickActionButton icon={Save} tone="success" onClick={saveProfile}>
          Save
        </QuickActionButton>
      </div>
      {formKind === "staff" ? (
        <div className="mt-4 grid gap-3 md:grid-cols-5">
          <input value={staffForm.name} onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })} placeholder="Name" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <select value={staffForm.role} onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })} className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border">
            {["owner", "admin", "manager", "purchase", "warehouse", "production_manager", "salesperson", "designer", "accounts", "viewer"].map((role) => (
              <option key={role} value={role}>{formatHumanLabel(role)}</option>
            ))}
          </select>
          <input value={staffForm.phone} onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })} placeholder="Phone" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <input value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} placeholder="Email" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <select value={staffForm.entityId} onChange={(e) => setStaffForm({ ...staffForm, entityId: e.target.value })} className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border">
            {s.companyEntities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
          </select>
        </div>
      ) : (
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <input value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} placeholder="Name" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <select value={contactForm.party_type} onChange={(e) => setContactForm({ ...contactForm, party_type: e.target.value as T.PartyType })} className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border">
            {["supplier", "manufacturer", "karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop", "customer", "other"].map((type) => (
              <option key={type} value={type}>{formatHumanLabel(type)}</option>
            ))}
          </select>
          <input value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} placeholder="Phone / WhatsApp" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <input value={contactForm.gstin} onChange={(e) => setContactForm({ ...contactForm, gstin: e.target.value })} placeholder="GSTIN, if any" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <input value={contactForm.location} onChange={(e) => setContactForm({ ...contactForm, location: e.target.value })} placeholder="Location" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <input value={contactForm.supplier_code} onChange={(e) => setContactForm({ ...contactForm, supplier_code: e.target.value })} placeholder="Supplier code, e.g. RJ" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <input value={contactForm.designer_code} onChange={(e) => setContactForm({ ...contactForm, designer_code: e.target.value })} placeholder="Designer code, e.g. AV" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <input value={contactForm.default_payment_terms} onChange={(e) => setContactForm({ ...contactForm, default_payment_terms: e.target.value })} placeholder="Default payment terms" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <input value={contactForm.capability} onChange={(e) => setContactForm({ ...contactForm, capability: e.target.value })} placeholder="Capability / work type" className="rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border" />
          <textarea value={contactForm.notes} onChange={(e) => setContactForm({ ...contactForm, notes: e.target.value })} placeholder="Notes" className="min-h-20 rounded-xl bg-sageSoft px-3 py-3 text-sm font-medium outline-none ring-1 ring-border md:col-span-3" />
        </div>
      )}
      {saveStatus && <p className="mt-3 rounded-xl bg-sageSoft px-3 py-2 text-sm font-semibold text-sageDark ring-1 ring-border">{saveStatus}</p>}
    </section>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-ink">Profiles</h1>
          <p className="mt-1 text-sm text-muted">People and businesses connected to Satvaseekr</p>
        </div>
        <button
          onClick={() => setShowForm((value) => !value)}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white transition hover:bg-sageDark"
        >
          <Plus size={17} /> Add profile
        </button>
      </div>

      <SoftCard>
        <div className="mb-3 flex flex-wrap gap-2" aria-label="Person type">
          {([
            ["all", "All people"],
            ["internal_user", "Internal users"],
            ["external_worker", "External workers"],
            ["relationships", "Suppliers & customers"],
          ] as Array<[PersonTypeFilter, string]>).map(([value, label]) => (
            <button key={value} type="button" onClick={() => setPersonTypeFilter(value)} className={`${personTypeFilter === value ? "bg-sage text-white" : "bg-card text-ink ring-1 ring-border/70"} min-h-9 rounded-xl px-3 text-sm font-semibold`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <label className="flex min-h-11 flex-1 items-center gap-3 rounded-xl bg-sageSoft px-3.5 ring-1 ring-border/70">
            <Search size={18} className="text-muted" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search people, roles, phone, location, capability, product code, job issue, invoice..."
              className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-muted/65"
            />
          </label>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5 lg:min-w-[720px]">
            <FilterDropdown label="Role" value={roleFilter} options={profileFilterOptions} onChange={setRoleFilter} />
            <FilterDropdown label="Status" value={statusFilter} options={statusFilterOptions} onChange={setStatusFilter} />
            <FilterDropdown label="Location" value={locationFilter} options={locationOptions} onChange={setLocationFilter} />
            <FilterDropdown label="Work" value={openWorkFilter} options={openWorkOptions} onChange={setOpenWorkFilter} />
            <FilterDropdown label="Attention" value={attentionFilter} options={attentionOptions} onChange={setAttentionFilter} />
          </div>
        </div>
      </SoftCard>

      {addProfileForm}

      {filteredContexts.length === 0 ? (
        <SoftCard>
          <div className="flex min-h-40 flex-col items-center justify-center text-center">
            <UserRound className="text-muted/45" size={34} />
            <p className="mt-3 text-lg font-semibold text-ink">No matching profiles</p>
            <p className="mt-1 text-sm text-muted">Try a different search or add the person/business first.</p>
          </div>
        </SoftCard>
      ) : (
        <section className="grid gap-3 lg:grid-cols-2">
          {filteredContexts.map((context) => {
            const displayGroup = personDisplayGroup(context.person);
            const roleLabel = displayGroup === "staff" ? context.roleLabel : groupLabels[displayGroup].slice(0, -1);
            const firstProduct = context.assignedProducts[0];
            const firstWork = context.currentWork[0];
            return (
              <article key={context.person.id} className="rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
                <div className="flex gap-3">
                  {context.person.photo_url ? (
                    <img src={context.person.photo_url} alt="" className="h-12 w-12 rounded-xl object-cover ring-1 ring-border" />
                  ) : (
                    <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-sageSoft text-base font-semibold text-sageDark ring-1 ring-border">
                      {context.person.name.slice(0, 1)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-base font-semibold text-ink">{context.person.name}</h2>
                        <p className="mt-0.5 text-sm text-muted">{roleLabel} · {context.profileCode}</p>
                        <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-sageDark">{formatHumanLabel(normalizePersonProfileType(context.person))}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(context.person.status)}`}>
                        {formatHumanLabel(context.person.status)}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                      <span>{context.contactLabel}</span>
                      <span className="inline-flex items-center gap-1"><MapPin size={13} /> {context.locationLabel}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 rounded-xl bg-surface/55 px-3 py-2.5 ring-1 ring-border/60">
                  <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Current responsibility</p>
                  <p className="mt-1 text-sm font-medium text-ink">{context.primaryResponsibility}</p>
                  {firstWork?.recordLabel && <p className="mt-1 text-xs text-muted">{firstWork.recordLabel}</p>}
                </div>

                {context.ownerAttention[0] && (
                  <div className="mt-3 flex gap-2 rounded-xl bg-brassSoft px-3 py-2 text-sm text-brass ring-1 ring-brass/20">
                    <AlertCircle size={16} className="mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold">{context.ownerAttention[0].label}</p>
                      <p className="text-xs text-brass/80">{context.ownerAttention[0].detail}</p>
                    </div>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
                  <div className="min-w-0 text-xs text-muted">
                    {firstProduct ? (
                      <Link href={firstProduct.href} className="hover:text-sageDark hover:underline">
                        {firstProduct.code} · {firstProduct.name}
                      </Link>
                    ) : (
                      <span>No linked Product Passport yet.</span>
                    )}
                  </div>
                  <Link href={`/profiles/${context.person.id}`} className="inline-flex min-h-9 items-center gap-2 rounded-xl bg-sage px-3 text-sm font-semibold text-white transition hover:bg-sageDark">
                    Open Person Passport <ArrowRight size={15} />
                  </Link>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
