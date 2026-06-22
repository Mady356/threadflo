import type { PersonaNavItem, PersonaRole } from "@/lib/persona-types";
import type { PassportTab } from "@/lib/passport-tab";

const makerNav: PersonaNavItem[] = [
  { href: "/production", label: "My Work", icon: "work" },
];

const navigationByRole: Record<string, PersonaNavItem[]> = {
  owner: [
    { href: "/purchase", label: "Purchase", icon: "purchase" },
    { href: "/production", label: "Production", icon: "production" },
    { href: "/sales", label: "Sales", icon: "sales" },
    { href: "/profiles", label: "Profiles", icon: "people" },
    { href: "/inventory", label: "Inventory", icon: "inventory" },
    { href: "/settings", label: "Settings", icon: "settings" },
  ],
  admin: [
    { href: "/purchase", label: "Purchase", icon: "purchase" },
    { href: "/production", label: "Production", icon: "production" },
    { href: "/sales", label: "Sales", icon: "sales" },
    { href: "/profiles", label: "Profiles", icon: "people" },
    { href: "/inventory", label: "Inventory", icon: "inventory" },
    { href: "/settings", label: "Settings", icon: "settings" },
  ],
  warehouse: [
    { href: "/production", label: "Production", icon: "production" },
    { href: "/inventory", label: "Inventory", icon: "inventory" },
  ],
  designer: [
    { href: "/inventory", label: "Inventory", icon: "inventory" },
    { href: "/production", label: "Production", icon: "production" },
    { href: "/profiles", label: "People", icon: "people" },
  ],
  production_manager: [
    { href: "/production", label: "Production", icon: "production" },
    { href: "/inventory", label: "Inventory", icon: "inventory" },
    { href: "/profiles", label: "Profiles", icon: "people" },
  ],
  karigar: makerNav,
  tailor: makerNav,
  dyer: makerNav,
  finisher: makerNav,
  salesperson: [
    { href: "/sales", label: "Sales", icon: "sales" },
    { href: "/profiles", label: "Customers", icon: "customers" },
  ],
  accounts: [
    { href: "/purchase", label: "Purchase", icon: "purchase" },
    { href: "/settings", label: "Settings", icon: "settings" },
  ],
  supplier: [
    { href: "/purchase", label: "Purchase", icon: "purchase" },
    { href: "/inventory", label: "Products", icon: "products" },
  ],
  manufacturer: [
    { href: "/purchase", label: "Purchase", icon: "purchase" },
    { href: "/inventory", label: "Products", icon: "products" },
  ],
  viewer: [
    { href: "/inventory", label: "Products", icon: "products" },
    { href: "/profiles", label: "People", icon: "people" },
  ],
};

export function getRoleNavigation(role: PersonaRole): PersonaNavItem[] {
  return navigationByRole[role] || navigationByRole.viewer;
}

export function getDefaultRouteForRole(role: PersonaRole): string {
  return getRoleNavigation(role)[0]?.href || "/inventory";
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
  if (pathname === "/") return "/";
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
