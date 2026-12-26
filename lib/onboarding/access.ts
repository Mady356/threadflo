import type { AppRole } from "@/lib/auth-types";
import type { InviteRole } from "@/lib/onboarding/policy";

/** Access is chosen by the work a person does, not by a job title. */
export const WORK_ACCESS: { role: InviteRole; title: string; detail: string }[] = [
  { role: "sales", title: "Sales", detail: "Bills, returns, customers. No purchase costs." },
  { role: "purchase", title: "Purchase", detail: "Supplier invoices, labels, godown transfers." },
  { role: "production", title: "Production", detail: "Job issue and receive with karigars." },
];
export const WIDER_ACCESS: { role: InviteRole; title: string; detail: string }[] = [
  { role: "manager", title: "Manager", detail: "All work, with costs, approvals and reports." },
  { role: "admin", title: "Full access", detail: "All of that, plus people and settings." },
];

const LABELS: Record<AppRole, string> = {
  owner: "Owner", admin: "Full access", manager: "Manager", purchase: "Purchase", production: "Production",
  inventory: "Stock", sales: "Sales", viewer: "View only",
};
export const accessLabel = (role: string) => LABELS[role as AppRole] || role;

/** The first screen for a person's work. Everyone else starts at the app's home. */
export function firstScreen(role: string) {
  const work = WORK_ACCESS.find((item) => item.role === role);
  return work ? { href: `/${work.role}`, label: `Open ${work.title}` } : { href: "/", label: "Open threadflo" };
}
