import type { PersonaNavItem, PersonaRole } from "@/lib/persona-types";
import type { PassportLens } from "@/lib/passport-lens";

const makerNav: PersonaNavItem[] = [
  { href: "/my-work", label: "My Work", icon: "work" },
  { href: "/materials", label: "Materials", icon: "materials" },
  { href: "/rates", label: "Rates", icon: "rates" },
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
    { href: "/receive", label: "Receive", icon: "receive" },
    { href: "/issue", label: "Issue", icon: "issue" },
    { href: "/transfer", label: "Transfer", icon: "transfer" },
    { href: "/stock", label: "Stock", icon: "stock" },
  ],
  designer: [
    { href: "/products", label: "Products", icon: "products" },
    { href: "/issue", label: "Issue", icon: "issue" },
    { href: "/receive", label: "Receive", icon: "receive" },
    { href: "/profiles", label: "People", icon: "people" },
  ],
  production_manager: [
    { href: "/flow", label: "Flow", icon: "flow" },
    { href: "/issue", label: "Issue", icon: "issue" },
    { href: "/receive", label: "Receive", icon: "receive" },
    { href: "/approvals", label: "Approvals", icon: "approvals" },
  ],
  karigar: makerNav,
  tailor: makerNav,
  dyer: makerNav,
  finisher: makerNav,
  salesperson: [
    { href: "/catalogue", label: "Catalogue", icon: "catalogue" },
    { href: "/customers", label: "Customers", icon: "customers" },
    { href: "/sales", label: "Sales", icon: "sales" },
    { href: "/alterations", label: "Alterations", icon: "alterations" },
  ],
  accounts: [
    { href: "/purchases", label: "Purchases", icon: "purchases" },
    { href: "/payments", label: "Payments", icon: "payments" },
    { href: "/gst", label: "GST", icon: "gst" },
    { href: "/reports", label: "Reports", icon: "reports" },
  ],
  supplier: [
    { href: "/requests", label: "Requests", icon: "requests" },
    { href: "/supplier-products", label: "Products", icon: "products" },
    { href: "/payments", label: "Payments", icon: "payments" },
  ],
  manufacturer: [
    { href: "/requests", label: "Requests", icon: "requests" },
    { href: "/supplier-products", label: "Products", icon: "products" },
    { href: "/payments", label: "Payments", icon: "payments" },
  ],
  viewer: [
    { href: "/products", label: "Products", icon: "products" },
    { href: "/profiles", label: "People", icon: "people" },
  ],
};

export function getRoleNavigation(role: PersonaRole): PersonaNavItem[] {
  return navigationByRole[role] || navigationByRole.viewer;
}

export function getDefaultRouteForRole(role: PersonaRole): string {
  return getRoleNavigation(role)[0]?.href || "/products";
}

export function getLensForRole(role: PersonaRole): PassportLens {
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
