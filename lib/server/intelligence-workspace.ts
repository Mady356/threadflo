import { AuthError } from "./auth";
import { ASK_OFF_MESSAGE, askSwitchedOn } from "@/lib/intelligence/ask-switch";
import {
  requireOperationalActor,
  type OperationalActor,
} from "./operational/authz";
import { adminRole, UUID } from "./sales-workspace";
import { intelligenceDB, intelligenceLocalDB } from "./intelligence-database";
import { headers } from "next/headers";
import { timingSafeEqual } from "node:crypto";
import { canAccessFunction, type FunctionKey } from "@/lib/function-access";
import {
  INTELLIGENCE_RULES,
  previewDelivery,
  recordedSales,
  validateReport,
  type ReportDefinition,
} from "@/lib/intelligence/workspace";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { intelligencePlan } from "./vision-provider";
import { executeReport, reportSnapshot, allRows, ClarificationNeeded } from "./intelligence-reports";
import type { IntelligencePlan } from "./vision-provider";
import type { Definition, ReportResult } from "@/lib/intelligence/reports";
import { CAPABILITIES, RUN_LIMITS, capabilityFor } from "@/lib/intelligence/capabilities";
import { hashPayload } from "./operational/authz";
import { AsyncLocalStorage } from 'node:async_hooks';

// Read-request lifetime only: role/branch revocations are rechecked on the next request.
const permissionReads = new AsyncLocalStorage<Map<string, Promise<any>>>();
export function withIntelligenceReadCache<T>(work: () => Promise<T>) {
  return permissionReads.run(new Map(), work);
}
function permissionRead<T>(key: string, work: () => Promise<T>): Promise<T> {
  const cache = permissionReads.getStore();
  if (!cache) return work();
  if (!cache.has(key)) cache.set(key, work());
  return cache.get(key)!;
}
async function permissionRows(actor: OperationalActor) {
  return permissionRead(JSON.stringify([actor.userId, actor.businessId, actor.businessGroupId, actor.role]), async () => {
    const [entities, grants] = await Promise.all([
      db().from('company_entities').select('id').eq('business_group_id', actor.businessGroupId),
      db().from('entity_access').select('company_entity_id,permissions').eq('user_id', actor.userId),
    ]);
    return {entities: checked(entities), grants: checked(grants)};
  });
}

