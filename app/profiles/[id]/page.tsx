"use client";

import { use, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { ActivityTimeline } from "@/components/os/ActivityTimeline";
import { ProfileIdentityCard } from "@/components/profiles/ProfileIdentityCard";
import {
  ProfileModule,
  ProfileModuleDivider,
  ProfileModuleNote,
  ProfileModuleRow,
  ProfileShell,
  ProfileToggle,
} from "@/components/profiles/ProfileShell";
import { formatHumanLabel } from "@/lib/os-format";
import { getPersonPassport } from "@/lib/person-passport";
import { useOSStore } from "@/lib/os-store";

function maskDocument(value?: string | null) {
  if (!value) return "Not on file";
  if (value.length <= 4) return value;
  return `${"•".repeat(Math.max(4, value.length - 4))}${value.slice(-4)}`;
}

export default function PersonPassportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const s = useOSStore();
  const [boardLinked, setBoardLinked] = useState(true);
  const [paymentAlerts, setPaymentAlerts] = useState(true);
  const viewerPersonId = s.personForUser(s.activeUser.id)?.id || null;

  const passport = getPersonPassport(
    {
      businessGroup: s.businessGroup,
      companyEntities: s.companyEntities,
      users: s.users,
      parties: s.parties,
      products: s.products,
      purchases: s.purchases,
      jobs: s.jobs,
      jobReceiveRecords: s.jobReceiveRecords,
      movements: s.movements,
      saleEntries: s.saleEntries,
      interactions: s.interactions,
      accounting: s.accounting,
      boards: s.boards,
      boardMessages: s.boardMessages,
      qcRecords: s.qcRecords,
      personProfiles: s.personProfiles,
      personDocuments: s.personDocuments,
      personCapabilities: s.personCapabilities,
      personAssignments: s.personAssignments,
      personPerformanceSnapshots: s.personPerformanceSnapshots,
    },
    id,
    s.activeUser.role,
    viewerPersonId
  );

  if (!passport) {
    return <p className="rounded-2xl bg-white p-4 font-black text-ink shadow-satva">Person not found.</p>;
  }

  const { person, linkedParty, entity } = passport;
  const board = linkedParty ? s.boards.find((item) => item.external_party_id === linkedParty.id) : null;
  const visibleActivity = s.activity
    .filter((item) => item.actor_user_id === person.linked_user_id || item.entity_id === person.linked_external_party_id)
    .slice(0, 6);
  const subtitle = [formatHumanLabel(person.role_label), entity?.name || linkedParty?.location].filter(Boolean).join(" · ");

  return (
    <div>
      <Link href="/profiles" className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-ink/50 transition hover:text-ink">
        <ArrowLeft size={16} /> People
      </Link>

      <ProfileShell>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,280px)_1fr] lg:gap-8">
          <ProfileIdentityCard
            name={person.name}
            subtitle={subtitle}
            photoUrl={person.photo_url}
            joinedDate={person.joined_or_added_date}
            entityName={s.businessGroup.name}
            status={person.status}
            badges={[formatHumanLabel(person.access_level)]}
            printHref={`/print/person-id/${person.id}`}
          />

          <div className="space-y-3">
            <ProfileModule>
              <ProfileModuleRow label="Account">
                <span className="truncate">{person.phone || linkedParty?.phone || "No phone"}</span>
              </ProfileModuleRow>
              {person.linked_user_id && (
                <>
                  <ProfileModuleDivider />
                  <ProfileModuleRow label="Login">
                    <span className="truncate">{s.users.find((u) => u.id === person.linked_user_id)?.email || "Staff account"}</span>
                  </ProfileModuleRow>
                </>
              )}
              {linkedParty?.gstin && (
                <>
                  <ProfileModuleDivider />
                  <ProfileModuleRow label="GSTIN">
                    <span>{linkedParty.gstin}</span>
                  </ProfileModuleRow>
                </>
              )}
            </ProfileModule>

            {board && (
              <ProfileToggle
                checked={boardLinked}
                onChange={setBoardLinked}
                label="Message board"
                status={boardLinked ? `Linked to ${board.board_name}` : "Not linked"}
                note="Internal board memory stays in Satvaseekr. WhatsApp stays external — this only tracks linked messages and photos inside the OS."
              />
            )}

            {passport.sections.showPayments && (
              <ProfileToggle
                checked={paymentAlerts}
                onChange={setPaymentAlerts}
                label="Payment alerts"
                status={
                  passport.payments.outstanding > 0
                    ? `Rs ${Math.round(passport.payments.outstanding).toLocaleString("en-IN")} outstanding`
                    : "All clear"
                }
                note="Owner and accounts see settlement reminders when job receive, purchase, or inter-entity pricing is pending review."
              />
            )}

            {passport.sections.showCurrentWork && passport.currentWork.length > 0 && (
              <ProfileModule>
                <ProfileModuleRow label="Current work">
                  <span>{passport.currentWork.length} active</span>
                </ProfileModuleRow>
                <ProfileModuleDivider />
                <div className="divide-y divide-white/[0.06]">
                  {passport.currentWork.slice(0, 5).map((item) => {
                    const content = (
                      <>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-white/85">{item.label}</p>
                          <p className="truncate text-xs text-white/40">{item.detail}</p>
                        </div>
                        {item.href && <ChevronRight size={16} className="shrink-0 text-white/25" />}
                      </>
                    );
                    return item.href ? (
                      <Link key={item.id} href={item.href} className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-white/[0.03]">
                        {content}
                      </Link>
                    ) : (
                      <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        {content}
                      </div>
                    );
                  })}
                </div>
              </ProfileModule>
            )}

            {passport.sections.showPerformance && (
              <ProfileModule>
                <ProfileModuleRow label="Performance">
                  <span>{passport.performance.length} metrics</span>
                </ProfileModuleRow>
                <ProfileModuleDivider />
                <div className="grid grid-cols-2 gap-px bg-white/[0.06] sm:grid-cols-3">
                  {passport.performance.map((metric) => (
                    <div key={metric.label} className="bg-[#23232b] px-4 py-3">
                      <p className="text-lg font-bold text-white">{metric.value}</p>
                      <p className="text-[11px] text-white/40">{metric.label}</p>
                    </div>
                  ))}
                </div>
              </ProfileModule>
            )}

            {passport.sections.showDocuments && passport.documents.length > 0 && (
              <ProfileModule>
                <ProfileModuleRow label="Documents">
                  <span>{passport.documents.length} on file</span>
                </ProfileModuleRow>
                <ProfileModuleDivider />
                <div className="divide-y divide-white/[0.06]">
                  {passport.documents.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <p className="text-sm font-medium text-white/85">{formatHumanLabel(doc.document_type)}</p>
                        <p className="text-xs text-white/40">{maskDocument(doc.document_number)}</p>
                      </div>
                      <span className={`text-[10px] font-bold uppercase ${doc.verified ? "text-leaf" : "text-watch"}`}>
                        {doc.verified ? "Verified" : "Review"}
                      </span>
                    </div>
                  ))}
                </div>
              </ProfileModule>
            )}

            {!!passport.capabilities.length && (
              <ProfileModule>
                <ProfileModuleRow label="Capabilities" />
                <ProfileModuleDivider />
                <div className="flex flex-wrap gap-2 px-4 pb-4">
                  {passport.capabilities.map((cap) => (
                    <span key={cap.id} className="rounded-full bg-white/[0.07] px-3 py-1.5 text-xs font-semibold text-white/70">
                      {cap.capability_name}
                    </span>
                  ))}
                </div>
                {person.payment_terms && <ProfileModuleNote>{person.payment_terms}</ProfileModuleNote>}
              </ProfileModule>
            )}

            {passport.sections.showLinkedProducts && passport.linkedProducts.length > 0 && (
              <ProfileModule>
                <ProfileModuleRow label="Linked products">
                  <Link href={`/products/${passport.linkedProducts[0]?.id}`} className="text-peacock hover:underline">
                    View passport
                  </Link>
                </ProfileModuleRow>
                <ProfileModuleDivider />
                <ProfileModuleNote>
                  {passport.linkedProducts.slice(0, 3).map((p) => p.title).join(" · ")}
                  {passport.linkedProducts.length > 3 ? ` and ${passport.linkedProducts.length - 3} more` : ""}
                </ProfileModuleNote>
              </ProfileModule>
            )}

            <ProfileModule>
              <ProfileModuleRow label="Recent activity">
                <span>{visibleActivity.length || s.activity.length} events</span>
              </ProfileModuleRow>
              <ProfileModuleDivider />
              <div className="px-2 pb-3 pt-1">
                <ActivityTimeline items={visibleActivity.length ? visibleActivity : s.activity.slice(0, 4)} dark />
              </div>
            </ProfileModule>
          </div>
        </div>
      </ProfileShell>

      {person.notes && (
        <p className="mt-4 rounded-2xl bg-mist px-4 py-3 text-sm text-ink/60">{person.notes}</p>
      )}
    </div>
  );
}
