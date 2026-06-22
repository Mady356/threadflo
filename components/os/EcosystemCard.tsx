import { Phone } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";
import type * as T from "@/lib/os-types";

export function EcosystemCard({ party, onClick }: { party: T.ExternalParty; onClick?: () => void }) {
  return <button onClick={onClick} className="rounded-[24px] bg-white p-4 text-left shadow-canopy ring-1 ring-border"><div className="flex items-start justify-between gap-3"><div><p className="text-lg font-black text-ink">{party.name}</p><p className="mt-1 text-sm text-ink/55">{party.location || "Location pending"}</p></div><StatusBadge value={party.party_type}/></div><div className="mt-4 flex items-center gap-2 text-sm font-bold text-ink/60"><Phone size={15}/>{party.phone || "No phone"}</div><p className="mt-3 line-clamp-2 text-sm text-ink/55">{party.notes || "Add notes, capabilities, and linked work."}</p></button>;
}
