/** Local-only Storefront agent domain owner. Never edits a merchant theme, product or stock record. */
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AuthError } from "./auth";
import { intelligenceLocalDB } from "./intelligence-database";
import { scope, uuid } from "./intelligence-workspace";
import type { OperationalActor } from "./operational/authz";
import { buildInvestigation, evidenceFingerprint } from "@/lib/intelligence/storefront/engine";
import type { EntryPoint, InvestigationPlan, ProductEvidenceBundle, StorefrontDocument, VerificationReport } from "@/lib/intelligence/storefront/types";
import { evaluateStorefront } from "./storefront-inspector";

export const storefrontFixturesEnabled = () => process.env.NODE_ENV !== "production" &&
  process.env.THREADFLO_STOREFRONT_FIXTURES === "1" && Boolean(intelligenceLocalDB());

export async function storefrontDatabase(actor: OperationalActor, entity: string): Promise<Pool> {
  if (!storefrontFixturesEnabled() || !actor.isDemo) throw new AuthError("Storefront local previews are unavailable.", 404);
  await Promise.all([scope(actor, uuid(entity), "inventory"), scope(actor, entity, "sales")]);
  return intelligenceLocalDB()!;
}

type Row = { id: string; business_id: string; entity_id: string; page_id: string; revision: number;
  status: string; read_only: boolean; plan: InvestigationPlan; pending_plan: InvestigationPlan | null;
  evidence: ProductEvidenceBundle; verification: VerificationReport | null;
  evidence_fingerprint: string; created_at: string; updated_at: string };
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const clone = <T>(value: T): T => structuredClone(value);
const entryPoints = new Set<EntryPoint>(["merchant_problem", "shopping_task", "customer_feedback", "selected_page", "advertising_destination"]);
const pageKey = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new AuthError("Choose a supported storefront page.", 400);
  return value;
};
function stale(bundle: ProductEvidenceBundle, fingerprint: string) {
  return evidenceFingerprint(bundle) !== fingerprint || bundle.sources.some(source =>
    source.verified && (!Number.isFinite(Date.parse(source.validUntil)) || Date.parse(source.validUntil) <= Date.now()));
}
function changedForVerification(bundle: ProductEvidenceBundle, row: Row) {
  return evidenceFingerprint(bundle) !== row.evidence_fingerprint ||
    (Boolean(row.plan.proposed || row.pending_plan?.proposed) && stale(bundle, row.evidence_fingerprint));
}
async function catalogue(db: Pool | PoolClient, actor: OperationalActor, entity: string, page: string, lock = false) {
  const { rows: [row] } = await db.query<{ bundle: ProductEvidenceBundle }>(
    `select bundle from storefront_fixture.catalogues where business_id=$1 and entity_id=$2 and page_id=$3${lock ? " for share" : ""}`,
    [actor.businessId, entity, page],
  );
  if (!row) throw new AuthError("This storefront page is unavailable in this store.", 404);
  if (row.bundle.businessId !== actor.businessId || row.bundle.entityId !== entity ||
      row.bundle.sources.some(source => source.businessId !== actor.businessId || source.entityId !== entity))
    throw new AuthError("Storefront evidence belongs to another store.", 403);
  return row.bundle;
}
async function rowFor(db: Pool | PoolClient, actor: OperationalActor, entity: string, id: string, lock = false) {
  const { rows: [row] } = await db.query<Row>(
    `select * from storefront_fixture.investigations where business_id=$1 and entity_id=$2 and id=$3${lock ? " for update" : ""}`,
    [actor.businessId, entity, uuid(id)],
  );
  if (!row) throw new AuthError("Investigation is unavailable in this store.", 404);
  return row;
}
async function recordEvent(tx: PoolClient, row: Row, event: string, actor: string, reason?: string) {
  await tx.query("insert into storefront_fixture.events(investigation_id,revision,event,actor,reason,snapshot) values($1,$2,$3,$4,$5,$6)",
    [row.id, row.revision, event, actor, reason ?? null, JSON.stringify({ status: row.status, plan: row.plan, verification: row.verification })]);
}
async function transaction<T>(db: Pool, fn: (tx: PoolClient) => Promise<T>) {
  const tx = await db.connect();
  try { await tx.query("begin"); const value = await fn(tx); await tx.query("commit"); return value; }
  catch (error) { await tx.query("rollback"); throw error; }
  finally { tx.release(); }
}
async function receipt(tx: PoolClient, actor: OperationalActor, entity: string, requestId: string, hash: string) {
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`storefront:${actor.businessId}:${entity}:${requestId}`]);
  const { rows: [prior] } = await tx.query<{ request_hash: string; investigation_id: string }>(
    "select request_hash,investigation_id from storefront_fixture.receipts where business_id=$1 and entity_id=$2 and request_id=$3",
    [actor.businessId, entity, uuid(requestId)],
  );
  if (prior && prior.request_hash !== hash) throw new AuthError("This request identifier was already used for a different action.", 409);
  return prior;
}
async function saveReceipt(tx: PoolClient, actor: OperationalActor, entity: string, requestId: string, hash: string, id: string) {
  await tx.query("insert into storefront_fixture.receipts(business_id,entity_id,request_id,request_hash,investigation_id) values($1,$2,$3,$4,$5)",
    [actor.businessId, entity, requestId, hash, id]);
}

