import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { connectionScope } from "./connection-scope";
import { getBridgeStore } from "./store";
import { BridgeError } from "./service";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";

export type SourceKind = "customer" | "supplier" | "product";
export type SourceRecord = {
  id: string; kind: SourceKind; source_id: string; source_version: string;
  evidence: { name: string; gstin?: string; unit?: string };
  decision: "pending" | "linked" | "excluded"; canonical_id: string | null;
};
export const sourceOperationKinds: Record<string, SourceKind> = { get_customers: "customer", get_suppliers: "supplier", get_items: "product" };

export async function canonicalIdentityChoices(ctx: BridgeContext, kind: string, search: string, entity?: string) {
  if (!ctx.canManage) throw new BridgeError("Owner or admin required.", 403);
  if (getBridgeStore().kind !== "supabase") return [];
  const table = { customer: "customers", supplier: "external_parties", product: "products", location: "inventory_locations" }[kind];
  if (!table) throw new BridgeError("Unknown identity kind.");
  const db = createSupabaseAdminClient();
  const group = await db.from("business_groups").select("id").eq("auth_business_id", ctx.businessId).single();
  if (group.error || !group.data) throw new BridgeError("Business scope unavailable.", 409);
  const column = kind === "product" ? "title" : "name";
  let query = db.from(table).select(`id,${column}${kind === "product" ? ",product_type" : ""}`).eq("business_group_id", group.data.id);
  if (kind === "location" && entity) query = query.eq("company_entity_id", entity);
  if (kind === "supplier") query = query.in("party_type", ["supplier", "manufacturer"]);
  if (search.trim()) query = query.ilike(column, `%${search.trim().slice(0,100).replace(/[\\%_]/g, "\\$&")}%`);
  const { data, error } = await query.order(column).limit(25);
  if (error) throw new BridgeError("Cannot load canonical identities.", 409);
  return (data ?? []).map(row => { const r = row as unknown as Record<string, string>; return { id: r.id, name: kind === "product" ? `${r[column]} · ${r.product_type || "classification unavailable"}` : r[column] }; });
}

async function connection(ctx: BridgeContext, id: string) {
  const [c] = await getBridgeStore().select<ErpConnectionRow>("erp_connections", { business_id: ctx.businessId, id, disconnected_at: null });
  if (!c || c.provider !== "tally") throw new BridgeError("Tally connection not found.", 404);
  return c;
}

export function validateSourceRecords(input: unknown) {
  if (!Array.isArray(input) || input.length > 10000) throw new BridgeError("Invalid or oversized source collection.", 409);
  const seen = new Set<string>();
  for (const r of input) {
    if (!r || typeof r !== "object" || typeof r.sourceId !== "string" || !r.sourceId || typeof r.name !== "string" || !r.name || !/^\d+$/.test(String(r.sourceVersion ?? ""))) throw new BridgeError("Source records need stable GUIDs and versions before identity review.", 409);
    if (seen.has(r.sourceId)) throw new BridgeError("Duplicate source identity in collection.", 409);
    seen.add(r.sourceId);
  }
  return input;
}

export async function stageSourceRecords(c: ErpConnectionRow, job: SyncJobRow, data: Record<string, unknown>) {
  const kind = sourceOperationKinds[job.operation];
  if (!kind) return;
  const records = validateSourceRecords(kind === "product" ? data.items : data.identities);
  if (!c.config.companyGuid) throw new BridgeError("Verify the selected Tally company with Read Tally masters before saving a snapshot.", 409, "tally_company_unpinned");
  if (getBridgeStore().kind !== "supabase") return; // Demo cannot certify a real baseline.
  if (!job.connection_scope || job.connection_scope !== connectionScope(c)) throw new BridgeError("Source connection changed.", 409);
  const { error } = await createSupabaseAdminClient().rpc("bridge_stage_source_records", { p_business: c.business_id, p_job: job.id, p_scope: job.connection_scope, p_kind: kind, p_records: records });
  if (error) throw new BridgeError("Source snapshot could not be staged. Verify company GUID, source versions and migration 058.", 409);
}

