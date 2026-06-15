export type RoleName =
  | "owner"
  | "admin"
  | "warehouse"
  | "designer"
  | "salesperson"
  | "accounts"
  | "production_manager"
  | "viewer"
  | string;

const allNav = ["/", "/flow", "/products", "/profiles", "/accounting", "/settings"];

const navByRole: Record<string, string[]> = {
  owner: allNav,
  admin: allNav,
  warehouse: ["/", "/flow", "/products", "/profiles", "/settings"],
  designer: ["/", "/flow", "/products", "/profiles"],
  production_manager: ["/", "/flow", "/products", "/profiles"],
  salesperson: ["/", "/flow", "/products", "/profiles"],
  accounts: ["/", "/flow", "/products", "/profiles", "/accounting"],
  karigar: ["/", "/flow", "/products", "/profiles"],
  tailor: ["/", "/flow", "/products", "/profiles"],
  dyer: ["/", "/flow", "/products", "/profiles"],
  finisher: ["/", "/flow", "/products", "/profiles"],
  viewer: ["/", "/flow", "/products", "/profiles"],
};

const routeAliases: Array<[RegExp, string]> = [
  [/^\/products(\/|$)/, "/products"],
  [/^\/flow(\/|$)/, "/flow"],
  [/^\/add(\/|$)/, "/flow"],
  [/^\/print(\/|$)/, "/flow"],
  [/^\/finance(\/|$)/, "/accounting"],
  [/^\/gst(\/|$)/, "/accounting"],
  [/^\/sell(\/|$)/, "/flow"],
  [/^\/retail(\/|$)/, "/flow"],
  [/^\/sales(\/|$)/, "/flow"],
  [/^\/work(\/|$)/, "/flow"],
  [/^\/jobwork(\/|$)/, "/flow"],
  [/^\/production(\/|$)/, "/flow"],
  [/^\/inventory(\/|$)/, "/flow"],
  [/^\/messages(\/|$)/, "/flow"],
  [/^\/boards(\/|$)/, "/flow"],
  [/^\/purchase(\/|$)/, "/flow"],
  [/^\/inward(\/|$)/, "/flow"],
  [/^\/orders(\/|$)/, "/flow"],
  [/^\/legacy(\/|$)/, "/settings"],
];

const defaultTabs: Record<string, Record<string, string[]>> = {
  purchase: {
    owner: ["inventory_master", "purchases", "returns", "debit", "credit", "analysis"],
    admin: ["inventory_master", "purchases", "returns", "debit", "credit", "analysis"],
    warehouse: ["inventory_master", "purchases", "returns"],
    accounts: ["purchases", "returns", "debit", "credit", "analysis"],
  },
  production: {
    owner: ["issue", "receive", "transfer", "finished", "wip", "analysis"],
    admin: ["issue", "receive", "transfer", "finished", "wip", "analysis"],
    production_manager: ["issue", "receive", "transfer", "finished", "wip", "analysis"],
    warehouse: ["issue", "receive", "transfer", "finished", "wip"],
    designer: ["issue", "finished", "wip", "analysis"],
  },
  sales: {
    owner: ["catalogue", "record", "alterations", "returns", "discount", "feedback", "analysis"],
    admin: ["catalogue", "record", "alterations", "returns", "discount", "feedback", "analysis"],
    salesperson: ["catalogue", "record", "alterations", "feedback"],
    accounts: ["record", "returns", "analysis"],
  },
  profiles: {
    owner: ["suppliers", "manufacturers", "karigars", "tailors", "dyers", "finishers", "customers", "staff"],
    admin: ["suppliers", "manufacturers", "karigars", "tailors", "dyers", "finishers", "customers", "staff"],
    warehouse: ["suppliers", "manufacturers", "karigars", "tailors", "dyers", "finishers"],
    designer: ["karigars", "tailors", "dyers", "finishers", "suppliers"],
    production_manager: ["karigars", "tailors", "dyers", "finishers", "suppliers", "manufacturers"],
    salesperson: ["customers"],
    accounts: ["suppliers", "manufacturers", "karigars", "tailors", "dyers", "finishers", "customers"],
    karigar: ["karigars"],
    tailor: ["tailors"],
    dyer: ["dyers"],
    finisher: ["finishers"],
    viewer: ["suppliers", "karigars", "customers"],
  },
  inventory: {
    owner: ["all", "fabrics", "wip", "finished", "components", "movement", "passport", "analysis"],
    admin: ["all", "fabrics", "wip", "finished", "components", "movement", "passport", "analysis"],
    warehouse: ["all", "fabrics", "wip", "finished", "components", "movement", "passport", "analysis"],
    production_manager: ["wip", "finished", "components", "movement", "passport", "analysis"],
    designer: ["wip", "finished", "components", "passport", "analysis"],
    salesperson: ["finished", "passport"],
    karigar: ["wip", "components", "passport"],
    tailor: ["wip", "components", "passport"],
    dyer: ["wip", "components", "passport"],
    finisher: ["wip", "components", "passport"],
    accounts: ["all", "finished", "movement", "analysis"],
    viewer: ["all", "finished", "passport"],
  },
  settings: {
    owner: ["business", "entities", "locations", "users", "permissions", "categories", "supplier_rules", "price_rules", "barcode_rules", "gst", "legacy", "phase", "internal"],
    admin: ["business", "entities", "locations", "users", "permissions", "categories", "supplier_rules", "price_rules", "barcode_rules", "gst", "legacy", "phase", "internal"],
    accounts: ["gst", "legacy"],
  },
  accounting: {
    owner: ["journal", "ledger", "purchase", "sales", "jobwork", "payables", "receivables", "notes", "gst", "tds", "expenses", "assets", "valuation", "close", "reports", "exports"],
    admin: ["journal", "ledger", "purchase", "sales", "jobwork", "payables", "receivables", "notes", "gst", "tds", "expenses", "assets", "valuation", "close", "reports", "exports"],
    accounts: ["purchase", "sales", "jobwork", "payables", "receivables", "notes", "gst", "tds", "expenses", "reports", "exports"],
  },
};