export async function storefrontChoices(actor: OperationalActor, entity: string) {
  const db = await storefrontDatabase(actor, entity);
  const [pages, investigations] = await Promise.all([
    db.query(`select page_id as id,label,description,suggested_objective as "suggestedObjective",scenario_id as "scenarioId",
      (select page->>'kind' from jsonb_array_elements(bundle->'original'->'pages') page where page->>'id'=page_id limit 1) as kind
      from storefront_fixture.catalogues where business_id=$1 and entity_id=$2 order by page_id`, [actor.businessId, entity]),
    db.query("select id,page_id as \"pageId\",plan->'request'->>'objective' as objective,status,revision,updated_at as \"updatedAt\" from storefront_fixture.investigations where business_id=$1 and entity_id=$2 order by updated_at desc limit 50", [actor.businessId, entity]),
  ]);
  return { pages: pages.rows, investigations: investigations.rows, localOnly: true };
}
export async function storefrontDetail(actor: OperationalActor, entity: string, id: string) {
  const db = await storefrontDatabase(actor, entity);
  const row = await rowFor(db, actor, entity, id);
  const [bundle, history] = await Promise.all([
    catalogue(db, actor, entity, row.page_id),
    db.query("select revision,event,actor,reason,recorded_at as \"recordedAt\" from storefront_fixture.events where investigation_id=$1 order by revision", [row.id]),
  ]);
  return { id: row.id, entity, pageId: row.page_id, revision: row.revision, status: row.status, readOnly: row.read_only,
    plan: row.plan, verification: row.verification, history: history.rows, createdAt: row.created_at, updatedAt: row.updated_at,
    stale: stale(bundle, row.evidence_fingerprint), sources: row.evidence.sources, evidence: row.evidence.sources, truth: row.evidence.products,
    capturedAt: row.evidence.capturedAt, evidenceRevision: row.evidence.revision,
    currentEvidenceRevision: bundle.revision, activeVersion: row.status === "accepted" ? "proposed" : "original" };
}
export async function storefrontPreview(actor: OperationalActor, entity: string, id: string, version: unknown): Promise<StorefrontDocument> {
  const db = await storefrontDatabase(actor, entity);
  const row = await rowFor(db, actor, entity, id);
  if (version !== "original" && version !== "proposed") throw new AuthError("Choose the original or proposed preview.", 400);
  const document = version === "original" ? row.plan.original : row.plan.proposed;
  if (!document) throw new AuthError("This investigation has no proposed page.", 404);
  return document;
}

