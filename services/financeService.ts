import { insertRow, requireFields, selectRows, updateRows } from "@/services/db";
import { logEvent } from "@/services/eventService";

export async function createAccountingTransaction(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "company_entity_id", "transaction_type", "related_entity_type", "related_entity_id", "amount"], "Accounting transaction");
  const warning_status = input.warning_status || (!input.gst_fields ? "needs_review" : "clear");
  const transaction = await insertRow("accounting_transactions", { export_status: "not_exported", warning_status, ...input }, "acct");
  await logEvent({ business_group_id: String(input.business_group_id), entity_type: "accounting_transaction", entity_id: String(transaction.id), event_type: "accounting_transaction_created", actor_user_id: input.created_by as string, source: "finance_service", raw_payload: input, normalized_payload: { transaction_type: input.transaction_type, warning_status }, notes: "Accounting side effect recorded" });
  return transaction;
}

export async function generateGSTSummary(business_group_id: string) {
  const transactions = await selectRows<Record<string, unknown>>("accounting_transactions", { business_group_id });
  const summary: Record<string, number> = {};
  transactions.forEach((tx) => {
    const type = String(tx.transaction_type);
    summary[type] = (summary[type] || 0) + Number(tx.amount || 0);
  });
  return summary;
}

export async function generateExportBatch(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "company_entity_id", "export_type", "created_by"], "Export batch");
  return insertRow("export_batches", { status: "generated", ...input }, "exp");
}

export async function getAccountingWarnings(business_group_id: string) {
  return selectRows("accounting_warnings", { business_group_id, status: "open" });
}

export async function resolveAccountingWarning(warningId: string) {
  return updateRows("accounting_warnings", { id: warningId }, { status: "resolved", resolved_at: new Date().toISOString() });
}

export const financeService = { createAccountingTransaction, generateGSTSummary, generateExportBatch, getAccountingWarnings, resolveAccountingWarning };
