import { AuthError } from "@/lib/server/auth";
import { passportActor, passportLocalDB } from "@/lib/server/passport-database";
import { productionActor, productionLocalDB } from "@/lib/server/production-workspace";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { canShare } from "@/lib/share/policy";
import type { ShareIntent, ShareSourceType } from "@/lib/share/types";

/**
 * Server-side authority for every export. The UI hides options a role can't
 * use, but this is what decides: the user, their business, the record's
 * business, and the share permission for that format.
 */

import type { OperationalActor } from "@/lib/server/operational/authz";

export type ShareActor = { userId: string; businessGroupId: string; role: string; deviceLocal: boolean; operational: OperationalActor | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function shareActor(request: Request): Promise<ShareActor> {
  if (passportLocalDB()) {
    // Isolated passport test server (same identity the passport routes use).
    const a = await passportActor(request);
    return { userId: a.userId, businessGroupId: a.businessGroupId, role: a.role, deviceLocal: false, operational: a };
  }
  if (hasSupabaseAdminClient() || productionLocalDB()) {
    const a = await productionActor(request);
    return { userId: a.userId, businessGroupId: a.businessGroupId, role: a.role, deviceLocal: false, operational: a };
  }
  // Local development without a database: records live on this device only.
  if (process.env.NODE_ENV !== "production" && /(?:^|;\s*)satvaseekr_dev_auth=1/.test(request.headers.get("cookie") || "")) {
    return { userId: "local-device", businessGroupId: "local-device", role: "owner", deviceLocal: true, operational: null };
  }
  throw new AuthError("Sign in to share.", 401);
}

const TABLE: Partial<Record<ShareSourceType, string>> = {
  purchase: "purchase_entries",
  sale: "sale_entries",
  production_job: "production_jobs",
  product: "products",
};

async function rowInGroup(table: string, id: string, group: string) {
  const local = productionLocalDB() || passportLocalDB();
  if (local) {
    const r = await local.query(`select id from public.${table} where id = $1 and business_group_id = $2 limit 1`, [id, group]);
    return (r.rowCount ?? 0) > 0;
  }
  const { data, error } = await createSupabaseAdminClient().from(table).select("id").eq("id", id).eq("business_group_id", group).maybeSingle();
  if (error) throw new AuthError("Couldn't check this record. Try again.", 503);
  return Boolean(data);
}

/** Throws unless this actor may export this record in this format. */
export async function authorizeShare(actor: ShareActor, source: ShareSourceType, sourceId: string, intent: ShareIntent) {
  if (!canShare(actor.role as never, source, intent)) throw new AuthError("Your role can't share this.", 403);
  if (actor.deviceLocal) return { verified: "device_local" as const };
  const table = TABLE[source];
  if (!table) return { verified: "role_only" as const }; // stock views and reports are scoped by their own queries
  if (!UUID.test(sourceId) || !(await rowInGroup(table, sourceId, actor.businessGroupId))) throw new AuthError("Record not found.", 404);
  return { verified: "record" as const };
}

/** Export audit in the existing activity log. Never a recipient or delivery claim. */
export async function auditShare(actor: ShareActor, p: { source: ShareSourceType; sourceId: string; intent: ShareIntent; format: string; files: number; phase: "prepared" | "handoff" | "failed"; outcome?: string }) {
  if (actor.deviceLocal) return;
  const row = {
    business_group_id: actor.businessGroupId,
    entity_type: p.source,
    entity_id: UUID.test(p.sourceId) ? p.sourceId : null,
    action: `share.${p.phase}`,
    actor_user_id: UUID.test(actor.userId) ? actor.userId : null,
    summary: `${p.intent} as ${p.format}${p.files ? ` · ${p.files} file${p.files === 1 ? "" : "s"}` : ""}${p.outcome ? ` · ${p.outcome}` : ""}`.slice(0, 300),
  };
  const local = productionLocalDB();
  try {
    if (passportLocalDB()) return; // the passport fixture has no activity log
    if (local) await local.query("insert into activity_log(business_group_id, entity_type, entity_id, action, actor_user_id, summary) values ($1,$2,$3,$4,$5,$6)", Object.values(row));
    else await createSupabaseAdminClient().from("activity_log").insert(row);
  } catch {
    // Auditing must not block a share the user is entitled to.
  }
}
