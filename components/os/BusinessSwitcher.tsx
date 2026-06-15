"use client";

import { useOSStore } from "@/lib/os-store";
import { formatHumanLabel } from "@/lib/os-format";

export function BusinessSwitcher() {
  const s = useOSStore();
  const user = s.activeUser;
  const entity = s.companyEntities.find((e) => e.id === s.activeEntityId) || s.companyEntities[0];
  const allowedEntityIds = new Set(s.entityAccess.filter((access) => access.user_id === user.id).map((access) => access.company_entity_id));
  const visibleEntities = s.companyEntities.filter((item) => allowedEntityIds.has(item.id));

  return (
    <div className="flex max-w-[520px] items-center gap-2 rounded-2xl bg-white px-3 py-2 shadow-sm ring-1 ring-ink/10">
      <div className="hidden min-w-0 pr-1 md:block">
        <p className="truncate text-xs font-black text-ink">{s.businessGroup.name}</p>
        <p className="truncate text-[11px] font-semibold text-ink/50">{formatHumanLabel(user.role)} · {entity?.name}</p>
      </div>
      <label className="sr-only" htmlFor="profile-switcher">Switch profile</label>
      <select
        id="profile-switcher"
        value={s.activeUserId}
        onChange={(event) => s.switchActiveUser(event.target.value)}
        className="max-w-[155px] rounded-xl bg-mist px-2 py-1.5 text-xs font-black text-ink outline-none md:max-w-[190px]"
      >
        {s.users.map((item) => (
          <option key={item.id} value={item.id}>{item.name} · {formatHumanLabel(item.role)}</option>
        ))}
      </select>
      {visibleEntities.length > 1 && (
        <>
          <label className="sr-only" htmlFor="entity-switcher">Switch entity</label>
          <select
            id="entity-switcher"
            value={s.activeEntityId}
            onChange={(event) => s.setActiveEntityId(event.target.value)}
            className="hidden rounded-xl bg-paper px-2 py-1.5 text-xs font-bold text-ink/70 outline-none lg:block"
          >
            {visibleEntities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </>
      )}
    </div>
  );
}
