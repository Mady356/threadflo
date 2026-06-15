"use client";

import { useParams } from "next/navigation";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

export default function PrintPersonIdPage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const person = s.personProfiles.find((profile) => profile.id === id)
    || s.personProfiles.find((profile) => `person-${profile.linked_external_party_id}` === id)
    || s.personProfiles.find((profile) => `person-${profile.linked_user_id}` === id)
    || s.personProfiles[0];
  const entity = person?.entity_id ? s.companyEntities.find((item) => item.id === person.entity_id) : null;
  const party = person?.linked_external_party_id ? s.parties.find((item) => item.id === person.linked_external_party_id) : null;
  if (!person) return <p>Person not found</p>;

  return (
    <main className="mx-auto max-w-3xl bg-white p-8 text-black print:p-0">
      <section className="border-2 border-black p-6">
        <div className="flex items-start justify-between gap-6 border-b-2 border-black pb-4">
          <div>
            <p className="text-xs font-black uppercase tracking-wide">Satvaseekr Digital Role ID</p>
            <h1 className="mt-2 text-3xl font-black">{person.name}</h1>
            <p className="mt-1 text-base font-bold">{formatHumanLabel(person.role_label)}</p>
          </div>
          <img src={person.photo_url || ""} alt="" className="h-28 w-28 border border-black object-cover" />
        </div>

        <div className="mt-5 grid grid-cols-[1fr_130px] gap-5">
          <div className="grid gap-3 text-sm">
            <Info label="Business" value={s.businessGroup.name} />
            <Info label="Entity / Store" value={entity?.name || party?.location || "External profile"} />
            <Info label="Role Category" value={formatHumanLabel(person.role_category)} />
            <Info label="Phone" value={person.phone || "Not saved"} />
            <Info label="Access Level" value={formatHumanLabel(person.access_level)} />
            <Info label="Status" value={formatHumanLabel(person.status)} />
          </div>
          <div>
            <div className="grid h-32 w-32 grid-cols-5 grid-rows-5 gap-1 border-2 border-black p-2">
              {Array.from({ length: 25 }).map((_, index) => <div key={index} className={(index % 2 === 0 || [1, 5, 19, 23].includes(index)) ? "bg-black" : "bg-white"} />)}
            </div>
            <p className="mt-2 text-center text-[10px] font-black uppercase">QR Placeholder</p>
          </div>
        </div>

        <div className="mt-8 grid grid-cols-2 gap-8 text-sm">
          <div className="border-t border-black pt-2">Authorized by</div>
          <div className="border-t border-black pt-2">Holder signature</div>
        </div>
      </section>
    </main>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="border border-black/40 p-2"><p className="text-[10px] font-black uppercase">{label}</p><p className="mt-1 font-bold">{value}</p></div>;
}
