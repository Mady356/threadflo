import { branchTimezone } from "@/lib/threadflo/business-calendar";
import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import { hashPayload, type OperationalActor } from "./operational/authz";
import { checked, db, scope, thread, uuid } from "./intelligence-workspace";
import { intelligenceLocalDB } from "./intelligence-database";
import {
  productionAccess,
  productionCommand,
  productionLocalDB,
  productionRows,
} from "./production-workspace";
import { jobRemaining } from "@/lib/intelligence/reports";
import { DUE_DATE_RULES } from "@/lib/intelligence/workspace";
import type { Command } from "@/lib/production/workspace";

/**
 * production.due_date: change the recorded due date of one sent (active) job.
 * Preparation writes only an immutable proposal. Applying replays the exact
 * Production `revise` command through the Production domain boundary, which
 * commits once per operation ID with a revision check and a job event.
 * Nothing else changes: no stock, issue, receipt, payment, rate or message.
 */
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => ISO.test(s) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
/** The exact Production command. Built in one canonical order so its hash is reproducible. */
export function dueDateCommand(jobId: string, operationId: string, revision: number, due: string): Command {
  return { id: jobId, operationId, revision, action: "revise", payload: { due } };
}
export const dueDateHash = (entity: string, c: Command) => hashPayload({ entity, command: c });
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Dates written explicitly in the user's own words. Relative phrases are never resolved. */
export function explicitDates(text: string) {
  const out = new Set<string>();
  const pad = (n: number) => String(n).padStart(2, "0");
  const add = (y: number, m: number, d: number) => {
    const s = `${y}-${pad(m)}-${pad(d)}`;
    if (validDate(s)) out.add(s);
  };
  for (const m of Array.from(text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g))) add(+m[1], +m[2], +m[3]);
  for (const m of Array.from(text.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g))) add(+m[3], +m[2], +m[1]);
  for (const m of Array.from(text.toLowerCase().matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*,?\s+(\d{4})\b/g)))
    if (MONTHS.includes(m[2])) add(+m[3], MONTHS.indexOf(m[2]) + 1, +m[1]);
  for (const m of Array.from(text.toLowerCase().matchAll(/\b([a-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g)))
    if (MONTHS.includes(m[1])) add(+m[3], MONTHS.indexOf(m[1]) + 1, +m[2]);
  return out;
}
function requireProductionStore() {
  if (intelligenceLocalDB() && !productionLocalDB())
    throw new AuthError("Local Production fixture database is not configured.", 503);
}
async function todayIn(entity: string, businessGroupId: string) {
  const branch = (checked as (r: unknown) => any)(await db().from("company_entities").select("reporting_timezone").eq("id", entity).eq("business_group_id", businessGroupId).maybeSingle());
  return new Intl.DateTimeFormat("en-CA", { timeZone: branchTimezone(branch), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
async function currentJob(actor: OperationalActor, entity: string, id: string) {
  const job = (checked as (r: unknown) => any)(
    await db()
      .from("production_jobs")
      .select("id,status,workspace,workspace_revision,company_entity_id")
      .eq("id", uuid(id))
      .eq("business_group_id", actor.businessGroupId)
      .eq("company_entity_id", entity)
      .maybeSingle(),
  );
  if (!job) throw new AuthError("Job not found in this branch", 404);
  return job;
}
async function karigarName(actor: OperationalActor, worker: string) {
  if (!/^[0-9a-f-]{36}$/i.test(worker || "")) return "No karigar recorded";
  const row = (checked as (r: unknown) => any)(await db().from("external_parties").select("name").eq("id", worker).eq("business_group_id", actor.businessGroupId).maybeSingle());
  return String(row?.name || "Karigar on record");
}
/** Prepare an immutable proposal. No Production record is touched. */
export async function prepareDueDate(
  actor: OperationalActor,
  threadId: string,
  jobId: string,
  due: unknown,
  runId?: string,
) {
  requireProductionStore();
  const chat = await thread(actor, threadId);
  if (chat.archived) throw new AuthError("Unarchive the conversation before preparing changes.", 409);
  await scope(actor, chat.entity_id, "production");
  await productionAccess(actor, chat.entity_id, "revise");
  const job = await currentJob(actor, chat.entity_id, jobId);
  if (!job.workspace || job.status !== "active")
    throw new AuthError("Only sent (active) jobs support a due-date change here. Drafts and finished jobs are edited in Production.", 409);
  if (typeof due !== "string" || !validDate(due)) throw new AuthError("Enter the new due date as a calendar date, for example 2026-10-20.", 400);
  const today = await todayIn(chat.entity_id, actor.businessGroupId);
  if (due < today) throw new AuthError(`Choose a due date on or after today (${today}).`, 400);
  if (due === job.workspace.due) throw new AuthError("That is already the recorded due date. Nothing to change.", 409);
  const operationId = randomUUID(),
    command = dueDateCommand(job.id, operationId, job.workspace_revision, due);
  const before = {
    reference: job.workspace.reference,
    karigar: await karigarName(actor, job.workspace.worker),
    due: job.workspace.due || null,
    pending: jobRemaining(job.workspace).map((r) => `${r.quantity} ${r.unit}`).join(" · ") || "Nothing pending",
    revision: job.workspace_revision,
  };
  const row = (checked as (r: unknown) => any)(
    await db()
      .from("intelligence_proposals")
      .insert({
        business_id: actor.businessId,
        entity_id: chat.entity_id,
        thread_id: chat.id,
        requester: actor.userId,
        capability: "production.due_date",
        record_kind: "job",
        record_id: job.id,
        record_revision: job.workspace_revision,
        operation_id: operationId,
        payload_hash: dueDateHash(chat.entity_id, command),
        basis: { kind: "user_date" },
        before_document: before,
        after_document: { due, command },
        before_totals: { due: before.due },
        after_totals: { due },
        rules: DUE_DATE_RULES,
        ...(runId ? { run_id: runId } : {}),
      })
      .select("*")
      .single(),
  );
  return row;
}
async function recordOutcome(actor: OperationalActor, id: string, status: string, result: Record<string, unknown>) {
  const r = await db().rpc("intelligence_record_outcome", { p_business: actor.businessId, p_actor: actor.userId, p_id: id, p_status: status, p_result: result });
  if (r.error) throw new AuthError("The outcome could not be recorded: " + r.error.message, 409);
  return r.data;
}
async function committedEvent(p: any) {
  // The Production commit writes its event with id = operation ID, in the same transaction.
  const [event] = await productionRows("production_job_events", { id: p.operation_id, production_job_id: p.record_id });
  return event || null;
}
async function load(actor: OperationalActor, id: string) {
  const p = (checked as (r: unknown) => any)(await db().from("intelligence_proposals").select("*").eq("id", uuid(id)).eq("business_id", actor.businessId).maybeSingle());
  if (!p || p.capability !== "production.due_date") throw new AuthError("Proposal not found.", 404);
  if (p.requester !== actor.userId) throw new AuthError("This proposal has not been shared with you.", 403);
  await scope(actor, p.entity_id, "production");
  return p;
}
/** Read-only status. If the Production commit happened but the outcome was lost, record it now. */
export async function dueDateStatus(actor: OperationalActor, id: string) {
  requireProductionStore();
  const p = await load(actor, id);
  if (p.status !== "applied" && (await committedEvent(p))) {
    const job = await currentJob(actor, p.entity_id, p.record_id);
    await recordOutcome(actor, p.id, "applied", { status: "applied", operationId: p.operation_id, jobId: p.record_id, due: p.after_totals.due, revision: job.workspace_revision, recovered: true });
    return load(actor, id);
  }
  return p;
}
export async function applyDueDate(actor: OperationalActor, id: string, expectedHash: unknown) {
  requireProductionStore();
  let p = await load(actor, id);
  await thread(actor, p.thread_id);
  if (p.status === "applied") return p;
  // A lost response is recovered by the same operation ID, never a new one.
  if (await committedEvent(p)) return dueDateStatus(actor, id);
  if (p.status !== "ready") throw new AuthError("This proposal can no longer be applied. Prepare a new one.", 409);
  if (typeof expectedHash !== "string" || expectedHash !== p.payload_hash || p.rules !== DUE_DATE_RULES)
    throw new AuthError("approval_tampered_or_rules_changed: the approved change does not match the prepared proposal.", 409);
  if (Date.parse(p.expires_at) < Date.now()) {
    await recordOutcome(actor, p.id, "expired", { status: "expired" });
    return load(actor, id);
  }
  // Current authority, not the authority at preparation time.
  await productionAccess(actor, p.entity_id, "revise");
  const job = await currentJob(actor, p.entity_id, p.record_id);
  const command = dueDateCommand(p.record_id, p.operation_id, p.record_revision, p.after_totals.due);
  if (dueDateHash(p.entity_id, command) !== p.payload_hash)
    throw new AuthError("approval_tampered_or_rules_changed: the stored command does not match its approval hash.", 409);
  if (job.workspace_revision !== p.record_revision || job.status !== "active" || (job.workspace?.due || null) !== p.before_totals.due) {
    // A concurrent approval of this same operation may have just committed.
    if (await committedEvent(p)) return dueDateStatus(actor, id);
    await recordOutcome(actor, p.id, "stale", { status: "stale", reason: "The job changed after this proposal was prepared." });
    return load(actor, id);
  }
  let committed: any;
  try {
    committed = await productionCommand(actor, p.entity_id, command);
  } catch (e) {
    if (e instanceof AuthError && e.status === 409) {
      await recordOutcome(actor, p.id, "stale", { status: "stale", reason: "Production rejected the change because the job changed." });
      return load(actor, id);
    }
    // Outcome unknown (for example storage timeout): leave the proposal ready; Check status recovers it.
    throw e;
  }
  await recordOutcome(actor, p.id, "applied", {
    status: "applied",
    operationId: p.operation_id,
    jobId: p.record_id,
    due: committed?.job?.due ?? p.after_totals.due,
    revision: committed?.job?.revision ?? null,
    recordedAt: committed?.recordedAt ?? null,
  });
  p = await load(actor, id);
  return p;
}
export async function discardDueDate(actor: OperationalActor, id: string) {
  const p = await load(actor, id);
  if (p.status !== "ready") throw new AuthError("Only a proposal that is ready can be discarded.", 409);
  checked(await db().from("intelligence_proposals").update({ status: "discarded" }).eq("id", p.id).eq("status", "ready"));
  return load(actor, id);
}
