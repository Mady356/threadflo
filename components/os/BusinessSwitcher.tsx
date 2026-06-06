"use client";

import { ChevronDown } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { formatHumanLabel } from "@/lib/os-format";

export function BusinessSwitcher() {
  const s = useOSStore();
  const user = s.activeUser;
  const entity = s.companyEntities.find((e) => e.id === s.activeEntityId) || s.companyEntities[0];
  return (
    <div className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2 shadow-sm ring-1 ring-ink/10">
      <div className="min-w-0">
        <p className="truncate text-sm font-black text-ink">{s.businessGroup.name}</p>
        <p className="truncate text-xs font-semibold text-ink/50">{formatHumanLabel(user?.role)} · {entity?.name}</p>
      </div>
      {s.companyEntities.length > 1 && <select value={s.activeEntityId} onChange={(e) => s.setActiveEntityId(e.target.value)} className="w-6 appearance-none bg-transparent text-transparent outline-none"><option value={entity?.id}>{entity?.name}</option>{s.companyEntities.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
      <ChevronDown size={16} className="text-seekr" />
    </div>
  );
}
