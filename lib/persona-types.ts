export type PersonaRole =
  | "owner"
  | "admin"
  | "warehouse"
  | "designer"
  | "production_manager"
  | "karigar"
  | "tailor"
  | "dyer"
  | "finisher"
  | "salesperson"
  | "accounts"
  | "supplier"
  | "manufacturer"
  | "viewer"
  | string;

export type PersonaNavItem = {
  href: string;
  label: string;
  icon:
    | "products"
    | "flow"
    | "people"
    | "approvals"
    | "receive"
    | "issue"
    | "transfer"
    | "stock"
    | "work"
    | "materials"
    | "rates"
    | "catalogue"
    | "customers"
    | "sales"
    | "alterations"
    | "purchases"
    | "payments"
    | "gst"
    | "reports"
    | "requests"
    | "home"
    | "messages"
    | "purchase"
    | "production"
    | "inventory"
    | "accounting"
    | "settings";
};
