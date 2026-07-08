import { getRoleNavigation } from "@/lib/roleNavigation";
import type { PersonaRole } from "@/lib/persona-types";

/** Legacy ERP modules not shown in the simplified three-experience navigation. */
export const INTERNAL_ONLY_ROUTE_PREFIXES = [
  "/accounting",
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
const SHARED_ROUTE_PREFIXES = ["/products", "/profiles", "/print", "/scan"];

const WORKER_OPERATIONAL_ROUTE_PREFIXES = [
  "/my-work",
  "/master",
  "/purchase",
  "/production",
  "/inventory",
  "/profiles",
  "/products",
  "/scan",
  "/settings",
];

const SALESPERSON_ROUTE_PREFIXES = [
  "/sales",
  "/products",
  "/customers",
  "/scan",
  "/print",
];

export function getAllowedRoutePrefixes(role: PersonaRole): string[] {
  const nav = getRoleNavigation(role).map((item) => item.href);
  const extras: string[] = ["/"];

  if (["owner", "admin"].includes(role)) {
    extras.push("/purchase", "/production", "/sales", "/master", "/inventory", "/profiles", "/products", "/settings", "/settings/phase-readiness", "/scan", "/print");
  } else if (["salesperson", "sales"].includes(role)) {
    extras.push(...SALESPERSON_ROUTE_PREFIXES);
  } else {
    extras.push(...WORKER_OPERATIONAL_ROUTE_PREFIXES);
  }

  return Array.from(new Set([...nav, ...SHARED_ROUTE_PREFIXES, ...extras]));
}

export function canAccessRoute(role: PersonaRole, pathname: string, isInternalMode = false): boolean {
  if (pathname === "/") return true;

  if (isInternalMode) return true;
  if (["owner", "admin"].includes(role)) return true;

  const first = `/${pathname.split("/").filter(Boolean)[0] || ""}`;

  if (["salesperson", "sales"].includes(role)) {
    return SALESPERSON_ROUTE_PREFIXES.some((prefix) => first === prefix || pathname.startsWith(`${prefix}/`));
  }

  if (INTERNAL_ONLY_ROUTE_PREFIXES.some((prefix) => first === prefix || pathname.startsWith(`${prefix}/`))) {
    return false;
  }

  const allowed = getAllowedRoutePrefixes(role);
  return allowed.some((prefix) => first === prefix || pathname.startsWith(`${prefix}/`));
}
