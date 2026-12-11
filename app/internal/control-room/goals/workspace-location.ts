import type { OriginKey } from "@/lib/observability/engineering-origin";

const goalId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const componentId = /^(module|workflow|step|entity|model|capability|integration|infra):[a-z0-9][a-z0-9._-]{1,60}$/;
export const workspaceRoute = "/internal/control-room/goals";
const context = (component?: string | null) => component && componentId.test(component) ? { component } : undefined;
export const goalHref = (id: string, component?: string | null) => workspaceRoute + "?" + new URLSearchParams({ id, ...context(component) });
export const intakeHref = (key: OriginKey, component?: string | null) =>
  workspaceRoute + "?" + new URLSearchParams({ originKind: key.kind, originId: key.id, ...context(component) });
export const newGoalHref = (component?: string | null) => context(component)
  ? workspaceRoute + "?" + new URLSearchParams({ component: component! }) : workspaceRoute;

type Parameters = Pick<URLSearchParams, "getAll" | "has">;

function one(params: Parameters, name: string) {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : null;
}

// Each workspace screen, including its drafts and pending GETs, belongs to one URL.
export function workspaceLocation(params: Parameters): {
  href: string; id: string | null; origin: OriginKey | null; days: 1 | 7 | 30; component: string | null;
} {
  const id = one(params, "id");
  const component = context(one(params, "component"))?.component ?? null;
  if (id && goalId.test(id)) return { href: goalHref(id, component), id, origin: null, days: 7, component };
  const kind = one(params, "originKind");
  const originId = one(params, "originId");
  const window = one(params, "days");
  const days = window === "1" ? 1 : window === "30" ? 30 : 7;
  if (!params.has("id") && originId &&
      ((kind === "finding" && /^TF-[A-Z]?\d{2}$/.test(originId)) || (kind === "investigation" && /^ENG-\d{3}$/.test(originId)))) {
    const origin: OriginKey = { kind, id: originId };
    return { href: intakeHref(origin, component) + (days === 7 ? "" : "&days=" + days), id: null, origin, days, component };
  }
  return { href: newGoalHref(component), id: null, origin: null, days: 7, component };
}