export async function identityReviewState(ctx: BridgeContext, id: string) {
  const c = await connection(ctx, id);
  const s = getBridgeStore(), scope = connectionScope(c);
  const [snapshots, baselines] = await Promise.all([
    s.select<{ kind: SourceKind; record_ids: string[] }>("bridge_source_snapshots", { business_id: ctx.businessId, connection_id: id, connection_scope: scope }),
    s.select<{ id: string; approved_at: string }>("bridge_reconciliation_baselines", { business_id: ctx.businessId, connection_id: id, connection_scope: scope }, { order: [{ column: "approved_at", ascending: false }], limit: 1 }),
  ]);
  const filter = { business_id: ctx.businessId, connection_id: id, connection_scope: scope };
  // Pending first, bounded page: reviewing the first 100 exposes the next 100.
  // Counts and approval consider every snapshot, not just the visible page.
  const [rows, pending] = snapshots.length ? await Promise.all([
    s.select<SourceRecord>("bridge_current_source_records", filter, { order: [{ column: "decision", ascending: false }, { column: "created_at", ascending: true }, { column: "id", ascending: true }], limit: 100 }),
    s.count("bridge_current_source_records", { ...filter, decision: "pending" }),
  ]) : [[], 0] as [SourceRecord[], number];
  const kinds = ["customer","supplier","product"] as const;
  const counts = await Promise.all(kinds.map(async kind => ({kind,
    pending: await s.count("bridge_current_source_records",{...filter,kind,decision:"pending"}),
    matched: await s.count("bridge_current_source_records",{...filter,kind,decision:"linked"}),
  })));
  const unresolved = await Promise.all(kinds.map(kind => s.select<SourceRecord>("bridge_current_source_records",{...filter,kind,decision:"pending"},{order:[{column:"created_at",ascending:true},{column:"id",ascending:true}],limit:1})));
  return { company: String(c.config.company ?? "Not selected"), companyGuid: c.config.companyGuid ?? null, snapshots: snapshots.map(s => ({ kind: s.kind, count: s.record_ids.length })), rows, unresolved: unresolved.flat(), counts, total: snapshots.reduce((n,s) => n+s.record_ids.length,0), pending, baseline: baselines[0] ?? null, databaseAvailable: s.kind === "supabase" };
}

export async function reviewIdentity(ctx: BridgeContext, connectionId: string, body: Record<string, unknown>) {
  if (!ctx.canManage || !ctx.userId) throw new BridgeError("An owner or admin must review identities.", 403);
  if (getBridgeStore().kind !== "supabase") throw new BridgeError("A canonical database is required. Demo cannot approve identities.", 409);
  const c = await connection(ctx, connectionId);
  const common = { p_business: ctx.businessId, p_actor: ctx.userId, p_scope: connectionScope(c) };
  let response;
  if (body.action === "approve_baseline" && body.confirm === true) {
    response = await createSupabaseAdminClient().rpc("bridge_approve_identity_baseline", { ...common, p_connection: c.id });
  } else if (body.action === "review" && body.confirm === true && typeof body.recordId === "string" && ["linked", "excluded"].includes(String(body.decision))) {
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length < 3 || note.length > 1000) throw new BridgeError("Enter a verification or exclusion reason between 3 and 1000 characters.", 400);
    if (body.decision === "linked" && (typeof body.canonicalId !== "string" || !body.canonicalId.trim())) throw new BridgeError("Choose the verified existing Threadflo record before linking.", 400);
    // Do not permit a record from a different connection to be reviewed here.
    const [record] = await getBridgeStore().select<SourceRecord>("bridge_source_records", { business_id: ctx.businessId, connection_id: c.id, id: body.recordId });
    if (!record) throw new BridgeError("Source record not found.", 404);
    response = await createSupabaseAdminClient().rpc("bridge_review_source_record", { ...common, p_record: body.recordId, p_decision: body.decision, p_canonical: body.decision === "linked" ? body.canonicalId : null, p_note: note });
  } else throw new BridgeError("An explicit identity decision and confirmation are required.");
  if (response.error) {
    const messages: Record<string, string> = {
      review_decision_and_reason_required: "Enter a verification or exclusion reason of at least 3 characters.",
      approved_identity_immutable: "This identity already has an approved decision and cannot be reassigned. Refresh the review to see it.",
      source_snapshot_superseded: "A newer Tally master snapshot replaced this record. Refresh the review and verify the current record.",
      source_scope_changed: "The Tally company or connection changed. Read Tally masters again before reviewing identities.",
      canonical_identity_outside_business: "The selected Threadflo record is unavailable in this business. Search again and verify the correct record.",
      source_record_not_found: "This source record is no longer available. Refresh the review.",
      unreviewed_identities: "Review all pending master identities before approving the baseline.",
      all_master_snapshots_required: "Read all three Tally master collections before approving the baseline.",
      verified_company_required: "Verify the selected Tally company with Read Tally masters before approving the baseline.",
      identity_review_not_authorised: "An owner or admin in this business must review identities.",
      baseline_not_authorised: "An owner or admin in this business must approve the baseline.",
    };
    const code = Object.keys(messages).find(key => new RegExp(`\\b${key}\\b`).test(response.error.message ?? ""));
    throw new BridgeError(code ? messages[code] : "Identity review could not be confirmed. Refresh the review to check its current state before trying again.", 409);
  }
  return response.data;
}

