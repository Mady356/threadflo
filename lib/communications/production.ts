import type { Job } from "@/lib/production/workspace";
import { COPY, type JobIssuedFacts, type ReceiptFacts } from "./copy";
import {
  businessName, currentConnection, enqueue, ensureConversation, linkRecord, ruleFor, verifiedContactForParty,
} from "./core";
import type { CommsDB } from "./db";
import { automationsAllowed } from "./automation-policy";

/**
 * Production adapter — the first business module wired to Communications.
 *
 * Reads Production's committed state (production_jobs.workspace, the
 * production_job_events log). It never writes Production records: receipts,
 * acceptance, custody and payments stay in the Production domain service.
 */

export type ProductionEvent = {
  eventId: string; // production_job_events.id (= the Production operation id)
  group: string;
  action: string; // "issue" | "receive" | ...
  job: Job; // the committed snapshot when called from the commit; current state from the sweep
  payload: Record<string, any>;
  at: string;
  snapshot: "commit" | "current";
};

const pending = (o: Job["outputs"][number]) => Math.max(0, Math.round((o.quantity - o.returned) * 1000) / 1000);

export type EligibleJob = {
  id: string;
  reference: string;
  process: string;
  title: string;
  due: string | null;
  pending: number;
  unit: string | null; // null when outputs use different units
  outputs: { id: string; name: string; unit: string; pending: number }[];
  openReady: number;
};

/** Active jobs with pieces still with this worker, from Production's own record. */
export async function eligibleJobs(db: CommsDB, group: string, partyId: string): Promise<EligibleJob[]> {
  const rows = await db.select<{ id: string; workspace: Job }>("production_jobs", { business_group_id: group, assigned_party_id: partyId, status: "active", workspace: { isNull: false } }, { columns: "id,workspace", order: [["created_at", "asc"]], limit: 200 });
  const jobs = rows.map((r) => r.workspace).filter((j) => j && j.status === "active" && j.worker === partyId);
  const open = await openReadiness(db, group, jobs.map((j) => j.id));
  return jobs
    .map((j) => {
      const outputs = j.outputs.map((o) => ({ id: o.id, name: o.name, unit: o.unit, pending: pending(o) })).filter((o) => o.pending > 0);
      const units = new Set(outputs.map((o) => o.unit));
      return {
        id: j.id,
        reference: j.reference,
        process: j.process,
        title: [j.process, outputs[0]?.name].filter(Boolean).join(" · "),
        due: j.due || null,
        pending: outputs.reduce((n, o) => n + o.pending, 0),
        unit: units.size === 1 ? outputs[0].unit : null,
        outputs,
        openReady: open.get(j.id) || 0,
      };
    })
    .filter((j) => j.pending > 0)
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
}

/** Confirmed, not-yet-received readiness per job. */
export async function openReadiness(db: CommsDB, group: string, jobIds: string[]) {
  const map = new Map<string, number>();
  if (!jobIds.length) return map;
  const rows = await db.select<{ job_id: string; quantity: string; fulfilled_quantity: string }>("comms_declarations", { business_group_id: group, job_id: { in: jobIds }, status: "confirmed", closed_at: null }, { columns: "job_id,quantity,fulfilled_quantity" });
  for (const r of rows) map.set(r.job_id, (map.get(r.job_id) || 0) + Number(r.quantity) - Number(r.fulfilled_quantity));
  return map;
}

export function jobIssuedFacts(job: Job, shop: string): JobIssuedFacts {
  return {
    shop,
    reference: job.reference,
    process: job.process,
    items: job.outputs.map((o) => ({ name: o.name, quantity: o.quantity, unit: o.unit })),
    materials: job.inputs.map((m) => ({ name: m.name, quantity: m.quantity, unit: m.unit })),
    transformation: job.mode === "different",
    due: job.due || null,
    rate: { agreed: job.rate.status === "agreed" && job.rate.rate !== null, rate: job.rate.rate, basis: job.rate.basis },
    instructions: job.instructions || "",
  };
}

