import type { AppModule, AppRole } from "@/lib/auth-types";

const ALL_MODULES: AppModule[] = [
  "purchase",
  "production",
  "inventory",
  "sales",
  "products",
  "customers",
  "profiles",
  "settings",
  "scan",
  "finance",
  "approvals",
];

const OPERATIONAL_MODULES: AppModule[] = [
  "purchase",
  "production",
  "inventory",
  "sales",
  "products",
  "customers",
  "profiles",
  "scan",
];

const MODULE_ACCESS: Record<AppRole, AppModule[]> = {
  owner: ALL_MODULES,
  admin: ALL_MODULES,
  manager: OPERATIONAL_MODULES,
  staff: ["purchase", "production", "sales", "customers", "products", "scan"],
  purchase: ["purchase", "products", "scan"],
  production: ["production", "products", "scan"],
  inventory: ["inventory", "scan", "products"],
  sales: ["sales", "customers", "products", "scan"],
  viewer: ["products", "customers", "profiles", "scan"],
};

export function canAccessModule(role: AppRole | null | undefined, module: AppModule): boolean {
  if (!role) return false;
  return MODULE_ACCESS[role]?.includes(module) ?? false;
}

export function isAppRole(value: string | null | undefined): value is AppRole {
  return Boolean(value && value in MODULE_ACCESS);
}
