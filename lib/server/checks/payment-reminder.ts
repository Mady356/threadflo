import { paymentReminder } from "@/lib/app-checks/payment-reminder";
import { AuthError } from "@/lib/server/auth";
import { salesDatabase } from "@/lib/server/sales-database";
import { salesFinancialState } from "@/lib/server/sales-finance";
import { requireVisit, salesActor } from "@/lib/server/sales-workspace";
import { businessToday } from "@/lib/threadflo/business-calendar";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import type { CheckReader } from "./index";

/** The same person, branch and balance reads as the invoice screen itself. */
export const paymentReminderCheck: CheckReader = async ({ entity, params }) => {
  const actor = await salesActor();
  const row = await requireVisit(actor, params.get("visit") || "");
  if (row.company_entity_id !== entity) throw new AuthError("Visit not found in an authorised location", 404);
  const h = row.document?.document?.h;
  if (row.status !== "confirmed" || !h?.due_date) return null;
  const [finance, branch] = await Promise.all([
    salesFinancialState(actor, row),
    salesDatabase().from("company_entities").select("id,name").eq("id", entity).eq("business_group_id", actor.businessGroupId).maybeSingle(),
  ]);
  if (branch.error || !branch.data?.name) throw new AuthError("This check is unavailable.", 503);
  return paymentReminder({
    visitId: row.id,
    status: row.status,
    total: Number(row.total),
    returned: Number(row.returned),
    balance: invoiceBalance({ ...row, ...(finance ? { adjusted: finance.adjusted, balance_due: finance.balanceDue } : {}) }),
    invoiceNumber: h.issued_invoice_number,
    invoiceDate: h.date,
    dueDate: h.due_date,
    customerName: h.customer_name,
    saleType: h.sale_type,
    businessName: branch.data.name,
    today: businessToday(),
  });
};