export function normalizeNavHref(pathname: string) {
  if (pathname === "/") return "/";
  const alias = routeAliases.find(([pattern]) => pattern.test(pathname));
  if (alias) return alias[1];
  const first = pathname.split("/").filter(Boolean)[0];
  return first ? `/${first}` : "/";
}

export function canAccessNav(role: RoleName, href: string) {
  const allowed = navByRole[role] || navByRole.viewer;
  return allowed.includes(href);
}

export function canViewAccounting(role: RoleName) {
  return ["owner", "admin", "accounts"].includes(role);
}

export function canViewCosts(role: RoleName) {
  return ["owner", "admin", "accounts", "production_manager"].includes(role);
}

export function canApprove(role: RoleName) {
  return ["owner", "admin"].includes(role);
}

export function filterTabs<T extends readonly string[]>(role: RoleName, workspace: keyof typeof defaultTabs, tabs: T) {
  const allowed = defaultTabs[workspace]?.[role] || defaultTabs[workspace]?.viewer || [];
  return tabs.filter((tab) => allowed.includes(tab)) as T[number][];
}

export function primaryActionForRole(role: RoleName) {
  if (["owner", "admin", "warehouse"].includes(role)) return { href: "/purchase/inventory-master", label: "Add entry" };
  if (["production_manager", "designer"].includes(role)) return { href: "/production/job-issue", label: "Job issue" };
  if (role === "salesperson") return { href: "/sales/record-sale", label: "Record sale" };
  if (role === "accounts") return { href: "/accounting?tab=gst", label: "Review GST" };
  if (["karigar", "tailor", "dyer", "finisher"].includes(role)) return { href: "/flow?scope=my", label: "My work" };
  return null;
}

export function roleHomeFocus(role: RoleName) {
  if (["owner", "admin"].includes(role)) return ["purchase", "receive", "sales", "transfer", "accounting"];
  if (role === "warehouse") return ["purchase", "receive", "transfer"];
  if (["designer", "production_manager"].includes(role)) return ["receive", "transfer"];
  if (["karigar", "tailor", "dyer", "finisher"].includes(role)) return ["receive"];
  if (role === "salesperson") return ["sales"];
  if (role === "accounts") return ["purchase", "accounting"];
  return ["transfer"];
}
