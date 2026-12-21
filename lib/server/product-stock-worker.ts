import { randomUUID } from "node:crypto";
import { configuredPilot, requirePilot } from "./merchant-agent-pilot";
import { intelligenceLocalDB } from "./intelligence-database";
import { AuthError } from "./auth";
import { checked, db } from "./intelligence-workspace";
import { assertLocation, observeStockScope, stockCatalogue, stockSelection } from "./product-stock";
import { adminRole } from "./sales-workspace";
import type { OperationalActor } from "./operational/authz";
import type { AppRole } from "@/lib/auth-types";

type Run = { id: string; business_id: string; entity_id: string; location_id: string; actor_id: string; status: string;
  cursor_subject: string; cursor_unit: string; checked_count: number; failure_count: number; created_at: string; automatic: boolean; mode: string; dirty_after: string | null };

export async function enqueueStockRun(actor: OperationalActor, entity: string, location: string) {
  requirePilot("stock", actor.businessId);
  if (!adminRole(actor.role)) throw new AuthError("Monitoring requires a branch manager.", 403);
  await assertLocation(actor, entity, location);
  return { id: checked(await db().rpc("product_stock_enqueue", { p_business: actor.businessId, p_entity: entity, p_location: location, p_actor: actor.userId })) };
}

export async function readStockRuns(actor: OperationalActor, entity: string, location: string) {
  await assertLocation(actor, entity, location);
  return checked(await db().from("product_stock_runs").select("id,status,checked_count,failure_count,created_at,finished_at")
    .eq("business_id", actor.businessId).eq("entity_id", entity).eq("location_id", location).order("created_at", { ascending: false }).limit(5));
}

async function currentRunActor(run: Run): Promise<OperationalActor> {
  const [profileResult, branchResult] = await Promise.all([
    db().from("user_profiles").select("role,business_id").eq("user_id", run.actor_id).eq("business_id", run.business_id).maybeSingle(),
    db().from("company_entities").select("business_group_id").eq("id", run.entity_id).maybeSingle(),
  ]);
  const profile = checked(profileResult) as { role: AppRole } | null;
  const branch = checked(branchResult) as { business_group_id: string } | null;
  if (!profile || !branch || !adminRole(profile.role)) throw new AuthError("The monitoring operator no longer has access.", 403);
  const group = checked(await db().from("business_groups").select("id,auth_business_id,is_demo").eq("id", branch.business_group_id).maybeSingle()) as { id: string; auth_business_id: string; is_demo: boolean } | null;
  if (!group || (group.id !== run.business_id && group.auth_business_id !== run.business_id)) throw new AuthError("The monitoring branch is unavailable.", 403);
  const actor = { userId: run.actor_id, businessId: run.business_id, businessGroupId: group.id, role: profile.role, isDemo: group.is_demo };
  await assertLocation(actor, run.entity_id, run.location_id);
  if (run.automatic) {
    const settings = checked(await db().from("product_stock_reviews").select("settings").eq("business_id", actor.businessId)
      .eq("entity_id", run.entity_id).eq("audience", "branch").eq("subject", "*").order("revision", { ascending: false }).limit(1).maybeSingle()) as { settings: { monitoring?: boolean } } | null;
    if (settings?.settings.monitoring !== true) throw new AuthError("Periodic monitoring is no longer approved.", 403);
  }
  return actor;
}

/** At most one bounded page. The next claim is fairly ordered with other locations. */
export async function runStockBatch(options: { only?: string; size?: number; signal?: AbortSignal } = {}) {
  if (!configuredPilot().stock) throw new AuthError("Agent unavailable.", 404);
  if (!options.only && !intelligenceLocalDB()) throw new AuthError("A scoped run is required.", 403);
  if (options.signal?.aborted || process.env.PRODUCT_STOCK_MONITOR_PAUSED === "1") return null;
  const lease = randomUUID();
  const row = checked(await db().rpc("product_stock_claim", { p_lease: lease, p_only: options.only ?? null })) as unknown as Run | null;
  if (!row) return null;
  requirePilot("stock", row.business_id);
  let subject = row.cursor_subject, unit = row.cursor_unit, checkedCount = 0;
  let disposition = "yield";
  let reason: "authorization" | "storage" | undefined;
  try {
    const size = Math.min(12, Math.max(1, options.size ?? 6));
    const actor = await currentRunActor(row);
    const page = await stockCatalogue(actor, row.entity_id, row.location_id, [subject, unit], size + 1, true, row.mode === "dirty" && row.dirty_after ? { after: row.dirty_after, through: row.created_at } : undefined);
    for (const choice of page.slice(0, size)) {
      if (options.signal?.aborted) break;
      const current = await currentRunActor(row);
      const selection = stockSelection({ ...choice, entity: row.entity_id, location: row.location_id });
      await observeStockScope(current, selection, new Date(), { run: row.id, lease });
      subject = choice.subject; unit = choice.unit; checkedCount++;
    }
    if (!options.signal?.aborted && page.length <= size) disposition = "complete";
  } catch (error) {
    disposition = error instanceof AuthError && error.status === 403 ? "paused" : "retry";
    reason = disposition === "paused" ? "authorization" : "storage";
  }
  const released = checked(await db().rpc("product_stock_finish", {
    p_id: row.id, p_lease: lease, p_disposition: disposition, p_subject: subject, p_unit: unit,
  }));
  return { id: row.id, disposition: released ? disposition : "lease_lost", checked: checkedCount, ...(reason && { reason }) };
}

export async function scheduleStockReviews(limit = 20) {
  if (!configuredPilot().stock) throw new AuthError("Agent unavailable.", 404);
  if (!intelligenceLocalDB()) throw new AuthError("Scheduling is local only.", 403);
  if (process.env.PRODUCT_STOCK_MONITOR_PAUSED === "1") return 0;
  return checked(await db().rpc("product_stock_schedule", { p_limit: Math.min(50, Math.max(1, limit)) }));
}
