import {randomUUID} from "node:crypto";
import {AuthError} from "./auth";
import {captureActor, captureAsset, captureDB, captureTarget, clothingProfile, type CaptureTarget} from "./smart-capture";
import {guidedCaptureEnabled} from "@/lib/vision/guided-capture";
import {
  acceptCoverage, coverageApplicable, decideSubmission, exceptionAuthority, missingRequiredViews, nextFoldPrompt, processingState, taskEligibility,
  VIEW_ROLES, type CaptureProtocol, type CoverageAssessment, type SessionAsset, type VisionView,
} from "@/lib/vision/capture-session";

type SessionRow = {
  id: string; business_id: string; user_id: string; entity_id: string; target_type: "draft" | "product"; target_id: string;
  line_id: string | null; profile_id: string | null; protocol: CaptureProtocol; workflow: "draft" | "capturing" | "submitted" | "abandoned";
  review: "unreviewed" | "needs_review" | "reviewed" | "rejected"; revision: number; idempotency_key: string;
  exception: {reason: string; actorId: string; at: string} | null; corrections: {code: string; attempts: number; limit: number}[];
  proposals: CoverageAssessment[]; reviewed: CoverageAssessment[]; source_manifest: {id: string; view: VisionView; version: number; sha256: string}[];
  pipeline_run_id: string | null;
};

const KEY = /^[A-Za-z0-9:_-]{8,80}$/;

function fail(error: {message?: string} | null) {
  const message = error?.message || "";
  if (!error) return;
  if (/revision_conflict/.test(message)) throw new AuthError("Session changed. Reload before continuing.", 409);
  if (/required_views_missing/.test(message)) throw new AuthError("Required views are still missing.", 409);
  if (/asset_not_stored|duplicate_asset/.test(message)) throw new AuthError("Use a stored original photograph once, for one view.", 409);
  if (/asset_scope|session_not_found|idempotency_scope/.test(message)) throw new AuthError("Session or photograph is outside this branch.", 404);
  if (/exception_denied|review_authority/.test(message)) throw new AuthError("This action needs an owner, admin, or manager.", 403);
  if (/session_closed/.test(message)) throw new AuthError("This capture session is closed.", 409);
  if (/coverage_sources/.test(message)) throw new AuthError("Coverage needs the current stored photograph for this session.", 409);
  if (/fold_prompt_limit|sources_changed|vision_job_scope/.test(message)) throw new AuthError("Capture evidence changed. Reload the session.", 409);
  throw new AuthError("Capture session could not be saved. Original photographs are unchanged.", 503);
}

async function call<T>(name: string, args: Record<string, unknown>) {
  const {data, error} = await captureDB().rpc(name, args);
  fail(error);
  return data as T;
}

function targetOf(row: SessionRow): CaptureTarget {
  return {entity: row.entity_id, mode: "product", targetType: row.target_type, targetId: row.target_id, lineId: row.line_id || undefined};
}

async function load(actor: Awaited<ReturnType<typeof captureActor>>, id: string) {
  const {data, error} = await captureDB().from("vision_capture_sessions").select("*").eq("id", id).eq("business_id", actor.businessId).maybeSingle();
  if (error) fail(error);
  if (!data) throw new AuthError("Session or photograph is outside this branch.", 404);
  const row = data as SessionRow;
  await captureTarget(actor, targetOf(row));
  if (row.user_id !== actor.userId && !exceptionAuthority(actor.role)) throw new AuthError("Session or photograph is outside this branch.", 404);
  return row;
}

