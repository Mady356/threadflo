export const APP_ROLES = [
  "owner",
  "admin",
  "manager",
  "staff",
  "purchase",
  "production",
  "inventory",
  "sales",
  "viewer",
] as const;

export type AppRole = (typeof APP_ROLES)[number];

export type AppModule =
  | "purchase"
  | "production"
  | "inventory"
  | "sales"
  | "products"
  | "customers"
  | "profiles"
  | "settings"
  | "scan"
  | "finance"
  | "approvals";

export type BusinessRecord = {
  id: string;
  name: string;
  created_at: string;
};

export type UserProfileRecord = {
  id: string;
  user_id: string;
  business_id: string;
  full_name: string;
  role: AppRole;
  created_at: string;
  updated_at: string;
};

export type AuthSessionUser = {
  id: string;
  email: string;
  phone?: string | null;
  name: string | null;
  businessId: string | null;
  businessName: string | null;
  role: AppRole | null;
  source: "supabase" | "development";
  localFounder?: true;
  controlRoomFounder?: true;
};
