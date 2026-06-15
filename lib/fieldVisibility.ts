import type { PersonaRole } from "@/lib/persona-types";
import { isMakerRole } from "@/lib/rolePermissions";

const financeFields = new Set([
  "cost_price",
  "margin",
  "accounting",
  "gst",
  "supplier_outstanding",
  "karigar_rate",
  "jobwork_cost",
  "customer_sales",
]);

export function canViewField(role: PersonaRole, fieldName: string): boolean {
  if (["owner", "admin"].includes(role)) return true;
  if (role === "accounts") {
    return ["purchase", "sale", "payment", "gst", "accounting", "outstanding", "jobwork_cost", "karigar_rate"].some(
      (token) => fieldName.includes(token)
    );
  }
  if (role === "warehouse") return !financeFields.has(fieldName) && !fieldName.includes("margin");
  if (isMakerRole(role)) {
    return ["assigned_job", "materials", "reference_photo", "own_rate", "payment_status", "instructions"].includes(fieldName);
  }
  if (role === "salesperson") {
    return !["cost_price", "margin", "karigar_rate", "supplier_outstanding", "jobwork_cost"].includes(fieldName);
  }
  return !financeFields.has(fieldName);
}