async function assetsOf(row: SessionRow): Promise<SessionAsset[]> {
  const {data, error} = await captureDB().from("vision_capture_session_assets").select("asset_id,view_role,generation,asset_version,active,original_sha256").eq("session_id", row.id).eq("business_id", row.business_id);
  if (error) fail(error);
  const links = data || [];
  const ids = links.map(item => item.asset_id);
  const live = ids.length
    ? await captureDB().from("capture_assets").select("id,mode,status,removal_requested_at,version,metadata").in("id", ids).eq("business_id", row.business_id)
    : {data: [], error: null};
  if (live.error) fail(live.error);
  const byId = new Map((live.data || []).map(item => [item.id, item]));
  return links.map(item => {
    const asset = byId.get(item.asset_id);
    const sha = asset?.metadata?.original?.sha256;
    return {
      assetId: item.asset_id, view: item.view_role, active: item.active, generation: item.generation, version: item.asset_version, originalSha256: item.original_sha256,
      stored: asset?.mode === "product" && asset.status === "stored" && !asset.removal_requested_at && asset.version === item.asset_version && sha === item.original_sha256,
    };
  });
}

// Sessions exist only for guided capture, and submitting one enqueues worker jobs, so they share its server-side flag.
function enabled() {
  if (!guidedCaptureEnabled()) throw new AuthError("Specialist capture is not enabled.", 404);
}

export async function sessionStatus(actor: Awaited<ReturnType<typeof captureActor>>, id: string) {
  enabled();
  const row = await load(actor, id);
  const assets = await assetsOf(row);
  const job = row.pipeline_run_id
    ? await captureDB().from("visual_pipeline_runs").select("status").eq("id", row.pipeline_run_id).eq("business_id", actor.businessId).eq("lease_protocol", 1).maybeSingle()
    : {data: null, error: null};
  if (job.error) fail(job.error);
  const protocol = row.protocol || "saree-v1";
  const decision = decideSubmission({workflow: row.workflow, assets, coverage: row.reviewed || [], exceptionAuthorized: Boolean(row.exception), protocol});
  return {
    id: row.id, revision: row.revision, protocol, workflow: row.workflow, requirement: decision.requirement,
    processing: processingState(job.data?.status || null), review: row.review, coverage: row.proposals || [],
    reviewed: row.reviewed || [], applicableCoverage: (row.reviewed || []).filter(entry => coverageApplicable(entry, assets, protocol)),
    corrections: row.corrections || [], missingViews: missingRequiredViews(assets, protocol),
    eligibleTasks: taskEligibility(assets, row.reviewed || [], protocol), wholeLayoutVerified: decision.wholeLayoutVerified,
    taskStatuses: decision.taskStatuses,
    reviewRequired: row.review === "needs_review" || decision.reviewRequired, exception: row.exception ? {reason: row.exception.reason, at: row.exception.at} : null,
    assets, automaticAccept: false, blocksOperations: false,
  };
}

export async function openSession(actor: Awaited<ReturnType<typeof captureActor>>, body: CaptureTarget & {idempotencyKey?: string; profileId?: string | null}) {
  enabled();
  if (!body.idempotencyKey || !KEY.test(body.idempotencyKey)) throw new AuthError("Choose a stable idempotency key.", 400);
  await captureTarget(actor, {...body, mode: "product"});
  if (body.profileId) {
    const profile = await clothingProfile(actor, body.profileId);
    if (profile.entity_id !== body.entity || profile.target_type !== body.targetType || profile.target_id !== body.targetId || profile.line_id !== (body.lineId || null)) {
      throw new AuthError("Session or photograph is outside this branch.", 404);
    }
  }
  const row = await call<SessionRow>("open_vision_capture_session", {
    p_id: randomUUID(), p_business: actor.businessId, p_actor: actor.userId, p_entity: body.entity,
    p_target_type: body.targetType, p_target_id: body.targetId, p_line: body.lineId || null, p_profile: body.profileId || null, p_key: body.idempotencyKey,
  });
  return sessionStatus(actor, row.id);
}

