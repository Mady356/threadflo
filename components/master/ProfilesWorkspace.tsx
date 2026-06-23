"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, BriefcaseBusiness, Clock3, PackageCheck, Plus, ReceiptText, Save, Search, UsersRound } from "lucide-react";
import { PerformancePersonCard } from "@/components/profiles/PerformancePersonCard";
import { ProfileMiniCard } from "@/components/profiles/ProfileIdentityCard";
import { ProfileShell } from "@/components/profiles/ProfileShell";
import { FilterDropdown } from "@/components/os/FilterDropdown";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { formatHumanLabel } from "@/lib/os-format";
import { isMakerRole } from "@/lib/persona";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";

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

const groupOrder: DisplayGroup[] = [
  "suppliers",
  "manufacturers",
  "karigars",
  "tailors",
  "dyers",
  "finishers",
  "staff",
  "customers",
];

const passportFilterLabels: Record<ProfilePassportFilter, string> = {
  all: "All Profiles",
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

function personDisplayGroup(person: T.PersonProfile): DisplayGroup {
  const partyType = person.metadata?.party_type || person.metadata?.external_party_type;
  if (partyType === "supplier") return "suppliers";
  if (partyType === "manufacturer") return "manufacturers";
  if (partyType === "karigar" || person.role_label === "karigar") return "karigars";
  if (partyType === "tailor" || person.role_label === "tailor") return "tailors";
  if (partyType === "dyer" || person.role_label === "dyer") return "dyers";
  if (partyType === "finisher" || person.role_label === "finisher") return "finishers";
  if (partyType === "customer" || person.role_label === "customer") return "customers";
  if (person.linked_user_id) return "staff";
  return "customers";
}

function canSeeProfile(viewerRole: string, activePersonId: string | null, profile: T.PersonProfile) {
  if (["owner", "admin", "accounts"].includes(viewerRole)) return true;
  if (activePersonId && profile.id === activePersonId) return true;
  if (viewerRole === "warehouse") return ["warehouse", "production_partner", "supplier_manufacturer"].includes(profile.role_category);
  if (["designer", "production_manager"].includes(viewerRole)) return ["production_partner", "warehouse", "supplier_manufacturer", "owner"].includes(profile.role_category);
  if (viewerRole === "salesperson") return profile.role_category === "salesperson";
  if (isMakerRole(viewerRole)) return profile.id === activePersonId;
  return profile.role_category === "viewer";
}

function activeJob(job: T.ProductionJob) {
  return !["completed", "cancelled"].includes(job.status);
}

function roleTone(roleCategory: T.PersonRoleCategory) {
  if (roleCategory === "production_partner") return "text-brass";
  if (roleCategory === "supplier_manufacturer") return "text-muted";
  if (roleCategory === "salesperson") return "text-sageDark";
  if (roleCategory === "accounts") return "text-urgent";
  return "text-ink/45";
}

export function ProfilesWorkspace({ group }: { group?: DisplayGroup }) {
  const s = useOSStore();
  const activePersonId = s.personForUser(s.activeUser.id)?.id || null;
  const activePerson = activePersonId ? s.personProfiles.find((p) => p.id === activePersonId) : null;
  const [query, setQuery] = useState("");
  const [passportFilter, setPassportFilter] = useState<ProfilePassportFilter>("all");
  const [showForm, setShowForm] = useState(false);
  const [formKind, setFormKind] = useState<"staff" | "contact">("contact");
  const [saveStatus, setSaveStatus] = useState("");
  const [staffForm, setStaffForm] = useState({ name: "", role: "warehouse", phone: "", email: "", entityId: s.activeEntityId });
  const [contactForm, setContactForm] = useState({ name: "", party_type: "karigar" as T.PartyType, phone: "", gstin: "", location: "", supplier_code: "", designer_code: "", default_payment_terms: "", capability: "", notes: "" });

  const visibleProfiles = useMemo(() => {
    const clean = query.trim().toLowerCase();
    return s.personProfiles.filter((person) => {
      if (!canSeeProfile(s.activeUser.role, activePersonId, person)) return false;
      if (group && personDisplayGroup(person) !== group) return false;
      if (!clean) return true;
      const capabilities = s.personCapabilities.filter((cap) => cap.person_profile_id === person.id);
      return [
        person.name,
        person.phone,
        person.role_label,
        person.notes,
        person.access_level,
        ...capabilities.flatMap((cap) => [cap.capability_type, cap.capability_name, cap.notes]),
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(clean));
    });
  }, [s.personProfiles, s.personCapabilities, s.activeUser.role, activePersonId, query, group]);

  const profileState = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return visibleProfiles.map((person) => {
      const displayGroup = personDisplayGroup(person);
      const linkedParty = person.linked_external_party_id
        ? s.parties.find((party) => party.id === person.linked_external_party_id) || null
        : null;
      const linkedUser = person.linked_user_id
        ? s.users.find((user) => user.id === person.linked_user_id) || null
        : null;
      const entity = person.entity_id
        ? s.companyEntities.find((item) => item.id === person.entity_id) || null
        : null;
      const assignedJobs = linkedParty
        ? s.jobs.filter((job) => job.assigned_party_id === linkedParty.id)
        : linkedUser
          ? s.jobs.filter((job) => job.created_by === linkedUser.id)
          : [];
      const currentJobs = assignedJobs.filter(activeJob);
      const overdueJobs = currentJobs.filter((job) => Boolean(job.due_date && job.due_date < today));
      const completedJobs = assignedJobs.filter((job) => job.status === "completed");
      const purchaseEntries = linkedParty
        ? s.purchases.filter((purchase) => purchase.supplier_id === linkedParty.id)
        : linkedUser
          ? s.purchases.filter((purchase) => purchase.created_by === linkedUser.id)
          : [];
      const purchaseReturns = linkedParty
        ? s.purchaseReturns.filter((ret) => ret.supplier_id === linkedParty.id)
        : [];
      const saleEntries = linkedParty
        ? s.saleEntries.filter((sale) => sale.customer_id === linkedParty.id)
        : linkedUser
          ? s.saleEntries.filter((sale) => sale.salesperson_id === linkedUser.id)
          : [];
      const customerInteractions = linkedParty
        ? s.interactions.filter((interaction) => interaction.customer_id === linkedParty.id)
        : linkedUser
          ? s.interactions.filter((interaction) => interaction.salesperson_id === linkedUser.id)
          : [];
      const productIdsFromJobs = new Set(assignedJobs.map((job) => job.product_id));
      const linkedProducts = linkedParty
        ? s.products.filter((product) => product.supplier_id === linkedParty.id || productIdsFromJobs.has(product.id))
        : s.products.filter((product) => productIdsFromJobs.has(product.id));
      const relatedQcIssues = s.qcRecords.filter((qc) => productIdsFromJobs.has(qc.product_id) && qc.resolution_status !== "resolved");
      const capabilities = s.personCapabilities.filter((cap) => cap.person_profile_id === person.id);
      const documents = s.personDocuments.filter((doc) => doc.person_profile_id === person.id);
      const activityCount = s.activity.filter((activity) => activity.actor_user_id === person.linked_user_id || activity.entity_id === person.linked_external_party_id).length;
      const hasReview = overdueJobs.length > 0 || relatedQcIssues.length > 0 || documents.some((doc) => !doc.verified);
      return {
        person,
        displayGroup,
        linkedParty,
        linkedUser,
        entity,
        currentJobs,
        overdueJobs,
        completedJobs,
        purchaseEntries,
        purchaseReturns,
        saleEntries,
        customerInteractions,
        linkedProducts,
        relatedQcIssues,
        capabilities,
        documents,
        activityCount,
        hasReview,
      };
    });
  }, [s, visibleProfiles]);

  const passportProfiles = useMemo(() => {
    return profileState
      .filter((item) => {
        if (passportFilter === "all") return true;
        return item.displayGroup === passportFilter;
      })
      .sort((a, b) => {
        if (a.hasReview !== b.hasReview) return a.hasReview ? -1 : 1;
        if (a.currentJobs.length !== b.currentJobs.length) return b.currentJobs.length - a.currentJobs.length;
        return a.person.name.localeCompare(b.person.name);
      });
  }, [passportFilter, profileState]);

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
    <section className="rounded-2xl bg-card p-3 shadow-canopy ring-1 ring-border/70">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {(["contact", "staff"] as const).map((kind) => (
            <button
              key={kind}
              onClick={() => setFormKind(kind)}
              className={(formKind === kind ? "bg-sage text-white" : "bg-sageSoft text-ink ring-1 ring-border") + " rounded-full px-4 py-2 text-sm font-semibold"}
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
            {["owner", "admin", "warehouse", "designer", "salesperson", "accounts", "production_manager", "viewer"].map((role) => (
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
            {["supplier", "manufacturer", "karigar", "tailor", "dyer", "finisher", "customer", "other"].map((type) => (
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

  if (!group) {
    return (
      <div className="space-y-5">
        <SoftCard>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <label className="flex min-h-11 flex-1 items-center gap-3 rounded-xl bg-sageSoft px-3.5 ring-1 ring-border/70">
              <Search size={18} className="text-ink/40" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search people, roles, phone, capability..."
                className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-ink/35"
              />
            </label>
            <button
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-sage px-4 text-sm font-medium text-white"
            >
              <Plus size={18} />
              Add profile
            </button>
          </div>

          <div className="mt-4 max-w-sm">
            <FilterDropdown
              label="View"
              value={passportFilter}
              options={profileFilterOptions}
              onChange={setPassportFilter}
            />
          </div>
        </SoftCard>

        {addProfileForm}

        {passportProfiles.length === 0 ? (
          <SoftCard>
            <div className="flex min-h-40 flex-col items-center justify-center text-center">
              <UsersRound className="text-ink/25" size={34} />
              <p className="mt-3 text-lg font-semibold text-ink">No matching profiles</p>
              <button onClick={() => setShowForm(true)} className="mt-4 inline-flex min-h-10 items-center rounded-full bg-sage px-4 text-sm font-medium text-white">
                Add first profile
              </button>
            </div>
          </SoftCard>
        ) : (
          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {passportProfiles.map((item) => {
              const roleLabel = item.displayGroup === "staff" ? formatHumanLabel(item.person.role_label) : groupLabels[item.displayGroup].slice(0, -1);
              const primaryLocation = item.entity?.name || item.linkedParty?.location || s.businessGroup.name;
              const contact = item.person.phone || item.linkedParty?.phone || item.linkedUser?.phone || "Phone pending";
              const capabilityText = item.capabilities.slice(0, 2).map((cap) => cap.capability_name).join(" · ");
              const metrics =
                item.displayGroup === "suppliers" || item.displayGroup === "manufacturers"
                  ? [
                      ["Purchases", item.purchaseEntries.length],
                      ["Products", item.linkedProducts.length],
                      ["Returns", item.purchaseReturns.length],
                    ]
                  : ["karigars", "tailors", "dyers", "finishers"].includes(item.displayGroup)
                    ? [
                        ["Active", item.currentJobs.length],
                        ["Overdue", item.overdueJobs.length],
                        ["Done", item.completedJobs.length],
                      ]
                    : item.displayGroup === "customers"
                      ? [
                          ["Sales", item.saleEntries.length],
                          ["Feedback", item.customerInteractions.length],
                          ["Activity", item.activityCount],
                        ]
                      : [
                          ["Work", item.currentJobs.length],
                          ["Activity", item.activityCount],
                          ["Docs", item.documents.length],
                        ];
              return (
                <Link
                  key={item.person.id}
                  href={`/profiles/${item.person.id}`}
                  className="group overflow-hidden rounded-2xl bg-card shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/15"
                >
                  <div className="flex items-start gap-3 p-3">
                    {item.person.photo_url ? (
                      <img src={item.person.photo_url} alt="" className="h-14 w-14 rounded-2xl object-cover ring-1 ring-border" />
                    ) : (
                      <div className="grid h-14 w-14 place-items-center rounded-2xl bg-sageSoft text-xl font-semibold text-sageDark ring-1 ring-border">
                        {item.person.name.slice(0, 1)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="truncate text-lg font-semibold text-ink">{item.person.name}</h2>
                          <p className={`mt-1 text-sm font-semibold ${roleTone(item.person.role_category)}`}>{roleLabel}</p>
                        </div>
                        <ArrowRight className="mt-1 shrink-0 text-ink/25 transition group-hover:translate-x-1 group-hover:text-ink" size={20} />
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <StatusBadge value={item.hasReview ? "needs_review" : item.person.status} />
                        {item.currentJobs.length > 0 && <StatusBadge value="in_work" />}
                      </div>
                    </div>
                  </div>

                    <div className="space-y-3 px-3 pb-3">
                    <div className="grid grid-cols-1 gap-2 text-sm font-medium text-ink/60">
                      <span className="rounded-xl bg-sageSoft px-3 py-1.5 ring-1 ring-border/70">{contact}</span>
                      <span className="rounded-xl bg-sageSoft px-3 py-1.5 ring-1 ring-border/70">{primaryLocation}</span>
                      {capabilityText && <span className="rounded-xl bg-sageSoft px-3 py-1.5 ring-1 ring-border/70">{capabilityText}</span>}
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      {metrics.map(([label, value], index) => {
                        const Icon = index === 0 ? BriefcaseBusiness : index === 1 ? PackageCheck : ReceiptText;
                        return (
                          <div key={label} className="rounded-xl bg-surface/55 p-2.5 text-center ring-1 ring-border/70">
                            <Icon className={index === 0 ? "mx-auto text-muted" : index === 1 ? "mx-auto text-sageDark" : "mx-auto text-brass"} size={18} />
                            <p className="mt-1 text-base font-semibold text-ink">{value}</p>
                            <p className="text-[11px] font-medium uppercase text-ink/40">{label}</p>
                          </div>
                        );
                      })}
                    </div>

                    {(item.overdueJobs.length > 0 || item.relatedQcIssues.length > 0) && (
                      <div className="flex items-center gap-2 rounded-xl bg-urgent px-3 py-2 text-xs font-semibold text-white">
                        <Clock3 size={15} />
                        {item.overdueJobs.length + item.relatedQcIssues.length} needs attention
                      </div>
                    )}
                  </div>
                </Link>
              );
            })}
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-end gap-4">
        <QuickActionButton icon={Plus} onClick={() => setShowForm((v) => !v)}>
          Add person
        </QuickActionButton>
      </div>

      <ProfileShell>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex min-h-11 flex-1 max-w-md items-center gap-3 rounded-xl bg-sageSoft px-4 ring-1 ring-border">
            <Search size={17} className="text-ink/35" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, role, phone..."
              className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink/30"
            />
          </label>
          {activePerson && (
            <p className="text-xs font-medium text-ink/45">
              {activePerson.name} · {formatHumanLabel(s.activeUser.role)}
            </p>
          )}
        </div>
      </ProfileShell>

      {addProfileForm}

      <div className="space-y-6">
        {(group ? [group] : groupOrder).map((displayGroup) => {
          const people = visibleProfiles.filter((profile) => personDisplayGroup(profile) === displayGroup);
          if (!people.length) return <section key={displayGroup} className="rounded-2xl bg-card p-5 shadow-canopy ring-1 ring-border"><p className="font-semibold text-ink">No {groupLabels[displayGroup].toLowerCase()} yet.</p></section>;
          const showPerformance = ["owner", "admin"].includes(s.activeUser.role);
          return (
            <section key={displayGroup}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-ink/40">{groupLabels[displayGroup]}</h2>
                {showPerformance && (
                  <button
                    onClick={() => {
                      setShowForm(true);
                      setFormKind(displayGroup === "staff" ? "staff" : "contact");
                      const partyType =
                        displayGroup === "suppliers" ? "supplier"
                        : displayGroup === "manufacturers" ? "manufacturer"
                        : displayGroup === "karigars" ? "karigar"
                        : displayGroup === "tailors" ? "tailor"
                        : displayGroup === "dyers" ? "dyer"
                        : displayGroup === "finishers" ? "finisher"
                        : displayGroup === "customers" ? "customer"
                        : "karigar";
                      if (displayGroup !== "staff") setContactForm((current) => ({ ...current, party_type: partyType }));
                    }}
                    className="text-xs font-semibold text-sageDark hover:underline"
                  >
                    Add
                  </button>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {people.map((person) => {
                  const snapshot = s.personPerformanceSnapshots.find((item) => item.person_profile_id === person.id);
                  if (showPerformance) {
                    return (
                      <PerformancePersonCard
                        key={person.id}
                        person={person}
                        snapshot={snapshot}
                        href={`/profiles/${person.id}`}
                      />
                    );
                  }
                  const entity = person.entity_id
                    ? s.companyEntities.find((item) => item.id === person.entity_id)?.name
                    : person.linked_external_party_id
                      ? s.parties.find((item) => item.id === person.linked_external_party_id)?.location
                      : null;
                  return (
                    <ProfileMiniCard
                      key={person.id}
                      name={person.name}
                      subtitle={[formatHumanLabel(person.role_label), entity].filter(Boolean).join(" · ")}
                      photoUrl={person.photo_url}
                      href={`/profiles/${person.id}`}
                      metric={formatHumanLabel(person.status)}
                    />
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
