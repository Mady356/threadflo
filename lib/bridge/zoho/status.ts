import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getBridgeStore } from "../store";
import type { BridgeContext } from "../types";
type DB = ReturnType<typeof createSupabaseAdminClient>;
/** Optional cloud status, never a mutation or an implicit historical backfill. */
export async function cloudBinding(ctx: BridgeContext, entity: string, db: DB) {
  if (getBridgeStore().kind !== "supabase") return null;
  const r = await db
    .from("bridge_cloud_settings")
    .select("connection_id,enabled,organization_id")
    .eq("business_id", ctx.businessId)
    .eq("company_entity_id", entity)
    .maybeSingle();
  if (r.error) {
    if (["42P01", "PGRST205"].includes(r.error.code)) return null;
    throw Error("Cloud accounting status is unavailable");
  }
  if (!r.data) return null;
  const c = await db
    .from("accounting_connections")
    .select("provider_organization_name,provider_organization_id,status")
    .eq("id", r.data.connection_id)
    .eq("business_id", ctx.businessId)
    .maybeSingle();
  if (c.error) throw Error("Cloud accounting connection is unavailable");
  if (!c.data || c.data.provider_organization_id !== r.data.organization_id)
    return null;
  return {
    ...r.data,
    name: c.data.provider_organization_name || "Zoho Books",
    connected: c.data.status === "connected",
  };
}
export async function cloudRecordStatuses(
  ctx: BridgeContext,
  binding: NonNullable<Awaited<ReturnType<typeof cloudBinding>>>,
  ids: string[],
  db: DB,
) {
  if (!ids.length) return [];
  const r = await db
    .from("bridge_cloud_outbox")
    .select("record_id,kind,status,error")
    .eq("business_id", ctx.businessId)
    .eq("connection_id", binding.connection_id)
    .eq("organization_id", binding.organization_id)
    .in("record_id", ids)
    .limit(500);
  if (r.error) throw Error("Saved Zoho accounting status is unavailable");
  return (r.data || []).map((row) => ({
    ...row,
    status:
      binding.enabled && binding.connected
        ? row.status === "processing"
          ? "running"
          : row.status
        : row.status === "completed"
          ? "completed"
          : "paused",
  }));
}
