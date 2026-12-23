import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getAccountingConnection } from "@/lib/integrations/accounting/repository";
import { zohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { zohoWritesUnlocked } from "@/lib/integrations/accounting/providers/zoho-books/write-lock";
import { assertAccountingAllowed } from "@/lib/server/environment";
import { cloudPlans } from "./source";
import { executeCloudPlan } from "./transport";
import {
  CloudReview,
  CloudWait,
  type CloudJob,
  type CloudOperationStore,
} from "./types";
/** A missing prerequisite needs review, not an endless head-of-queue retry. */
export function cloudJobFailure(error: unknown) {
  return {
    status:
      error instanceof CloudReview && error.uncertain ? "uncertain" : "blocked",
    message:
      error instanceof CloudWait
        ? `${error.message}. Review the original document link, then recheck this saved job.`
        : error instanceof Error
          ? error.message
          : "Zoho accounting needs review",
  };
}
export async function runCloudAccounting(limit = 5, businessId?: string) {
  assertAccountingAllowed({ reason: "Zoho cloud worker" });
  // Checked before the claim, so saved jobs stay pending instead of becoming blocked.
  if (!zohoWritesUnlocked())
    return { processed: 0, completed: 0, blocked: 0, uncertain: 0, locked: true };
  const db = createSupabaseAdminClient();
  const summary = { processed: 0, completed: 0, blocked: 0, uncertain: 0 };
  // Each atomic claim owns at most one job per connection. No concurrent POSTs to the same books.
  for (let i = 0; i < Math.min(Math.max(limit, 1), 20); i++) {
    const { data, error } = await db.rpc("bridge_cloud_claim", {
      p_limit: 1,
      p_business: businessId || null,
    });
    if (error)
      throw Error("Cloud accounting queue is unavailable; apply migration 081");
    const job = data?.[0] as CloudJob | undefined;
    if (!job) break;
    summary.processed++;
    let status = "completed",
      message: string | null = null,
      remoteIds: string[] = [];
    try {
      const c = await getAccountingConnection(job.business_id);
      if (
        !c ||
        c.id !== job.connection_id ||
        c.provider_organization_id !== job.organization_id ||
        c.status !== "connected"
      )
        throw new CloudReview(
          "The approved Zoho organization changed or disconnected",
        );
      const api = zohoApi(c);
      const store: CloudOperationStore = {
        read: async (key) => {
          const r = await db
            .from("bridge_cloud_operations")
            .select("request_hash,status,remote_id")
            .eq("connection_id", c.id)
            .eq("business_id", c.business_id)
            .eq("organization_id", job.organization_id)
            .eq("operation_key", key)
            .maybeSingle();
          if (r.error) throw Error("Operation evidence unavailable");
          return r.data as any;
        },
        begin: async (key, hash) => {
          const r = await db.rpc("bridge_cloud_begin_write", {
            p_business: job.business_id,
            p_job: job.id,
            p_claim: job.claim_token,
            p_key: key,
            p_hash: hash,
          });
          if (r.error)
            throw new CloudReview(
              "The worker approval or operation scope changed",
            );
          return r.data === true;
        },
        complete: async (key, id, evidence) => {
          const r = await db
            .from("bridge_cloud_operations")
            .update({
              status: "completed",
              remote_id: id,
              evidence,
              updated_at: new Date().toISOString(),
            })
            .eq("business_id", job.business_id)
            .eq("connection_id", c.id)
            .eq("organization_id", job.organization_id)
            .eq("operation_key", key)
            .select("operation_key");
          if (r.error || r.data?.length !== 1)
            throw new CloudReview(
              "The remote result is verified but its evidence could not be saved",
              true,
            );
        },
      };
      for (const plan of await cloudPlans(job, db, api)) {
        if (plan.localType && plan.localId) {
          const link = await db
            .from("accounting_entity_links")
            .select("remote_entity_id,remote_reference")
            .eq("business_id", c.business_id)
            .eq("connection_id", c.id)
            .eq("local_entity_type", plan.localType)
            .eq("local_entity_id", plan.localId)
            .maybeSingle();
          if (link.error)
            throw new CloudReview(
              "Saved Zoho document identity is unavailable",
            );
          if (link.data) {
            plan.knownRemoteId = link.data.remote_entity_id;
            if (link.data.remote_reference !== null) {
              plan.expected.reference = link.data.remote_reference;
              plan.body.reference_number = link.data.remote_reference;
            }
          }
        }
        const id = await executeCloudPlan(api, store, plan);
        remoteIds.push(id);
        if (plan.localType && plan.localId) {
          // A concurrent reviewed link is immutable. Never overwrite it on completion.
          const saved = await db.from("accounting_entity_links").upsert(
            {
              business_id: c.business_id,
              connection_id: c.id,
              local_entity_type: plan.localType,
              local_entity_id: plan.localId,
              remote_entity_type: plan.remoteType,
              remote_entity_id: id,
              remote_reference: plan.expected.reference,
              sync_status: "synced",
              last_synced_at: new Date().toISOString(),
            },
            {
              onConflict: "connection_id,local_entity_type,local_entity_id",
              ignoreDuplicates: true,
            },
          );
          if (saved.error)
            throw new CloudReview(
              "The verified Zoho link could not be retained",
              true,
            );
          const confirmed = await db
            .from("accounting_entity_links")
            .select("remote_entity_id,remote_reference")
            .eq("business_id", c.business_id)
            .eq("connection_id", c.id)
            .eq("local_entity_type", plan.localType)
            .eq("local_entity_id", plan.localId)
            .single();
          if (
            confirmed.error ||
            confirmed.data.remote_entity_id !== id ||
            (confirmed.data.remote_reference !== null &&
              confirmed.data.remote_reference !== plan.expected.reference)
          )
            throw new CloudReview(
              "The reviewed Zoho link changed during verification; its identity was preserved",
              true,
            );
        }
      }
      await db
        .from("accounting_connections")
        .update({
          last_successful_sync_at: new Date().toISOString(),
          last_error_message: null,
        })
        .eq("id", c.id)
        .eq("business_id", c.business_id);
    } catch (error) {
      const failure = cloudJobFailure(error);
      status = failure.status;
      message = failure.message;
      if (status === "blocked") summary.blocked++;
      if (status === "uncertain") summary.uncertain++;
    }
    const result = await db
      .from("bridge_cloud_outbox")
      .update({
        status,
        error: message?.slice(0, 500) || null,
        remote_id: remoteIds.join(",") || null,
        completed_at: status === "completed" ? new Date().toISOString() : null,
        claim_token: null,
      })
      .eq("id", job.id)
      .eq("business_id", job.business_id)
      .eq("claim_token", job.claim_token)
      .eq("status", "processing")
      .select("id");
    if (result.error || result.data?.length !== 1)
      throw Error(
        "Cloud accounting lease changed; inspect saved operation evidence",
      );
    if (status === "completed") summary.completed++;
  }
  return summary;
}
