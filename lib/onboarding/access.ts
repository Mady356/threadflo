import type { AppRole } from "@/lib/auth-types";
import type { InviteRole } from "@/lib/onboarding/policy";

/**
 * Three kinds of access. Staff record and save purchases, production and sales; nobody is tied to one of them.
 * Figma page 90, T1.
 */
export const ACCESS: { role: InviteRole; title: string; detail: string }[] = [
  { role: "staff", title: "Staff", detail: "Purchases, production and sales." },
  { role: "manager", title: "Manager", detail: "Also approvals, and every buying price." },
  { role: "admin", title: "Full access", detail: "Also people and settings." },
];
/** Shown under the choices. */
export const ACCESS_NOTE = "Staff save what they record. A manager approves discounts, credit, returns and karigar rates.";

const LABELS: Record<AppRole, string> = {
  owner: "Owner", admin: "Full access", manager: "Manager", staff: "Staff", purchase: "Purchase", production: "Production",
  inventory: "Stock", sales: "Sales", viewer: "View only",
};
export const accessLabel = (role: string) => LABELS[role as AppRole] || role;

/** Everyone starts at the app's home: staff are not tied to one part of it. */
export function firstScreen(_role: string) {
  return { href: "/", label: "Open threadflo" };
}