export const db = intelligenceDB;
export async function allowedEntities(
  actor: OperationalActor,
): Promise<string[]> {
  const {entities, grants} = await permissionRows(actor);
  return entities
    .filter(
      (e) =>
        !grants.some(
          (g) => g.company_entity_id === e.id && g.permissions?.view === false,
        ) &&
        (adminRole(actor.role) ||
          grants.some(
            (g) => g.company_entity_id === e.id && g.permissions?.view === true,
          )),
    )
    .map((e) => e.id);
}
export function checked<T>(result: {
  data: T;
  error: unknown;
}): NonNullable<T> {
  if (result.error)
    throw new AuthError(
      "Intelligence storage is unavailable. Check migrations 026–029 and 035, then retry.",
      503,
    );
  return result.data as NonNullable<T>;
}
export function uuid(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value))
    throw new AuthError("Invalid record identifier", 400);
  return value;
}
export async function intelligenceActor() {
  if (intelligenceLocalDB()) {
    const token = process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "",
      supplied = (await headers()).get("x-intelligence-test-token") || "";
    if (
      !token ||
      token.length !== supplied.length ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(supplied))
    )
      throw new AuthError("Local fixture authentication required", 401);
    return {
      userId: "30000000-0000-4000-8000-000000000001",
      businessId: "30000000-0000-4000-8000-000000000002",
      businessGroupId: "30000000-0000-4000-8000-000000000003",
      role: "owner",
      isDemo: true,
    } as OperationalActor;
  }
  return requireOperationalActor();
}
const domainFunction: Record<string, FunctionKey> = {
  purchase: "purchase_entry",
  sales: "sales_entry",
  finance: "view_analytics",
  production: "job_issue",
  inventory: "view_product_ledger",
};
export function domainAllowed(actor: OperationalActor, domain: string) {
  return (
    domain === "business" ||
    (!!domainFunction[domain] &&
      canAccessFunction(actor.role, domainFunction[domain]))
  );
}
export async function scope(
  actor: OperationalActor,
  entity: string,
  domain: string,
) {
  if (
    !domainAllowed(actor, domain) ||
    !(await allowedEntities(actor)).includes(uuid(entity))
  )
    throw new AuthError(
      "This branch or record type is not available for your role.",
      403,
    );
  // Explicit branch-level denial wins over a role preset.
  const grants = (await permissionRows(actor)).grants.filter(g => g.company_entity_id === entity);
  if (
    grants?.some(
      (g) =>
        g.permissions?.view === false ||
        g.permissions?.[domainFunction[domain]] === false,
    )
  )
    throw new AuthError("This record type is restricted in this branch.", 403);
}
export async function thread(actor: OperationalActor, id: string) {
  const row = checked(
    await db()
      .from("intelligence_threads")
      .select("*")
      .eq("id", uuid(id))
      .eq("business_id", actor.businessId)
      .eq("user_id", actor.userId)
      .is("deleted_at", null)
      .maybeSingle(),
  );
  if (!row) throw new AuthError("Conversation not found.", 404);
  await scope(actor, row.entity_id, row.domain);
  if (row.record_id && row.domain === "purchase")
    await purchase(actor, row.record_id, row.entity_id);
  if(row.context?.attachment){const {intelligenceRecord}=await import('./intelligence-records');await intelligenceRecord(actor,row.entity_id,row.context.attachment.kind,row.context.attachment.id);}
  return row;
}
export async function purchase(
  actor: OperationalActor,
  id: string,
  entity: string,
) {
  await scope(actor, entity, "purchase");
  const row = checked(
    await db()
      .from("purchase_invoice_receipts")
      .select("document,purchase_id,stage")
      .eq("business_id", actor.businessId)
      .eq("purchase_id", uuid(id))
      .maybeSingle(),
  );
  if (!row || row.document.h.company_entity_id !== entity)
    throw new AuthError("Purchase not found in this branch.", 404);
  return row as {
    document: VoucherDocument;
    purchase_id: string;
    stage: string;
  };
}
export async function salesReport(
  actor: OperationalActor,
  entity: string,
  definition: unknown,
) {
  await scope(actor, entity, "sales");
  const spec = validateReport(definition);
  const rows = checked(
    await db()
      .from("sale_entries")
      .select("id,invoice_number,total,sale_date")
      .eq("business_group_id", actor.businessGroupId)
      .eq("company_entity_id", entity)
      .eq("status", "confirmed")
      .gte("sale_date", spec.from)
      .lte("sale_date", spec.to)
      .order("sale_date")
      .limit(2001),
  );
  if (rows.length > 2000)
    throw new AuthError(
      "Narrow the date range: this view exceeds 2,000 bills.",
      400,
    );
  return {
    ...recordedSales(rows, spec),
    refreshedAt: new Date().toISOString(),
    entityId: entity,
  };
}
export function defaultReport(): ReportDefinition {
  const to = new Date().toISOString().slice(0, 10),
    from = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  return { kind: "sales", from, to, group: "day", view: "list" };
}
export async function proposal(actor: OperationalActor, id: string) {
  const row = checked(
    await db()
      .from("intelligence_proposals")
      .select("*")
      .eq("id", uuid(id))
      .eq("business_id", actor.businessId)
      .maybeSingle(),
  );
  if (!row) throw new AuthError("Proposal not found.", 404);
  await scope(actor, row.entity_id, row.capability === "production.due_date" ? "production" : "purchase");
  if (row.capability === "production.due_date" && row.requester !== actor.userId)
    throw new AuthError("This proposal has not been shared with you.", 403);
  if (
    row.requester !== actor.userId &&
    (!adminRole(actor.role) || !row.shared_at)
  )
    throw new AuthError("This proposal has not been shared with you.", 403);
  if (row.requester === actor.userId) await thread(actor, row.thread_id);
  return row;
}
export async function eligibleApprovers(
  actor: OperationalActor,
  entity: string,
) {
  await scope(actor, entity, "purchase");
  const people = checked(
    await db()
      .from("user_profiles")
      .select("user_id,full_name,role")
      .eq("business_id", actor.businessId)
      .in("role", ["owner", "admin", "manager"])
      .limit(100),
  );
  const eligible: typeof people = [];
  for (const person of people) {
    try {
      await scope(
        { ...actor, userId: person.user_id, role: person.role },
        entity,
        "purchase",
      );
      eligible.push(person);
    } catch (e) {
      if (!(e instanceof AuthError) || e.status !== 403) throw e;
    }
  }
  return eligible;
}
export async function prepare(
  actor: OperationalActor,
  threadId: string,
  amount: unknown,
  runId?: string,
  basis: Record<string, unknown> = { kind: "user_amount" },
  expectedRecordId?:string,
) {
  const chat = await thread(actor, threadId);
  if(expectedRecordId&&chat.record_id!==expectedRecordId)throw new AuthError('The attached purchase changed while this request was running. Review the selected record and retry.',409);
  if (chat.domain !== "purchase" || !chat.record_id)
    throw new AuthError("Attach one specific purchase first.", 400);
  if (chat.archived)
    throw new AuthError(
      "Unarchive the conversation before preparing changes.",
      409,
    );
  const current = await purchase(actor, chat.record_id, chat.entity_id);
  let preview;
  try {
    preview = previewDelivery(current.document, amount);
  } catch (e) {
    throw new AuthError((e as Error).message, 400);
  }
  const row = checked(
    await db()
      .from("intelligence_proposals")
      .insert({
        business_id: actor.businessId,
        entity_id: chat.entity_id,
        thread_id: chat.id,
        requester: actor.userId,
        purchase_id: chat.record_id,
        capability: "purchase.delivery",
        basis,
        before_document: current.document,
        after_document: preview.proposed,
        before_totals: preview.before,
        after_totals: preview.after,
        rules: preview.rules,
        ...(runId ? { run_id: runId } : {}),
      })
      .select("*")
      .single(),
  );
  try {
    const latest=await thread(actor, chat.id);
    if(latest.archived||latest.record_id!==chat.record_id||latest.lifecycle_version!==chat.lifecycle_version)throw new AuthError('Conversation context changed while preparing the proposal. Review it again.',409);
  } catch (e) {
    await db()
      .from("intelligence_proposals")
      .update({ status: "discarded" })
      .eq("id", row.id)
      .eq("status", "ready");
    throw e;
  }
  return row;
}
export async function command(
  actor: OperationalActor,
  id: string,
  action: string,
  expected: unknown,
) {
  const p = await proposal(actor, id);
  if (p.capability === "production.due_date") {
    const actions = await import("./intelligence-actions");
    // Applied by the requester under their own current Production permission; not shared for approval.
    if (action === "apply") return { result: null, proposal: await actions.applyDueDate(actor, p.id, expected) };
    if (action === "discard") return { result: null, proposal: await actions.discardDueDate(actor, p.id) };
    throw new AuthError("This change is applied by someone with Production permission in this branch; it is not shared for approval.", 400);
  }
  if (
    action === "request" &&
    !(await eligibleApprovers(actor, p.entity_id)).length
  )
    throw new AuthError(
      "No eligible owner, admin or manager is configured for this branch. Ask your business administrator to assign an approver.",
      409,
    );
  if (!["apply", "request", "discard", "decline"].includes(action))
    throw new AuthError("Unsupported action.", 400);
  if (action === "apply") {
    if (!adminRole(actor.role))
      throw new AuthError(
        "An owner, admin or manager must approve this exact correction.",
        403,
      );
    if (p.rules !== INTELLIGENCE_RULES)
      throw new AuthError(
        "Calculation rules changed. Refresh the proposal.",
        409,
      );
    const recomputed = previewDelivery(
      p.before_document,
      Number(p.after_document.h.freight),
    );
    if (JSON.stringify(recomputed.after) !== JSON.stringify(p.after_totals)) {
      // JSON object ordering from Postgres is not stable; compare each calculated amount.
      if (
        Object.entries(recomputed.after).some(
          ([key, value]) => p.after_totals[key] !== value,
        )
      )
        throw new AuthError(
          "Calculation rules changed. Refresh the proposal.",
          409,
        );
    }
  }
  const result = await db().rpc("intelligence_proposal_command", {
    p_business: actor.businessId,
    p_actor: actor.userId,
    p_id: p.id,
    p_command: action,
    p_rules: INTELLIGENCE_RULES,
    p_expected: expected || null,
  });
  if (result.error)
    throw new AuthError(
      "Approval could not be applied: " + result.error.message,
      409,
    );
  return { result: result.data, proposal: await proposal(actor, p.id) };
}
export async function chatDetails(
  actor: OperationalActor,
  id: string,
  before?: string,
) {
  const chat = await thread(actor, id);
  const attachment = chat.context?.attachment;
  if (attachment?.kind === "product") {
    const { assertProductContext } = await import("./intelligence-product");
    await assertProductContext(actor, chat.entity_id, attachment.id, attachment.profileId);
  }
  // Status polling is read-only. A timed-out response is presented as interrupted,
  // without consuming retries or changing an operation's durable outcome.
  let query = db()
    .from("intelligence_runs")
    .select("*")
    .eq("thread_id", chat.id)
    .order("created_at", { ascending: false })
    .limit(40);
  if (before) query = query.lt("created_at", before);
  const runs = checked(await query).map((r) =>
    r.status === "running" && Date.now() - Date.parse(r.created_at) > 120000
      ? {
          ...r,
          status: "interrupted",
          answer: {
            text: "The response was interrupted. No approval or business action was performed by this run.",
          },
        }
      : r,
  );
  const proposals = checked(
    await db()
      .from("intelligence_proposals")
      .select("*")
      .eq("thread_id", chat.id)
      .order("created_at"),
  );
  // A generic business thread is not a permanent grant to historical domain data.
  for (const run of runs) {
    if (run.answer?.insights) {
      // Each insight is re-authorised; hidden rules are removed, never counted.
      const { INSIGHT_RULES } = await import("@/lib/intelligence/insights");
      const visible = [];
      for (const insight of run.answer.insights) {
        const rule = INSIGHT_RULES.find((r) => r.id === insight.rule);
        try {
          for (const domain of rule?.domains || ["(unknown)"]) await scope(actor, chat.entity_id, domain);
          visible.push(insight);
        } catch (e) {
          if (!(e instanceof AuthError) || e.status !== 403) throw e;
        }
      }
      run.answer = { ...run.answer, insights: visible, ...(visible.length < run.answer.insights.length ? { redacted: "Some items are hidden because your access changed." } : {}) };
    }
    if (run.answer?.document || run.answer?.comparison) {
      try {
        const { intelligenceDocument } = await import("./intelligence-documents");
        if (run.answer.document?.id) await intelligenceDocument(actor, chat.entity_id, run.answer.document.id);
        if (run.answer.comparison) await purchase(actor, run.answer.comparison.purchase.id, chat.entity_id);
      } catch (e) {
        if (!(e instanceof AuthError) || ![403, 404].includes(e.status)) throw e;
        run.answer = { text: "This answer used a document or record you can no longer access. Its contents are hidden." };
      }
    }
    if (run.answer?.productId) {
      const { assertProductContext } = await import("./intelligence-product");
      await assertProductContext(actor, chat.entity_id, run.answer.productId, run.answer.productEvidence?.profile?.id);
    }
    if (run.answer?.records) {
      const { intelligenceRecord } = await import("./intelligence-records");
      for (const record of run.answer.records)
        if (record.kind !== "product" || record.id !== run.answer.productId)
          await intelligenceRecord(actor, chat.entity_id, record.kind, record.id);
    }
    if (run.answer?.report) {
      const kind = run.answer.report.definition?.kind;
      await scope(
        actor,
        chat.entity_id,
        kind === "sales"
          ? "sales"
          : kind === "stock" || kind === "unsold" || kind === "slow"
            ? "inventory"
            : kind === "jobs"
              ? "production"
              : kind === "payments"
                ? "sales"
                : "purchase",
      );
      if(kind==='unsold'||kind==='slow')await scope(actor,chat.entity_id,'sales');
    }
    if (run.answer?.candidates?.some((c: { kind?: string }) => c.kind === "job"))
      await scope(actor, chat.entity_id, "production");
    else if (run.answer?.candidates || run.answer?.totals)
      await scope(actor, chat.entity_id, "purchase");
  }
  for (const domain of Array.from(new Set(proposals.map((p) => p.capability === "production.due_date" ? "production" : "purchase"))))
    await scope(actor, chat.entity_id, domain);
  return {
    chat,
    runs: runs.reverse(),
    proposals,
    next: runs.length === 40 ? runs[0].created_at : null,
  };
}
type Answer = Record<string, unknown>;
const KIND_DOMAIN: Record<string, string> = {
  sales: "sales",
  stock: "inventory",
  unsold: "inventory",
  slow: "inventory",
  jobs: "production",
  payments: "sales",
  purchases: "purchase",
  suppliers: "purchase",
};
/** Deterministic one-line headline for a calculated report. Numbers come from the snapshot only. */
function reportHeadline(r: ReportResult) {
  const inr = (n: number) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
  const scopeText = (r.filters || []).filter((f) => !f.startsWith("Dates:")).join(" · ");
  const prefix = scopeText ? `${scopeText}. ` : "";
  const fact = r.findings?.find((f) => f.kind === "fact")?.text;
  if (r.definition.kind === "sales")
    return `${prefix}Recorded sales ${r.from} – ${r.to}: ${inr(r.total || 0)} across ${r.count} bill${r.count === 1 ? "" : "s"}${r.change !== null ? ` (${r.change > 0 ? "+" : ""}${r.change}% vs ${r.previousFrom} – ${r.previousTo})` : r.previous === 0 ? "; no prior-period sales to compare" : ""}. Gross invoice totals including tax, not cash collected or profit.`;
  if (r.definition.kind === "jobs")
    return `${prefix}${r.count} ${r.definition.overdue ? "overdue" : "open"} job${r.count === 1 ? "" : "s"}.${fact ? " " + fact : ""}`;
  if (r.definition.kind === "unsold" || r.definition.kind === "slow")
    return `${prefix}${fact || `${r.count} products match.`}`;
  if (r.definition.kind === "payments")
    return `${prefix}${r.total === null ? "Customer balances are not available for your role." : `${inr(r.total)} outstanding across ${r.count} sale${r.count === 1 ? "" : "s"}.`} Outstanding is not the same as overdue.`;
  return `${prefix}${fact || "Calculated from current authorised records."}`;
}
const DISABLED_HINTS: [RegExp, string][] = [
  [/\b(prepare|create|make|start|new)\b.*\bjob\b/i, "production.draft"],
  [/purchase (draft|order)|order (more|stock)|place an order|buy/i, "purchase.draft"],
  [/supplier (balance|payable|owe)/i, "supplier.balances"],
  [/profit|margin/i, "finance.profit"],
  [/forecast|predict|next season|will sell/i, "forecast.demand"],
  [/adjust|write off|discount|pay |payment collect|post |delete|whatsapp|message|send/i, "write.generic"],
];
function unsupportedAnswer(question: string): Answer {
  const hit = DISABLED_HINTS.find(([re]) => re.test(question));
  const capability = hit && CAPABILITIES.find((c) => c.id === hit[1]);
  return {
    text: capability
      ? `${capability.title} isn’t available in Ask. ${capability.blocker} Nothing was changed.`
      : "I can’t answer that from recorded data here. I can report sales, purchases, stock, unsold or slow-moving stock, open and overdue karigar jobs, customer balances, explain a saved result, read an analysed invoice, or prepare a delivery-charge or job due-date change for your approval.",
    unsupported: capability ? capability.id : true,
  };
}
async function jobCandidates(actor: OperationalActor, entity: string, search: string) {
  await scope(actor, entity, "production");
  let query = db()
    .from("production_jobs")
    .select("id,status,workspace")
    .eq("business_group_id", actor.businessGroupId)
    .eq("company_entity_id", entity)
    .eq("status", "active");
  if (search) query = query.ilike("workspace->>reference", `%${search.replace(/[%_\\]/g, "").slice(0, 100)}%`);
  const rows = (checked as (r: unknown) => any[])(await query.order("id").limit(21));
  return {
    candidates: rows.slice(0, 20).map((r) => ({
      id: r.id,
      kind: "job",
      label: r.workspace?.reference || r.id,
      party: r.workspace?.due ? `Due ${r.workspace.due}` : "No due date recorded",
      stage: "Sent",
    })),
    hasMore: rows.length > 20,
  };
}
export async function send(
  actor: OperationalActor,
  body: {
    threadId: string;
    runId: string;
    question: string;
    snapshotId?: string;
    productId?: string;
    profileId?: string;
    refine?: { category?: string };
  },
) {
  // Second lock behind the route: no question reaches a model or is saved while Ask is off.
  if (!askSwitchedOn()) throw new AuthError(ASK_OFF_MESSAGE, 403);
  const started = Date.now();
  const chat = await thread(actor, body.threadId);
  if (chat.archived)
    throw new AuthError("Unarchive this conversation to continue.", 409);
  const question = String(body.question || "").trim();
  if (!question || question.length > RUN_LIMITS.questionChars)
    throw new AuthError("Write a question of up to 4,000 characters.", 400);
  const refine =
    body.refine && typeof body.refine === "object" && typeof body.refine.category === "string"
      ? { category: body.refine.category.trim().slice(0, 80) }
      : null;
  const runId = uuid(body.runId);
  const requestHash = hashPayload({
    question,
    snapshotId: body.snapshotId || null,
    productId:body.productId||null,
    ...(body.profileId ? { profileId: body.profileId } : {}),
    recordId: chat.record_id,
    attachment: chat.context?.attachment || null,
    ...(refine ? { refine } : {}),
  });
  const findExisting = async () => checked(
    await db().from("intelligence_runs").select("*").eq("id", runId).maybeSingle(),
  );
  const assertSameRequest = (existing: {thread_id:string;question:string;request_hash?:string | null}) => {
    if (
      existing.thread_id !== chat.id ||
      existing.question !== question ||
      (existing.request_hash && existing.request_hash !== requestHash)
    )
      throw new AuthError("Request identity changed.", 409);
  };
  const existing = await findExisting();
  if (existing) {
    assertSameRequest(existing);
    return chatDetails(actor, chat.id);
  }
  const perMinute = Math.min(
    30,
    Math.max(1, Number(process.env.INTELLIGENCE_RUNS_PER_MINUTE) || 10),
  );
  const recent = Number(
    checked(
      await db().rpc("intelligence_recent_runs", {
        p_business: actor.businessId,
        p_actor: actor.userId,
      }),
    ),
  );
  if (recent >= perMinute)
    throw new AuthError(
      "Please wait a minute before sending more requests.",
      429,
    );
  const inserted = await db()
    .from("intelligence_runs")
    .insert({
      id: runId,
      thread_id: chat.id,
      question,
      request_hash: requestHash,
      context: {
        snapshotId: body.snapshotId || null,
        productId:body.productId||null,
        ...(body.profileId ? { profileId: body.profileId } : {}),
        recordId: chat.record_id,
        ...(refine ? { refine } : {}),
      },
    });
  if (inserted.error?.code === "23505") {
    const winner = await findExisting();
    if (!winner) throw new AuthError("Request identity changed.", 409);
    assertSameRequest(winner);
    return chatDetails(actor, chat.id);
  }
  checked(inserted);
  let answer: Answer,
    status = "completed";
  // Privacy-safe telemetry: timings, intent, counts, provider usage. Never question or answer text.
  const metrics: Record<string, unknown> = { provider: "none", steps: 0 };
  let contextPatch: Record<string, unknown> | null = null;
  const fixture =
    !!intelligenceLocalDB() && process.env.INTELLIGENCE_TEST_PROVIDER === "deterministic";
  const attachment = chat.context?.attachment as { kind: string; id: string; label?: string; profileId?: string } | undefined;
  try {
    if(body.productId || attachment?.kind === 'product'){
      const { answerProduct } = await import("./intelligence-product");
      if (body.productId && attachment?.kind === "product" && body.productId !== attachment.id)
        throw new AuthError("The selected product changed.", 409);
      answer = await answerProduct(actor, chat.entity_id, uuid(body.productId || attachment!.id), question,
        body.profileId ? uuid(body.profileId) : attachment?.kind === "product" ? attachment.profileId : undefined);
      metrics.intent = "product_facts";
    }else{
    const current =
      chat.record_id && chat.domain === "purchase"
        ? await purchase(actor, chat.record_id, chat.entity_id)
        : null;
    // Follow-ups resolve from structured, persisted state, not the transcript.
    const active = chat.context?.activeQuery as { snapshotId?: string; definition?: Definition } | undefined;
    let snapshotId = body.snapshotId || active?.snapshotId;
    if (!snapshotId) {
      // Conversations created before activeQuery existed.
      const previous = (checked as (r: unknown) => any[])(
        await db().from("intelligence_runs").select("answer").eq("thread_id", chat.id).eq("status", "completed").order("created_at", { ascending: false }).limit(4),
      );
      snapshotId = previous.find((r) => r.answer?.report?.id)?.answer?.report?.id;
    }
    const snapshot = snapshotId
      ? await reportSnapshot(actor, uuid(snapshotId))
      : null;
    if (snapshot && snapshot.entityId !== chat.entity_id)
      throw new AuthError("Report belongs to another branch", 403);
    let plan: IntelligencePlan;
    if (refine) {
      plan = { intent: "report", amount: null, kind: null, period: null, from: null, to: null, group: null, category: refine.category, recordSearch: "", side: null, overdue: null, dueDate: null, documentQuestion: null };
      metrics.provider = "structured-choice";
    } else {
      const plannerStart = Date.now();
      // The planner sees only the question and structured context. Record and
      // document contents are never sent; they cannot steer tools or approvals.
      const context = {
        domain: chat.domain,
        attachment: attachment ? { kind: attachment.kind } : chat.record_id ? { kind: "purchase" } : null,
        activeQuery: snapshot?.definition || active?.definition || null,
        now: new Date().toISOString(),
      };
      try {
        plan = fixture
          ? (await import("./intelligence-test-planner")).localPlan(question)
          : await intelligencePlan(question, context, (usage) => {
              metrics.usage = { model: usage.model, input: usage.input_tokens, output: usage.output_tokens };
            });
        metrics.provider = fixture ? "fixture" : "model";
      } catch (e) {
        metrics.provider = fixture ? "fixture" : "model";
        metrics.errorClass = "provider";
        // A non-AI fallback is labelled as such; it is never presented as an interpretation.
        if (attachment && attachment.kind !== "product") {
          const {intelligenceRecord}=await import('./intelligence-records');
          answer = { text: `${(e as Error).message || "The assistant is unavailable."} Here is the attached record without interpretation.`, records: [await intelligenceRecord(actor, chat.entity_id, attachment.kind as any, attachment.id)], nonAi: true };
          throw new AnsweredWithoutModel(answer);
        }
        throw e;
      }
      metrics.plannerMs = Date.now() - plannerStart;
    }
    metrics.intent = plan.intent;
    const capability = capabilityFor(plan.intent);
    metrics.capability = capability?.id || null;
    if (Date.now() - started > RUN_LIMITS.durationMs)
      throw new AuthError("This request took too long and was stopped. Nothing was changed.", 504);
    const dbStart = Date.now();
    if (!capability && attachment && attachment.kind !== "product" && !DISABLED_HINTS.some(([re]) => re.test(question))) {
      // An attached record with an unmapped question gets its verified summary, as before.
      const {intelligenceRecord}=await import('./intelligence-records');
      answer={text:"Current attached record. This is a verified record summary, not an inferred explanation or a business change.",records:[await intelligenceRecord(actor,chat.entity_id,attachment.kind as any,attachment.id)]};
    } else if (!capability) answer = unsupportedAnswer(question);
    else if (plan.intent === "document") {
      if (attachment?.kind !== "file")
        answer = { text: "Attach or upload the document first, then ask about it. I only answer from documents that have been read by the existing invoice reader." };
      else {
        const { answerDocument } = await import("./intelligence-documents");
        answer = await answerDocument(actor, chat.entity_id, attachment.id, plan.documentQuestion || "summary", plan.recordSearch);
      }
    } else if (plan.intent === "job_due_date" || plan.intent === "job_lookup") {
      if (plan.intent === "job_due_date" && attachment?.kind === "job") {
        const { prepareDueDate, explicitDates } = await import("./intelligence-actions");
        if (!plan.dueDate || !explicitDates(question).has(plan.dueDate))
          throw new AuthError("Write the new due date explicitly, for example “change the due date to 2026-10-20”. I don’t work out relative dates. Nothing was changed.", 400);
        const p = await prepareDueDate(actor, chat.id, attachment.id, plan.dueDate, runId);
        answer = { text: "I prepared a due-date change for your review. Nothing has been applied.", proposalId: p.id };
      } else {
        const found = await jobCandidates(actor, chat.entity_id, plan.recordSearch);
        answer = {
          text: found.candidates.length
            ? "Which job do you mean? Select it below. Only sent jobs are listed. Nothing has been changed."
            : "No matching sent job in this branch. Attach a job using +, or refine the reference.",
          ...found,
        };
      }
    } else if (plan.intent === "attention") {
      const { listInsights } = await import("./intelligence-insights");
      const result = await listInsights(actor, chat.entity_id);
      metrics.steps = result.evaluation.length;
      answer = {
        text: result.insights.length
          ? `${result.insights.length} thing${result.insights.length === 1 ? "" : "s"} to look at, from fixed rules over your recorded data. Each card shows how it was found.`
          : "No open conditions from the enabled checks. That covers overdue jobs, long-unsold stock, high-stock slow movers and customer balances — not everything in the shop.",
        insights: result.insights.slice(0, 10),
        coverage: result.coverage,
        disabledRules: result.disabled,
      };
    } else if ((plan.intent === "report_explain" || plan.intent === "report_sources" || plan.intent === "save_report") && !snapshot)
      answer = { text: "There is no report in this conversation yet. Ask a question first, for example “How are sales this month?”." };
    else if (plan.intent === "report_explain" && snapshot)
      answer = {
        text: `This is the saved result as of ${snapshot.asOf}. ${snapshot.how} ${snapshot.warnings.join(" ")}`,
        report: snapshot,
      };
    else if (plan.intent === "report_sources" && snapshot)
      answer = {
        text: `These are the records behind this result (${snapshot.sourceCount} contributing row${snapshot.sourceCount === 1 ? "" : "s"}, ${snapshot.count} distinct record${snapshot.count === 1 ? "" : "s"}). The first ${Math.min(RUN_LIMITS.answerRecords, snapshot.sources.length)} are listed; open the report to page through all of them.`,
        report: snapshot,
        // Re-authorised with the snapshot on reopen; not individual attachments.
        sourceRecords: snapshot.sources.slice(0, RUN_LIMITS.answerRecords).map((s) => ({ id: s.id, kind: snapshot.definition.kind, label: s.label, href: s.href, detail: [s.date, s.detail].filter(Boolean).join(" · "), ...(s.amount !== undefined ? { amount: s.amount } : {}) })),
      };
    else if (plan.intent === "save_report" && snapshot)
      answer = {
        text: "Review the name and save. The same filters and period are saved; rolling dates stay rolling.",
        saveOffer: { definition: snapshot.definition, title: snapshot.title },
      };
    else if (plan.intent === "delivery_proposal" && current) {
      const charges =
        current.document.extractedInvoice?.charges?.filter(
          (c) => c.kind === "freight" && c.amount !== null,
        ) || [];
      const fromEvidence = plan.amount === null && charges.length === 1;
      const amount = fromEvidence ? charges[0].amount : plan.amount;
      if (amount === null)
        throw new AuthError(
          "The delivery amount cannot be established from this purchase’s retained extraction. Enter the exact amount, or review the original invoice. Nothing was changed.",
          400,
        );
      const explicitNumbers =
        question.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || [];
      if (!fromEvidence && !explicitNumbers.some((n) => Number(n) === amount))
        throw new AuthError(
          "Enter the delivery amount explicitly to prepare a correction. No amount was inferred from evidence.",
          400,
        );
      const p = await prepare(
        actor,
        chat.id,
        amount,
        runId,
        fromEvidence
          ? {
              kind: "invoice_extraction",
              page: charges[0].page_number,
              amount,
              description: charges[0].description,
            }
          : { kind: "user_amount" },
        current.purchase_id,
      );
      answer = {
        text: fromEvidence
          ? "I prepared a preview using this purchase’s retained freight extraction. OCR can be wrong: verify the amount and source before approving. Nothing has been applied."
          : "I prepared the delivery correction for review. Nothing has been applied. The amount comes from your request; verify it against the original invoice.",
        proposalId: p.id,
      };
    } else if (plan.intent === "purchase_read" && current)
      answer = {
        text: "Current purchase record · " + new Date().toISOString(),
        recordId: current.purchase_id,
        totals: previewRead(current.document),
        stage: current.stage,
      };
    else if (
      plan.intent === "report" &&
      plan.kind === "payments" &&
      !plan.side &&
      !plan.overdue &&
      !snapshot
    )
      answer = {
        text: "Do you mean money due from customers, money owed to suppliers, or both separately?",
        choices: [
          { label: "Customers", question: "Show customer payments due" },
          { label: "Suppliers", question: "Show supplier payments due" },
          {
            label: "Both separately",
            question:
              "Show payments due for both customers and suppliers separately",
          },
        ],
      };
    else if (plan.intent === "report") {
      const pending = chat.context?.pendingQuery as Definition | undefined;
      const base = refine
        ? pending || snapshot?.definition || {}
        : !plan.kind || plan.kind === snapshot?.definition.kind
          ? snapshot?.definition || {}
          : {};
      const definition = {
        ...base,
        kind: plan.kind || (base as Definition).kind || "sales",
        ...(plan.period ? { period: plan.period } : {}),
        ...(plan.from ? { from: plan.from } : {}),
        ...(plan.to ? { to: plan.to } : {}),
        ...(plan.group ? { group: plan.group } : {}),
        ...(plan.category !== null ? { category: plan.category } : {}),
        ...(plan.side ? { side: plan.side } : {}),
        ...(plan.overdue !== null ? { overdue: plan.overdue } : {}),
      } as Definition;
      // Switching to a rolling period drops the previous fixed bounds.
      if (definition.period !== "fixed") {
        delete definition.from;
        delete definition.to;
      }
      try {
        const report = await executeReport(actor, chat.entity_id, definition);
        metrics.steps = 1;
        metrics.records = report.sourceCount;
        contextPatch = { activeQuery: { snapshotId: report.id, definition: report.definition, title: report.title }, pendingQuery: null };
        answer = { text: reportHeadline(report), report };
      } catch (e) {
        if (!(e instanceof ClarificationNeeded)) throw e;
        contextPatch = { pendingQuery: definition };
        answer = {
          text: e.message,
          choices: e.options.map((o) => ({ label: o, question: `Category: ${o}`, refine: { category: o } })),
          clarification: e.field,
        };
      }
    } else if (
      ["purchase_read", "delivery_proposal"].includes(plan.intent) &&
      !current
    ) {
      await scope(actor, chat.entity_id, "purchase");
      const receipts = await allRows(() =>
        db()
          .from("purchase_invoice_receipts")
          .select("purchase_id,document,stage")
          .eq("business_id", actor.businessId)
          .eq("document->h->>company_entity_id", chat.entity_id)
          .order("purchase_id"),
      );
      const term = plan.recordSearch.toLowerCase();
      const matches = receipts.filter(
        (r) =>
          !term ||
          [
            r.document.h.vchr,
            r.document.h.bill_no,
            r.document.h.supplier_name,
          ].some((v) =>
            String(v || "")
              .toLowerCase()
              .includes(term),
          ),
      );
      answer = {
        text: matches.length
          ? "Which purchase do you mean? Select its stable record below. Nothing has been changed."
          : "No matching purchase in this authorised branch. Attach a purchase using +, or refine the reference.",
        candidates: matches.slice(0, 20).map((r) => ({
          id: r.purchase_id,
          label: String(
            r.document.h.vchr || r.document.h.bill_no || r.purchase_id,
          ),
          party: r.document.h.supplier_name || "Supplier on record",
          stage: r.stage,
          total: previewRead(r.document).total,
        })),
        hasMore: matches.length > 20,
      };
    } else if (attachment && attachment.kind !== "product") {
      const {intelligenceRecord}=await import('./intelligence-records');
      answer={text:"Current attached record. This is a verified record summary, not an inferred explanation or a business change.",records:[await intelligenceRecord(actor,chat.entity_id,attachment.kind as any,attachment.id)]};
    } else answer = unsupportedAnswer(question);
    metrics.dbMs = Date.now() - dbStart;
    }
  } catch (e) {
    if (e instanceof AnsweredWithoutModel) {
      answer = e.answer;
    } else {
      status = "failed";
      metrics.errorClass ||= e instanceof AuthError ? `http_${e.status}` : "error";
      answer = {
        text:
          (e as Error).message ||
          "The provider could not complete this response. Your question is saved; no change was applied.",
      };
    }
  }
  await thread(actor, chat.id);
  if (fixture)
    answer = {
      ...answer,
      provider:
        "Explicit local deterministic test planner; not a model validation",
    };
  metrics.totalMs = Date.now() - started;
  metrics.outcome = status;
  checked(
    await db()
      .from("intelligence_runs")
      .update({ status, answer, metrics, finished_at: new Date().toISOString() })
      .eq("id", runId)
      .eq("status", "running"),
  );
  checked(
    await db()
      .from("intelligence_threads")
      .update({
        updated_at: new Date().toISOString(),
        ...(contextPatch ? { context: { ...(chat.context || {}), ...contextPatch } } : {}),
      })
      .eq("id", chat.id)
      .is("deleted_at", null),
  );
  return chatDetails(actor, chat.id);
}
/** A labelled, non-AI answer produced when the planner is unavailable. Not a run failure. */
class AnsweredWithoutModel extends Error {
  constructor(public answer: Answer) {
    super("answered without model");
  }
}
import { purchaseTotals as previewRead } from "@/lib/intelligence/workspace";
