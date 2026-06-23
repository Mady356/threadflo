import { getRoleNavigation } from "@/lib/roleNavigation";
import type { PersonaRole } from "@/lib/persona-types";

/** Legacy ERP modules — internal/admin only */
export const INTERNAL_ONLY_ROUTE_PREFIXES = [
  "/purchase",
  "/production",
  "/accounting",
  "/inventory",
  "/inward",
  "/orders",
  "/messages",
  "/boards",
  "/legacy",
  "/insights",
  "/discover",
  "/vocabulary",
  "/exports",
  "/retail",
  "/jobwork",
  "/sell",
  "/finance",
  "/onboarding",
  "/add",
];

/** Routes always allowed (passports, print) */
const SHARED_ROUTE_PREFIXES = ["/products", "/profiles", "/print"];

export function getAllowedRoutePrefixes(role: PersonaRole): string[] {
  const nav = getRoleNavigation(role).map((item) => item.href);
  const extras: string[] = ["/", "/my-work", "/materials", "/rates"];

  if (["owner", "admin"].includes(role)) {
    extras.push("/settings", "/settings/phase-readiness", "/add");
  }

  return Array.from(new Set([...nav, ...SHARED_ROUTE_PREFIXES, ...extras]));
}

export function canAccessRoute(role: PersonaRole, pathname: string, isInternalMode = false): boolean {
  if (pathname === "/") return true;

  if (isInternalMode) return true;
  if (["owner", "admin"].includes(role)) return true;

  const first = `/${pathname.split("/").filter(Boolean)[0] || ""}`;

  if (INTERNAL_ONLY_ROUTE_PREFIXES.some((prefix) => first === prefix || pathname.startsWith(`${prefix}/`))) {
    return false;
  }

  const allowed = getAllowedRoutePrefixes(role);
  return allowed.some((prefix) => first === prefix || pathname.startsWith(`${prefix}/`));
}
