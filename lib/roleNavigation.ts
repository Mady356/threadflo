import type { PersonaNavItem, PersonaRole } from "@/lib/persona-types";
import type { PassportTab } from "@/lib/passport-tab";

const MY_WORK_NAV: PersonaNavItem = { href: "/my-work", label: "My Work", icon: "work" };

const ownerAdminNav: PersonaNavItem[] = [
  MY_WORK_NAV,
  { href: "/purchase", label: "Purchase", icon: "purchase" },
  { href: "/production", label: "Production", icon: "production" },
  { href: "/inventory", label: "Inventory", icon: "inventory" },
  { href: "/sales", label: "Sales", icon: "sales" },
  { href: "/profiles", label: "Profiles", icon: "people" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

const navigationByRole: Record<string, PersonaNavItem[]> = {
  owner: ownerAdminNav,
  admin: ownerAdminNav,
  warehouse: [
    MY_WORK_NAV,
    { href: "/production", label: "Production", icon: "production" },
    { href: "/inventory", label: "Inventory", icon: "inventory" },
  ],
  designer: [
    MY_WORK_NAV,
    { href: "/inventory", label: "Inventory", icon: "inventory" },
    { href: "/production", label: "Production", icon: "production" },
    { href: "/profiles", label: "People", icon: "people" },
  ],
  production_manager: [
    MY_WORK_NAV,
    { href: "/production", label: "Production", icon: "production" },
    { href: "/inventory", label: "Inventory", icon: "inventory" },
    { href: "/profiles", label: "Profiles", icon: "people" },
  ],
  karigar: [
    MY_WORK_NAV,
    { href: "/materials", label: "Materials", icon: "materials" },
    { href: "/rates", label: "Rates", icon: "rates" },
  ],
  tailor: [
    MY_WORK_NAV,
    { href: "/materials", label: "Materials", icon: "materials" },
    { href: "/rates", label: "Rates", icon: "rates" },
  ],
  dyer: [
    MY_WORK_NAV,
    { href: "/materials", label: "Materials", icon: "materials" },
    { href: "/rates", label: "Rates", icon: "rates" },
  ],
  finisher: [
    MY_WORK_NAV,
    { href: "/materials", label: "Materials", icon: "materials" },
    { href: "/rates", label: "Rates", icon: "rates" },
  ],
  salesperson: [
    MY_WORK_NAV,
    { href: "/sales", label: "Sales", icon: "sales" },
    { href: "/profiles", label: "Customers", icon: "customers" },
  ],
  accounts: [
    MY_WORK_NAV,
    { href: "/purchase", label: "Purchase", icon: "purchase" },
    { href: "/settings", label: "Settings", icon: "settings" },
  ],
  supplier: [
    MY_WORK_NAV,
    { href: "/purchase", label: "Purchase", icon: "purchase" },
    { href: "/inventory", label: "Products", icon: "products" },
  ],
  manufacturer: [
    MY_WORK_NAV,
    { href: "/purchase", label: "Purchase", icon: "purchase" },
    { href: "/inventory", label: "Products", icon: "products" },
  ],
  viewer: [
    MY_WORK_NAV,
    { href: "/inventory", label: "Products", icon: "products" },
    { href: "/profiles", label: "People", icon: "people" },
  ],
};

export function getRoleNavigation(role: PersonaRole): PersonaNavItem[] {
  return navigationByRole[role] || navigationByRole.viewer;
}

export function getDefaultRouteForRole(_role: PersonaRole): string {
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
  };
  return aliases[first] || first;
}
