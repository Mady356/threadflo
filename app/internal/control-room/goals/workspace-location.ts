import type { OriginKey } from "@/lib/observability/engineering-origin";

const goalId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const workspaceRoute = "/internal/control-room/goals";
export const goalHref = (id: string) => workspaceRoute + "?" + new URLSearchParams({ id });
export const intakeHref = (key: OriginKey) => workspaceRoute + "?" + new URLSearchParams({ originKind: key.kind, originId: key.id });

type Parameters = Pick<URLSearchParams, "getAll" | "has">;

function one(params: Parameters, name: string) {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : null;
}

// Each workspace screen, including its drafts and pending GETs, belongs to one URL.
export function workspaceLocation(params: Parameters): {
  href: string; id: string | null; origin: OriginKey | null; days: 1 | 7 | 30;
} {
  const id = one(params, "id");
  if (id && goalId.test(id)) return { href: goalHref(id), id, origin: null, days: 7 };
  const kind = one(params, "originKind");
  const originId = one(params, "originId");
  const window = one(params, "days");
  const days = window === "1" ? 1 : window === "30" ? 30 : 7;
  if (!params.has("id") && originId &&
      ((kind === "finding" && /^TF-[A-Z]?\d{2}$/.test(originId)) || (kind === "investigation" && /^ENG-\d{3}$/.test(originId)))) {
    const origin: OriginKey = { kind, id: originId };
    return { href: intakeHref(origin) + (days === 7 ? "" : "&days=" + days), id: null, origin, days };
  }
  return { href: workspaceRoute, id: null, origin: null, days: 7 };
}
