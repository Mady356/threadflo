import { AuthError } from "./auth";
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
import { executeReport, reportSnapshot, allRows } from "./intelligence-reports";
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
  await scope(actor, row.entity_id, "purchase");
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
    if(run.answer?.records){const {intelligenceRecord}=await import('./intelligence-records');for(const r of run.answer.records)await intelligenceRecord(actor,chat.entity_id,r.kind,r.id);}
    if(run.answer?.productId){const {intelligenceRecord}=await import('./intelligence-records');await intelligenceRecord(actor,chat.entity_id,'product',run.answer.productId);}
    if (run.answer?.report) {
      const kind = run.answer.report.definition?.kind;
      await scope(
        actor,
        chat.entity_id,
        kind === "sales"
          ? "sales"
          : kind === "stock" || kind === "unsold"
            ? "inventory"
            : kind === "jobs"
              ? "production"
              : kind === "payments"
                ? "sales"
                : "purchase",
      );
      if(kind==='unsold')await scope(actor,chat.entity_id,'sales');
    }
    if (run.answer?.candidates || run.answer?.totals || run.answer?.proposalId)
      await scope(actor, chat.entity_id, "purchase");
  }
  if (proposals.length) await scope(actor, chat.entity_id, "purchase");
  return {
    chat,
    runs: runs.reverse(),
    proposals,
    next: runs.length === 40 ? runs[0].created_at : null,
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
  },
) {
  const chat = await thread(actor, body.threadId);
  if (chat.archived)
    throw new AuthError("Unarchive this conversation to continue.", 409);
  const question = String(body.question || "").trim();
  if (!question || question.length > 4000)
    throw new AuthError("Write a question of up to 4,000 characters.", 400);
  const runId = uuid(body.runId);
  const requestHash = hashPayload({
    question,
    snapshotId: body.snapshotId || null,
    productId:body.productId||null,
    recordId: chat.record_id,
    attachment: chat.context?.attachment || null,
  });
  const existing = checked(
    await db()
      .from("intelligence_runs")
      .select("*")
      .eq("id", runId)
      .maybeSingle(),
  );
  if (existing) {
    if (
      existing.thread_id !== chat.id ||
      existing.question !== question ||
      (existing.request_hash && existing.request_hash !== requestHash)
    )
      throw new AuthError("Request identity changed.", 409);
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
        recordId: chat.record_id,
      },
    });
  if (inserted.error?.code === "23505") return chatDetails(actor, chat.id);
  checked(inserted);
  let answer: Record<string, unknown>,
    status = "completed";
  try {
    if(chat.context?.attachment && chat.context.attachment.kind !== 'product'){
      const {intelligenceRecord}=await import('./intelligence-records');
      const record=await intelligenceRecord(actor,chat.entity_id,chat.context.attachment.kind,chat.context.attachment.id);
      answer={text:"Current attached record. This is a verified record summary, not an inferred explanation or a business change.",records:[record]};
    }else if(body.productId || chat.context?.attachment?.kind === 'product'){
      const {sharedPassport}=await import('./shared-passport');
      const {productFactsText}=await import('@/lib/passport/resolved');
      const product=await sharedPassport(actor,uuid(body.productId || chat.context.attachment.id));
      if(product.product.entity!==chat.entity_id)throw new AuthError('Product belongs to another branch.',403);
      answer={text:product.profileError||!product.knowledge ? `${product.product.title}: reviewed product knowledge is unavailable. No material, technique or reason for sales performance was inferred.` : productFactsText(product.product.title,product.knowledge),productFacts:product.knowledge,productId:product.product.id,records:[{id:product.product.id,kind:'product',label:product.product.title,href:`/more/products/${product.product.id}`,detail:product.product.code||'Code pending'}]};
    }else{
    const current =
      chat.record_id && chat.domain === "purchase"
        ? await purchase(actor, chat.record_id, chat.entity_id)
        : null;
    const previous = checked(
      await db()
        .from("intelligence_runs")
        .select("question,answer")
        .eq("thread_id", chat.id)
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(4),
    );
    const snapshotId =
      body.snapshotId ||
      previous.find((r) => r.answer?.report?.id)?.answer?.report?.id;
    const snapshot = snapshotId
      ? await reportSnapshot(actor, uuid(snapshotId))
      : null;
    if (snapshot && snapshot.entityId !== chat.entity_id)
      throw new AuthError("Report belongs to another branch", 403);
    const context = {
      domain: chat.domain,
      recordId: chat.record_id,
      previousQuestions: previous.map((r) => r.question),
      reportDefinition: snapshot?.definition,
      now: new Date().toISOString(),
    };
    const plan =
      intelligenceLocalDB() &&
      process.env.INTELLIGENCE_TEST_PROVIDER === "deterministic"
        ? (await import("./intelligence-test-planner")).localPlan(question)
        : await intelligencePlan(question, context);
    if (plan.intent === "delivery_proposal" && current) {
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
    else if (plan.intent === "report_explain" && snapshot)
      answer = {
        text: `This is the saved result as of ${snapshot.asOf}. ${snapshot.how} ${snapshot.warnings.join(" ")}`,
        report: snapshot,
      };
    else if (
      plan.intent === "report" &&
      plan.kind === "payments" &&
      !plan.side &&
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
    else if (plan.intent === "report")
      answer = {
        text: "Calculated from current authorised records. Invoice totals are not cash collected or profit.",
        report: await executeReport(actor, chat.entity_id, {
          ...(!plan.kind || plan.kind === snapshot?.definition.kind
            ? snapshot?.definition || {}
            : {}),
          kind: plan.kind || snapshot?.definition.kind || "sales",
          ...(plan.period ? { period: plan.period } : {}),
          ...(plan.from ? { from: plan.from } : {}),
          ...(plan.to ? { to: plan.to } : {}),
          ...(plan.group ? { group: plan.group } : {}),
          ...(plan.category !== null ? { category: plan.category } : {}),
          ...(plan.side ? { side: plan.side } : {}),
          ...(plan.overdue !== null ? { overdue: plan.overdue } : {}),
        }),
      };
    else if (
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
    } else
      answer = {
        text: "This operation is not available here. Attach a received purchase to review or prepare a delivery-charge correction, or open a sales report. Posting, payments, stock moves and messaging must use their existing workflows; chat cannot approve them.",
      };
    }
  } catch (e) {
    status = "failed";
    answer = {
      text:
        (e as Error).message ||
        "The provider could not complete this response. Your question is saved; no change was applied.",
    };
  }
  await thread(actor, chat.id);
  if (
    intelligenceLocalDB() &&
    process.env.INTELLIGENCE_TEST_PROVIDER === "deterministic"
  )
    answer = {
      ...answer,
      provider:
        "Explicit local deterministic test planner; not a model validation",
    };
  checked(
    await db()
      .from("intelligence_runs")
      .update({ status, answer, finished_at: new Date().toISOString() })
      .eq("id", runId)
      .eq("status", "running"),
  );
  checked(
    await db()
      .from("intelligence_threads")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", chat.id)
      .is("deleted_at", null),
  );
  return chatDetails(actor, chat.id);
}
import { purchaseTotals as previewRead } from "@/lib/intelligence/workspace";