export type EvaluationRunner = typeof evaluateStorefront;
function previewURL(entity: string, id: string, version: "original" | "proposed") {
  const origin = new URL(process.env.THREADFLO_STOREFRONT_ORIGIN || "http://localhost:3198");
  if (origin.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(origin.hostname) || origin.username || origin.password || origin.pathname !== "/")
    throw new AuthError("Storefront inspection requires the configured local preview server.", 503);
  return new URL(`/api/intelligence/storefront/preview?${new URLSearchParams({ entity, id, version })}`, origin).href;
}
async function verifyRow(actor: OperationalActor, entity: string, row: Row, runner: EvaluationRunner, onProgress?: (revision: number) => void) {
  const db = await storefrontDatabase(actor, entity);
  const bundle = await catalogue(db, actor, entity, row.page_id);
  if (changedForVerification(bundle, row)) throw new AuthError("Product evidence changed or expired. Run a new investigation before review.", 409);
  if (row.pending_plan) {
    // Observe the actual original before releasing any supported proposed edit to the renderer.
    const originalReport = await runner({ originalUrl: previewURL(entity, row.id, "original"), proposedUrl: null,
      plan: row.plan, bundle: row.evidence, headers: { "x-intelligence-test-token": process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "", cookie: "satvaseekr_dev_auth=1" }, captureScreenshots: true });
    if (originalReport.original.length !== 2 || originalReport.original.some(run => run.error || !run.actions.length ||
        !run.checks.some(check => check.key === "page_content" && check.passed)))
      throw new AuthError("The original storefront could not be observed. Revalidate this investigation.", 503);
    await storefrontDatabase(actor, entity);
    row = await transaction(db, async tx => {
      const fresh = await catalogue(tx, actor, entity, row.page_id, true);
      const current = await rowFor(tx, actor, entity, row.id, true);
      if (current.revision !== row.revision || changedForVerification(fresh, current)) throw new AuthError("Evidence changed while observing the original. Revalidate it.", 409);
      const { rows: [updated] } = await tx.query<Row>("update storefront_fixture.investigations set plan=pending_plan,pending_plan=null,verification=$1,revision=revision+1,updated_at=now() where id=$2 returning *", [JSON.stringify(originalReport), row.id]);
      await recordEvent(tx, updated, "original_observed", actor.userId);
      return updated;
    });
    onProgress?.(row.revision);
  }
  const report = await runner({ originalUrl: previewURL(entity, row.id, "original"),
    proposedUrl: row.plan.proposed ? previewURL(entity, row.id, "proposed") : null,
    plan: row.plan, bundle, headers: { "x-intelligence-test-token": process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "", cookie: "satvaseekr_dev_auth=1" }, captureScreenshots: true });
  await storefrontDatabase(actor, entity); // Recheck grants after browser work, before storing the result.
  await transaction(db, async tx => {
    const fresh = await catalogue(tx, actor, entity, row.page_id, true);
    const current = await rowFor(tx, actor, entity, row.id, true);
    if (current.revision !== row.revision || changedForVerification(fresh, current)) throw new AuthError("Evidence or investigation changed during verification. Revalidate it.", 409);
    const status = current.plan.proposed ? (report.passed ? "ready" : "blocked") : "ready";
    const { rows: [updated] } = await tx.query<Row>("update storefront_fixture.investigations set verification=$1,status=$2,revision=revision+1,updated_at=now() where id=$3 returning *", [JSON.stringify(report), status, row.id]);
    await recordEvent(tx, updated, report.passed ? "verified" : "verification_failed", actor.userId);
  });
  return storefrontDetail(actor, entity, row.id);
}

