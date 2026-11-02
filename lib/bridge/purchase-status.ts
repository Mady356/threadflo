import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { BridgeError } from "./service";
import { getBridgeStore } from "./store";
import { cloudBinding, cloudRecordStatuses } from "./zoho/status";
import { connectionScope } from "./connection-scope";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";

/** Status-only: never starts a read/export, changes stock or posts an invoice. */
export async function purchaseExportStatus(
  ctx: BridgeContext,
  purchaseId: unknown,
  db = createSupabaseAdminClient(),
) {
  if (!ctx.canManage || !["owner", "admin"].includes(ctx.role || ""))
    throw new BridgeError("An owner or admin must review Tally exports.", 403);
  const id = String(purchaseId || "");
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    throw new BridgeError("Choose a posted purchase.");
  const group = await db
    .from("business_groups")
    .select("id")
    .eq("auth_business_id", ctx.businessId)
    .single();
  if (group.error)
    throw new BridgeError("Could not verify the purchase business.", 503);
  const p = await db
    .from("purchase_entries")
    .select("company_entity_id,status")
    .eq("business_group_id", group.data.id)
    .eq("id", id)
    .single();
  if (p.error || !p.data || p.data.status !== "confirmed")
    throw new BridgeError("Posted purchase not found in this business.", 404);
  const s = getBridgeStore();
  const connections = await s.select<ErpConnectionRow>("erp_connections", {
    business_id: ctx.businessId,
    provider: "tally",
    disconnected_at: null,
  });
  const bindings = await s.select<{
    connection_id: string;
    company_entity_id: string;
    connection_scope: string;
    enabled: boolean;
  }>("bridge_automation", { business_id: ctx.businessId });
  const candidates = connections.filter((c) =>
    bindings.some(
      (a) =>
        a.connection_id === c.id &&
        a.company_entity_id === p.data.company_entity_id &&
        a.connection_scope === connectionScope(c),
    ),
  );
  if (candidates.length !== 1) {
    const cloud = await cloudBinding(ctx, p.data.company_entity_id, db);
    if (cloud) {
      const [saved] = await cloudRecordStatuses(ctx, cloud, [id], db);
      return {
        state: saved?.status === "completed" ? "export" : "automatic",
        provider: "zoho_books",
        automatic: cloud.enabled,
        status: saved?.status || "not_queued",
        company: cloud.name,
        error: saved?.error || undefined,
      };
    }
    return {
      state: "automatic",
      automatic: false,
      status: "unavailable",
      company: "TallyPrime",
      error: "Review the Tally connection for this store in Threadflo Bridge.",
    };
  }
  const c = candidates[0],
    scope = connectionScope(c),
    binding = bindings.find((a) => a.connection_id === c.id)!;
  const [job] = await s.select<SyncJobRow>("sync_jobs", {
    business_id: ctx.businessId,
    idempotency_key: `purchase:${id}:${c.id}`,
  });
  if (job) {
    if (job.connection_scope !== scope)
      throw new BridgeError(
        "The export belongs to a different company scope. Review it in Bridge.",
        409,
      );
    return {
      state: "export",
      automatic: binding.enabled,
      status: job.status,
      jobId: job.id,
      company: String(c.config.company),
      error: job.error_message,
    };
  }
  const [outbox] = await s.select<{ status: string; error: string | null }>(
    "bridge_purchase_outbox",
    {
      business_id: ctx.businessId,
      connection_id: c.id,
      connection_scope: scope,
      purchase_id: id,
    },
  );
  if (outbox)
    return {
      state: "automatic",
      automatic: binding.enabled,
      status: binding.enabled ? outbox.status : "paused",
      company: String(c.config.company),
      error: outbox.error,
    };
  return {
    state: "manual",
    automatic: binding.enabled,
    status: "not_queued",
    company: String(c.config.company),
  };
}
