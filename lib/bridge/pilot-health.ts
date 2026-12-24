import "server-only";

import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { friendlyError } from "./messages";
import { summarisePilots, type PilotHealthRows } from "./pilot-health-model";

export { summarisePilots } from "./pilot-health-model";
export type { PilotHealth } from "./pilot-health-model";

const WEEK_MS = 7 * 86400_000;
const JOB_LIMIT = 5000;

/**
 * Operator-only, cross-business read of Bridge health for the founders' pilot
 * page. Reads counts and statuses only: no label contents, vouchers, secrets
 * or error messages leave the database.
 */
export async function loadPilotHealth(now = Date.now()) {
  if (!hasSupabaseAdminClient()) return { configured: false as const };
  const db = createSupabaseAdminClient();
  const since = new Date(now - WEEK_MS).toISOString();
  const [devices, connections, printJobs, syncJobs] = await Promise.all([
    db.from("bridge_devices").select("id,business_id,name,os,bridge_version,last_seen_at,revoked_at").is("revoked_at", null).limit(500),
    db.from("erp_connections").select("id,business_id,provider,display_name,status,last_error_code,last_sync_at").is("disconnected_at", null).limit(500),
    db.from("print_jobs").select("business_id,status,error_code,quantity,labels_printed,created_at,completed_at").gte("created_at", since).order("created_at", { ascending: false }).limit(JOB_LIMIT),
    db.from("sync_jobs").select("business_id,status,error_code,direction,created_at,completed_at").gte("created_at", since).order("created_at", { ascending: false }).limit(JOB_LIMIT),
  ]);
  const failed = [devices, connections, printJobs, syncJobs].find((r) => r.error);
  if (failed?.error) throw new Error(`Bridge pilot health could not be read: ${failed.error.message}`);
  const businessIds = [...new Set([...(devices.data || []), ...(connections.data || []), ...(printJobs.data || []), ...(syncJobs.data || [])].map((row) => String(row.business_id)))];
  if (businessIds.length === 0) return { configured: true as const, pilots: [], truncated: false };
  const [businesses, groups] = await Promise.all([
    db.from("businesses").select("id,name").in("id", businessIds),
    db.from("business_groups").select("auth_business_id,is_demo").in("auth_business_id", businessIds),
  ]);
  if (businesses.error || groups.error) throw new Error("Bridge pilot businesses could not be read.");
  const rows: PilotHealthRows = {
    businesses: (businesses.data || []).map((b) => ({ id: String(b.id), name: String(b.name), isDemo: (groups.data || []).some((g) => g.auth_business_id === b.id && g.is_demo) })),
    devices: (devices.data || []) as PilotHealthRows["devices"],
    connections: (connections.data || []) as PilotHealthRows["connections"],
    printJobs: (printJobs.data || []) as PilotHealthRows["printJobs"],
    syncJobs: (syncJobs.data || []) as PilotHealthRows["syncJobs"],
  };
  return {
    configured: true as const,
    pilots: summarisePilots(rows, now, (code) => friendlyError(code).title),
    truncated: (printJobs.data?.length || 0) >= JOB_LIMIT || (syncJobs.data?.length || 0) >= JOB_LIMIT,
  };
}