export async function investigateStorefront(actor: OperationalActor, entity: string, input: {
  pageId: unknown; objective: unknown; entryPoint?: unknown; requestId: string; readOnly?: unknown;
}, runner: EvaluationRunner = evaluateStorefront) {
  const db = await storefrontDatabase(actor, entity), page = pageKey(input.pageId);
  const objective = typeof input.objective === "string" ? input.objective.trim() : "";
  const entryPoint = (input.entryPoint ?? "shopping_task") as EntryPoint;
  if (!objective || objective.length > 1000 || !entryPoints.has(entryPoint) || (input.readOnly !== undefined && typeof input.readOnly !== "boolean"))
    throw new AuthError("Describe a shopping task in 1–1000 characters and choose its source.", 400);
  const bundle = await catalogue(db, actor, entity, page);
  const plan = buildInvestigation(bundle, { entryPoint, objective, target: { pageId: page } });
  const readOnly = input.readOnly === true;
  if (readOnly) {
    plan.proposed = null; plan.operations = [];
    plan.summary = `Read-only investigation. ${plan.summary}`;
    plan.measurement.pageVersions.proposed = null;
  }
  const requestHash = digest({ action: "investigate", actor: actor.userId, page, objective, entryPoint, readOnly });
  const key = digest({ page, objective, entryPoint, readOnly, evidence: plan.evidenceFingerprint });
  const inspectionPlan = clone(plan);
  inspectionPlan.proposed = null; inspectionPlan.operations = [];
  const result = await transaction(db, async tx => {
    const prior = await receipt(tx, actor, entity, input.requestId, requestHash);
    if (prior) return { row: await rowFor(tx, actor, entity, prior.investigation_id), created: false };
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`storefront-content:${actor.businessId}:${entity}:${key}`]);
    const { rows: [existing] } = await tx.query<Row>("select * from storefront_fixture.investigations where business_id=$1 and entity_id=$2 and investigation_key=$3", [actor.businessId, entity, key]);
    if (existing) { await saveReceipt(tx, actor, entity, input.requestId, requestHash, existing.id); return { row: existing, created: false }; }
    const { rows: [row] } = await tx.query<Row>(
      "insert into storefront_fixture.investigations(id,business_id,entity_id,page_id,investigation_key,requester,status,read_only,plan,pending_plan,evidence,evidence_fingerprint) values($1,$2,$3,$4,$5,$6,'investigating',$7,$8,$9,$10,$11) returning *",
      [randomUUID(), actor.businessId, entity, page, key, actor.userId, readOnly, JSON.stringify(inspectionPlan), JSON.stringify(plan), JSON.stringify(bundle), plan.evidenceFingerprint]);
    await saveReceipt(tx, actor, entity, input.requestId, requestHash, row.id);
    await recordEvent(tx, row, "investigation_started", actor.userId);
    return { row, created: true };
  });
  if (!result.created) return storefrontDetail(actor, entity, result.row.id);
  return verificationWithRecovery(actor, entity, result.row, runner);
}
async function verificationWithRecovery(actor: OperationalActor, entity: string, row: Row, runner: EvaluationRunner) {
  const db = await storefrontDatabase(actor, entity);
  let ownedRevision = row.revision;
  try { return await verifyRow(actor, entity, row, runner, revision => { ownedRevision = revision; }); }
  catch (error) {
    // Required recovery history contains fixed text, never browser/source exceptions or headers.
    await transaction(db, async tx => {
      const current = await rowFor(tx, actor, entity, row.id, true);
      // Another verification or merchant review owns every later revision. An old execution cannot undo it.
      if (current.revision !== ownedRevision || current.status !== "investigating") return;
      const { rows: [failed] } = await tx.query<Row>("update storefront_fixture.investigations set status='failed',revision=revision+1,updated_at=now() where id=$1 returning *", [current.id]);
      await recordEvent(tx, failed, "inspection_interrupted", actor.userId, "Browser inspection did not finish. Revalidate this investigation to resume.");
    });
    if (error instanceof AuthError) throw error;
    return storefrontDetail(actor, entity, row.id);
  }
}
export async function verifyStorefront(actor: OperationalActor, entity: string, id: string, runner: EvaluationRunner = evaluateStorefront) {
  const db = await storefrontDatabase(actor, entity), row = await rowFor(db, actor, entity, id);
  if (["accepted", "rejected", "restored"].includes(row.status)) throw new AuthError("This review is complete. Start a new investigation for another change.", 409);
  const claimed = await transaction(db, async tx => {
    const current = await rowFor(tx, actor, entity, id, true);
    if (current.revision !== row.revision) throw new AuthError("This investigation changed. Reload before revalidation.", 409);
    const { rows: [updated] } = await tx.query<Row>("update storefront_fixture.investigations set status='investigating',revision=revision+1,updated_at=now() where id=$1 returning *", [id]);
    await recordEvent(tx, updated, "verification_restarted", actor.userId);
    return updated;
  });
  return verificationWithRecovery(actor, entity, claimed, runner);
}

