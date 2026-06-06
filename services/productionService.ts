import { insertRow, requireFields, selectRows, updateRows } from "@/services/db";
import { logEvent } from "@/services/eventService";

export async function createProductionJob(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "product_id", "stage", "assigned_party_id"], "Production job");
  if (input.status === "sent" && !input.instructions_text && !input.reference_media_id) throw new Error("Sent jobs require instructions or reference media");
  const job = await insertRow("production_jobs", { status: "draft", ...input }, "job");
  await logEvent({ business_group_id: String(input.business_group_id), entity_type: "production_job", entity_id: String(job.id), event_type: "production_job_created", actor_user_id: input.created_by as string, source: "production_service", raw_payload: input, normalized_payload: job, notes: "Production/jobwork task created" });
  return job;
}

export async function updateProductionJobStatus(jobId: string, status: string, actor_user_id?: string) {
  const rows = await updateRows("production_jobs", { id: jobId }, { status, updated_at: new Date().toISOString() });
  await insertRow("production_job_events", { production_job_id: jobId, event_type: "status_changed", actor_user_id, event_data: { status } }, "job-event");
  return rows;
}

export async function markJobReturned(jobId: string, media_id?: string, actor_user_id?: string) {
  await insertRow("production_job_events", { production_job_id: jobId, event_type: "job_returned", actor_user_id, media_id, event_data: { media_id } }, "job-event");
  return updateRows("production_jobs", { id: jobId }, { status: "returned", receive_media_id: media_id });
}

export async function completeQualityCheck(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "product_id", "issue_type", "severity", "detected_by"], "QC record");
  return insertRow("qc_records", { resolution_status: "open", ...input }, "qc");
}

export async function addJobCost(jobId: string, quoted_rate?: number, agreed_rate?: number) {
  return updateRows("production_jobs", { id: jobId }, { quoted_rate, agreed_rate, payment_status: "pending" });
}

export async function getWIPDashboard(business_group_id: string) {
  return selectRows("active_wip_view", { business_group_id });
}

export const productionService = { createProductionJob, updateProductionJobStatus, markJobReturned, completeQualityCheck, addJobCost, getWIPDashboard };