export async function attachSessionAsset(actor: Awaited<ReturnType<typeof captureActor>>, id: string, revision: number, assetId: string, view: string) {
  enabled();
  if (!VIEW_ROLES.includes(view as VisionView)) throw new AuthError("Choose a supported view.", 400);
  const row = await load(actor, id);
  if (row.user_id !== actor.userId) throw new AuthError("Session or photograph is outside this branch.", 404);
  const asset = await captureAsset(actor, assetId);
  if (asset.mode !== "product" || asset.status !== "stored") throw new AuthError("Use a stored garment photograph for this view.", 409);
  if (asset.entity_id !== row.entity_id || asset.target_id !== row.target_id || asset.target_type !== row.target_type || (asset.line_id || null) !== row.line_id) {
    throw new AuthError("Use a stored original photograph once, for one view.", 409);
  }
  await call("attach_vision_capture_asset", {p_business: actor.businessId, p_actor: actor.userId, p_session: id, p_revision: revision, p_asset: assetId, p_view: view});
  return sessionStatus(actor, id);
}

export async function correctSession(actor: Awaited<ReturnType<typeof captureActor>>, id: string, revision: number, code: string) {
  enabled();
  if (code !== "potential_fold") throw new AuthError("Only an uncertain fold has a correction prompt in this phase.", 400);
  const row = await load(actor, id);
  if (row.user_id !== actor.userId) throw new AuthError("Session or photograph is outside this branch.", 404);
  const prior = (row.corrections || []).find(item => item.code === "potential_fold");
  const next = nextFoldPrompt(prior?.attempts || 0);
  const corrections = next.action === "prompt"
    ? [...(row.corrections || []).filter(item => item.code !== "potential_fold"), {code, attempts: next.attempts, limit: 1}]
    : row.corrections || [];
  if (next.action === "prompt") await call("correct_vision_capture", {p_business: actor.businessId, p_actor: actor.userId, p_session: id, p_revision: revision, p_corrections: corrections});
  const status = await sessionStatus(actor, id);
  return {...status, correction: next};
}

export async function exceptSession(actor: Awaited<ReturnType<typeof captureActor>>, id: string, revision: number, reason: string) {
  enabled();
  if (!exceptionAuthority(actor.role)) throw new AuthError("This action needs an owner, admin, or manager.", 403);
  await load(actor, id);
  await call("except_vision_capture", {p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: id, p_revision: revision, p_reason: reason});
  return sessionStatus(actor, id);
}

export async function reviewSession(actor: Awaited<ReturnType<typeof captureActor>>, id: string, revision: number, review: string, reviewed: CoverageAssessment[]) {
  enabled();
  if (!exceptionAuthority(actor.role) || !["reviewed", "rejected", "needs_review"].includes(review)) throw new AuthError("This action needs an owner, admin, or manager.", 403);
  await load(actor, id);
  const accepted = reviewed.map(entry => acceptCoverage(entry, "human"));
  if (accepted.some(entry => !entry)) throw new AuthError("Coverage needs the current stored photograph for this session.", 409);
  await call("review_vision_capture", {p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: id, p_revision: revision, p_review: review, p_reviewed: accepted});
  return sessionStatus(actor, id);
}

export async function abandonSession(actor: Awaited<ReturnType<typeof captureActor>>, id: string, revision: number) {
  enabled();
  const row = await load(actor, id);
  if (row.user_id !== actor.userId) throw new AuthError("Session or photograph is outside this branch.", 404);
  await call("abandon_vision_capture", {p_business: actor.businessId, p_actor: actor.userId, p_session: id, p_revision: revision});
  return sessionStatus(actor, id);
}

export async function submitSession(actor: Awaited<ReturnType<typeof captureActor>>, id: string, revision: number) {
  enabled();
  const row = await load(actor, id);
  if (row.user_id !== actor.userId) throw new AuthError("Session or photograph is outside this branch.", 404);
  await call<SessionRow>("submit_vision_capture", {p_business: actor.businessId, p_actor: actor.userId, p_session: id, p_revision: revision});
  return sessionStatus(actor, id);
}

export {captureActor};