export async function reviewStorefront(actor: OperationalActor, entity: string, input: {
  id: string; revision: unknown; decision: unknown; reason?: unknown; requestId: string;
}) {
  const db = await storefrontDatabase(actor, entity);
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("An owner or administrator must review storefront previews.", 403);
  if (!Number.isSafeInteger(input.revision) || !["accept", "reject", "revise", "restore"].includes(String(input.decision)) ||
    (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.length > 1000))) throw new AuthError("Choose a valid review decision and current revision.", 400);
  const hash = digest({ action: "review", actor: actor.userId, id: input.id, revision: input.revision, decision: input.decision, reason: input.reason ?? "" });
  let sourceGuard: ((client: PoolClient) => Promise<void>) | undefined;
  if (input.decision === "accept") {
    const candidate = await rowFor(db, actor, entity, input.id);
    if (candidate.page_id.startsWith("v2-local-")) {
      const replay = await transaction(db, client => receipt(client, actor, entity, input.requestId, hash));
      if (replay) return storefrontDetail(actor, entity, candidate.id);
      if (candidate.revision !== input.revision || candidate.status !== "ready") throw new AuthError("Reload the current local preview before acceptance.", 409);
      const { validateGeneralPreviewFreshness } = await import("./storefront-general-service");
      sourceGuard = await validateGeneralPreviewFreshness(actor, entity, candidate.id);
    }
  }
  await transaction(db, async tx => {
    const previous = await receipt(tx, actor, entity, input.requestId, hash);
    if (previous) return;
    const before = await rowFor(tx, actor, entity, input.id);
    const bundle = await catalogue(tx, actor, entity, before.page_id, true);
    const row = await rowFor(tx, actor, entity, input.id, true);
    await sourceGuard?.(tx);
    if (row.revision !== input.revision) throw new AuthError("This investigation changed. Reload its current review.", 409);
    if (input.decision === "accept" && (row.read_only || !row.plan.proposed || row.status !== "ready" || !row.verification?.passed || stale(bundle, row.evidence_fingerprint)))
      throw new AuthError("This preview needs current evidence and passing independent tests before acceptance.", 409);
    if (input.decision === "restore" && row.status !== "accepted") throw new AuthError("Only an accepted local preview can be restored.", 409);
    if (input.decision !== "restore" && ["accepted", "rejected", "restored"].includes(row.status)) throw new AuthError("This review decision is already complete.", 409);
    const statuses: Record<string, string> = { accept: "accepted", reject: "rejected", revise: "revision_requested", restore: "restored" };
    const reviewedPlan = clone(row.plan);
    reviewedPlan.measurement.merchantFeedback = typeof input.reason === "string" ? input.reason : null;
    const { rows: [updated] } = await tx.query<Row>("update storefront_fixture.investigations set status=$1,plan=$3,revision=revision+1,updated_at=now() where id=$2 returning *", [statuses[String(input.decision)], row.id, JSON.stringify(reviewedPlan)]);
    await recordEvent(tx, updated, `preview_${input.decision}`, actor.userId, typeof input.reason === "string" ? input.reason : undefined);
    await saveReceipt(tx, actor, entity, input.requestId, hash, row.id);
    await tx.query(`insert into intelligence_audit(operation_id,business_id,entity_id,purchase_id,requester,approver,before_totals,after_totals,result,capability,record_kind,record_id)
      values($1,$2,$3,null,$4,$4,'{}','{}',$5,'storefront.preview','storefront', $6)`,
    [input.requestId, actor.businessId, entity, actor.userId, JSON.stringify({ decision: input.decision, revision: updated.revision, localOnly: true, published: false }), row.id]);
  });
  return storefrontDetail(actor, entity, input.id);
}
