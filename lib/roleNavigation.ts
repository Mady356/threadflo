import type { PersonaNavItem, PersonaRole } from "@/lib/persona-types";
import type { PassportTab } from "@/lib/passport-tab";

const MY_WORK_NAV: PersonaNavItem = { href: "/my-work", label: "My Work", icon: "work" };

const OWNER_NAV: PersonaNavItem[] = [
  { href: "/purchase", label: "Purchase", icon: "purchase" },
  { href: "/production", label: "Production", icon: "production" },
  { href: "/sales", label: "Sales", icon: "sales" },
  { href: "/master", label: "Master", icon: "products" },
];

const SALESPERSON_NAV: PersonaNavItem[] = [
  { href: "/sales", label: "Sales", icon: "sales" },
];

const WORKER_NAV: PersonaNavItem[] = [
  MY_WORK_NAV,
  { href: "/master", label: "Master", icon: "products" },
];

const navigationByRole: Record<string, PersonaNavItem[]> = {
  owner: OWNER_NAV,
  admin: OWNER_NAV,
  salesperson: SALESPERSON_NAV,
  sales: SALESPERSON_NAV,
  worker: WORKER_NAV,
  manager: WORKER_NAV,
  purchase: WORKER_NAV,
  production: WORKER_NAV,
  inventory: WORKER_NAV,
  warehouse: WORKER_NAV,
  designer: WORKER_NAV,
  production_manager: WORKER_NAV,
  karigar: WORKER_NAV,
  tailor: WORKER_NAV,
  dyer: WORKER_NAV,
  finisher: WORKER_NAV,
  accounts: WORKER_NAV,
  supplier: WORKER_NAV,
  manufacturer: WORKER_NAV,
  viewer: WORKER_NAV,
};

export function getRoleNavigation(role: PersonaRole): PersonaNavItem[] {
  return navigationByRole[role] || WORKER_NAV;
}

export function getDefaultRouteForRole(role: PersonaRole): string {
  if (["owner", "admin"].includes(role)) return "/purchase";
  if (["salesperson", "sales"].includes(role)) return "/sales";
  return "/my-work";
}

export function getLensForRole(role: PersonaRole): PassportTab {
  if (["owner", "admin"].includes(role)) return "default";
  if (["warehouse", "designer", "production_manager", "karigar", "tailor", "dyer", "finisher"].includes(role)) return "production";
  if (role === "salesperson") return "sales";
  if (role === "accounts") return "purchase";
  if (["supplier", "manufacturer"].includes(role)) return "purchase";
  return "inventory";
}

export function normalizePersonaHref(pathname: string): string {
  if (pathname === "/") return "/my-work";
  const first = `/${pathname.split("/").filter(Boolean)[0] || ""}`;
  const aliases: Record<string, string> = {
    "/inward": "/purchase",
    "/jobwork": "/issue",
    "/work": "/production",
    "/finance": "/accounting",
    "/gst": "/accounting",
    "/retail": "/catalogue",
    "/sell": "/sales",
    "/profiles": "/master",
    "/products": "/master",
    "/inventory": "/master",
    "/settings": "/master",
  };
  return aliases[first] || first;
}
