import { insertRow, requireFields, selectRows } from "@/services/db";
import { logEvent } from "@/services/eventService";

export async function createJobIssueSlip(input: Record<string, unknown>) {
  requireFields(input, ["job_id", "slip_number", "issued_to_party_id", "product_id", "quantity", "instructions", "issued_by"], "Job issue slip");
  const slip = await insertRow("job_issue_slips", input, "job_issue_slip");
  await logEvent({ business_group_id: String(input.business_group_id || ""), entity_type: "job_issue_slip", entity_id: String(slip.id), event_type: "job_issue_created", actor_user_id: input.issued_by as string, source: "business_document_service", raw_payload: input, normalized_payload: slip, notes: "Job issue slip created" });
  return slip;
}

export async function createJobReceiveRecord(input: Record<string, unknown>) {
  requireFields(input, ["job_id", "received_by", "quantity_received", "quality_status", "karigar_quoted_rate", "owner_agreed_rate"], "Job receive record");
  const record = await insertRow("job_receive_records", input, "job_receive");
  await logEvent({ business_group_id: String(input.business_group_id || ""), entity_type: "job_receive_record", entity_id: String(record.id), event_type: "job_receive_created", actor_user_id: input.received_by as string, source: "business_document_service", raw_payload: input, normalized_payload: record, notes: "Job receive captured with quoted and agreed rates" });
  return record;
}

export async function createPurchaseReturn(input: Record<string, unknown>) {
  requireFields(input, ["purchase_entry_id", "supplier_id", "reason", "total_amount"], "Purchase return");
  const record = await insertRow("purchase_returns", input, "purchase_return");
  await logEvent({ business_group_id: String(input.business_group_id || ""), entity_type: "purchase_return", entity_id: String(record.id), event_type: "purchase_return_created", actor_user_id: input.created_by as string, source: "business_document_service", raw_payload: input, normalized_payload: record, notes: "Purchase return created" });
  return record;
}

export async function createDebitCreditNote(input: Record<string, unknown>) {
  requireFields(input, ["note_type", "related_entity_type", "party_id", "amount", "reason"], "Debit/credit note");
  const record = await insertRow("debit_credit_notes", input, "note");
  const event_type = input.note_type === "debit" ? "debit_note_created" : "credit_note_created";
  await logEvent({ business_group_id: String(input.business_group_id || ""), entity_type: "debit_credit_note", entity_id: String(record.id), event_type, actor_user_id: input.created_by as string, source: "business_document_service", raw_payload: input, normalized_payload: record, notes: "Debit/credit note created" });
  return record;
}

export async function createAlterationRequest(input: Record<string, unknown>) {
  requireFields(input, ["product_id", "request_type", "instructions", "charging_decision"], "Alteration request");
  const record = await insertRow("alteration_requests", input, "alteration");
  await logEvent({ business_group_id: String(input.business_group_id || ""), entity_type: "alteration_request", entity_id: String(record.id), event_type: "alteration_request_created", actor_user_id: input.created_by as string, source: "business_document_service", raw_payload: input, normalized_payload: record, notes: "Alteration request created" });
  return record;
}

export function getJobIssueSlips(job_id?: string) { return selectRows("job_issue_slips", job_id ? { job_id } : undefined); }
export function getJobReceiveRecords(job_id?: string) { return selectRows("job_receive_records", job_id ? { job_id } : undefined); }

export const businessDocumentService = { createJobIssueSlip, createJobReceiveRecord, createPurchaseReturn, createDebitCreditNote, createAlterationRequest, getJobIssueSlips, getJobReceiveRecords };