export function receiptFacts(job: Job, lines: { outputId: string; quantity: unknown; held?: unknown }[], shop: string): ReceiptFacts {
  const rows = lines
    .map((l) => {
      const o = job.outputs.find((x) => x.id === l.outputId);
      const received = Number(l.quantity) || 0;
      const held = Math.min(received, Number(l.held) || 0);
      return o && received > 0 ? { name: o.name, unit: o.unit, received, accepted: Math.round((received - held) * 1000) / 1000, held } : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  return {
    shop,
    reference: job.reference,
    lines: rows,
    remaining: job.outputs.map((o) => ({ name: o.name, unit: o.unit, quantity: pending(o) })),
  };
}

/**
 * Projects one committed Production event. Idempotent: called after the
 * commit and again by the catch-up sweep; outbox dedupe keys and
 * comms_source_events make the second call a no-op.
 */
export async function projectProductionEvent(db: CommsDB, ev: ProductionEvent): Promise<string> {
  if (!automationsAllowed()) return "automations_disabled";
  if (ev.action !== "issue" && ev.action !== "receive") return "ignored";
  const [done] = await db.select("comms_source_events", { id: ev.eventId }, { limit: 1 });
  if (done) return "already_projected";
  const connection = await currentConnection(db, ev.group);
  if (!connection || connection.status !== "active") {
    await db.insert("comms_source_events", { id: ev.eventId, business_group_id: ev.group, source_type: `production.${ev.action}`, record_id: ev.job.id, outcome: "no_connection" }, { onConflict: ["id"], ignoreDuplicates: true });
    return "no_connection";
  }
  const shop = await businessName(db, ev.group);
  const contact = ev.job.worker ? await verifiedContactForParty(db, ev.group, ev.job.worker) : null;
  const conversation = contact ? await ensureConversation(db, ev.group, contact.id, "production") : null;
  // Never announce work recorded before this business connected WhatsApp.
  const before = new Date(ev.at).getTime() < new Date(connection.created_at).getTime() ? "before_connection" : null;
  const record = { type: "production_job" as const, id: ev.job.id, reference: ev.job.reference };

  if (ev.action === "issue") {
    const rule = await ruleFor(db, ev.group, "production.job_issued");
    const facts = jobIssuedFacts(ev.job, shop);
    const row = await enqueue(db, {
      group: ev.group, connection, contact, conversation, partyId: ev.job.worker, purpose: "automation", rule, ruleKey: "production.job_issued",
      spec: { kind: "auto", rule: "production.job_issued", body: COPY.en.jobIssued(facts), params: COPY.en.jobIssuedParams(facts) },
      dedupeKey: `production.job_issued:${ev.eventId}`, record, suppress: before,
    });
    if (conversation) await linkRecord(db, ev.group, { conversationId: conversation.id, messageId: row.message_id, recordType: "production_job", recordId: ev.job.id, reference: ev.job.reference, relation: "job_issued", dedupeKey: `link:job_issued:${ev.eventId}` });
    await db.insert("comms_source_events", { id: ev.eventId, business_group_id: ev.group, source_type: "production.issue", record_id: ev.job.id, outcome: row.status }, { onConflict: ["id"], ignoreDuplicates: true });
    return row.status;
  }

  const lines = Array.isArray(ev.payload?.lines) ? ev.payload.lines : [];
  const facts = receiptFacts(ev.job, lines, shop);
  if (!facts.lines.length) {
    await db.insert("comms_source_events", { id: ev.eventId, business_group_id: ev.group, source_type: "production.receive", record_id: ev.job.id, outcome: "nothing_received" }, { onConflict: ["id"], ignoreDuplicates: true });
    return "nothing_received";
  }
  const rule = await ruleFor(db, ev.group, "production.receipt_recorded");
  const row = await enqueue(db, {
    group: ev.group, connection, contact, conversation, partyId: ev.job.worker, purpose: "automation", rule, ruleKey: "production.receipt_recorded",
    spec: { kind: "auto", rule: "production.receipt_recorded", body: COPY.en.receipt(facts), params: COPY.en.receiptParams(facts) },
    dedupeKey: `production.receipt_recorded:${ev.eventId}`, record, suppress: before,
  });
  if (conversation) await linkRecord(db, ev.group, { conversationId: conversation.id, messageId: row.message_id, recordType: "production_job", recordId: ev.job.id, reference: ev.job.reference, relation: "receipt_recorded", dedupeKey: `link:receipt:${ev.eventId}` });
  // Received pieces fulfil earlier "ready" declarations, exactly once per event.
  const received = facts.lines.reduce((n, l) => n + l.received, 0);
  await db.rpcValue("comms_apply_production_receipt", { p_event_id: ev.eventId, p_group: ev.group, p_job: ev.job.id, p_received: received });
  return row.status;
}

/** Catch-up for events whose post-commit projection didn't run (crash, deploy). */
export async function sweepProductionEvents(db: CommsDB, opts: { sinceHours?: number; limit?: number } = {}) {
  if (!automationsAllowed()) return 0;
  const since = new Date(Date.now() - (opts.sinceHours ?? 72) * 3600 * 1000).toISOString();
  const events = await db.rpcRows<{ event_id: string; event_type: string; event_data: any; created_at: string; job_id: string; business_group_id: string; workspace: Job }>("comms_unprojected_production_events", { p_since: since, p_limit: opts.limit ?? 50 });
  let projected = 0;
  for (const e of events) {
    try {
      await projectProductionEvent(db, {
        eventId: e.event_id, group: e.business_group_id, action: e.event_type, job: e.workspace,
        payload: e.event_data?.payload || {}, at: new Date(e.created_at).toISOString(), snapshot: "current",
      });
      projected++;
    } catch (err) {
      console.error("[communications] production sweep", { event: e.event_id, error: (err as Error).message });
    }
  }
  return projected;
}
