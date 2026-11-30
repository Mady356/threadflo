import { sourceMigrationEnabled } from "./access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { SyncJobRow } from "../types";
/** Recheck saved owner, branch/company and source scope at device dispatch time. */
export async function migrationDispatchAllowed(
  job: SyncJobRow,
  db = createSupabaseAdminClient(),
) {
  if (!await sourceMigrationEnabled(job.business_id, db)) return false;
  const table =
    job.entity_type === "opening_advance_check" ||
    job.idempotency_key?.startsWith("advance:")
      ? "bridge_advance_applications"
      : "bridge_historical_events";
  if (!job.entity_id || !job.connection_id || !job.connection_scope)
    return false;
  const event = await db
    .from(table)
    .select("actor_id,company_id,status,snapshot")
    .eq("business_id", job.business_id)
    .eq("id", job.entity_id)
    .maybeSingle();
  if (event.error || !event.data || event.data.status === "verified")
    return false;
  const snapshot = event.data.snapshot;
  if (
    snapshot.connectionId !== job.connection_id ||
    snapshot.connectionScope !== job.connection_scope
  )
    return false;
  const owner = await db
    .from("user_profiles")
    .select("role")
    .eq("business_id", job.business_id)
    .eq("user_id", event.data.actor_id)
    .maybeSingle();
  if (owner.error || !["owner", "admin"].includes(owner.data?.role || ""))
    return false;
  const scope = await db.rpc("bridge_migration_scope", {
    p_business: job.business_id,
    p_company: event.data.company_id,
  });
  return !scope.error;
}
