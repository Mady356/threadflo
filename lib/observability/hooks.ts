import type { OperationalActor } from "@/lib/server/operational/authz";
import {
  allowSearchSample,
  appVersionFromEnv,
  classifyOperationalError,
  entityFromFacts,
  isUuid,
  mutationEventName,
  publicMutationFacts,
  type OpsEventInput,
  type OpsEventName,
} from "@/lib/observability/model";
import { recordOpsEvent } from "@/lib/observability/record";

async function runDiagnostic(work: () => Promise<void>) {
  try {
    const { after } = await import("next/server");
    after(() => {
      void work().catch(() => undefined);
    });
  } catch {
    await work().catch(() => undefined);
  }
}

async function requestContext() {
  try {
    const { ambientRequestContext } = await import("@/lib/observability/context");
    return await ambientRequestContext();
  } catch {
    return { appVersion: appVersionFromEnv() };
  }
}

export async function noteCommittedMutation(
  actor: OperationalActor,
  operation: string,
  idempotencyKey: string,
  result: Record<string, unknown>,
) {
  try {
    const name = mutationEventName(operation, "success");
    if (!name) return;
    const facts = publicMutationFacts(result);
    const entity = entityFromFacts(facts);
    const context = await requestContext();
    await runDiagnostic(async () => { await recordOpsEvent({
      name,
      businessId: actor.businessId,
      actorUserId: actor.userId,
      status: "success",
      correlationId: idempotencyKey,
      operationId: idempotencyKey,
      entityType: entity.entityType,
      entityId: entity.entityId,
      metadata: facts,
      idempotencyKey: `${name}:${actor.businessId}:${idempotencyKey}`,
      appVersion: context.appVersion,
      deviceCategory: context.deviceCategory,
      requestId: context.requestId,
    }); });
  } catch {
    // The posted operation is already committed.
  }
}

/** Intelligence engagement and decisions. Best effort: the read or state change has already happened. */
export async function noteEngagement(input: OpsEventInput | null) {
  try {
    if (!input) return;
    const context = await requestContext();
    await runDiagnostic(async () => { await recordOpsEvent({
      ...input,
      appVersion: context.appVersion,
      deviceCategory: context.deviceCategory,
      requestId: context.requestId,
    }); });
  } catch {
    // Engagement is optional diagnostics.
  }
}

export async function noteFailedMutation(actor: OperationalActor, operation: string, idempotencyKey: string, message: string) {
  try {
    const name = mutationEventName(operation, "failure");
    if (!name) return;
    const errorCode = classifyOperationalError(message);
    const context = await requestContext();
    await runDiagnostic(async () => { await recordOpsEvent({
      name,
      businessId: actor.businessId,
      actorUserId: actor.userId,
      status: "failure",
      correlationId: idempotencyKey,
      operationId: idempotencyKey,
      errorCode,
      error: { message, classification: errorCode, source: "api" },
      idempotencyKey: `${name}:${actor.businessId}:${idempotencyKey}:${errorCode}`,
      appVersion: context.appVersion,
      deviceCategory: context.deviceCategory,
      requestId: context.requestId,
    }); });
  } catch {
    // Keep the original mutation error.
  }
}

export async function noteIntegrationFailure(input: {
  actor: OperationalActor;
  idempotencyKey: string;
  entityType: string;
  entityId: string;
  error: unknown;
}) {
  try {
    const message = input.error instanceof Error ? input.error.message : "integration_failed";
    const errorCode = classifyOperationalError(message);
    await runDiagnostic(async () => { await recordOpsEvent({
      name: "system.integration_failed",
      businessId: input.actor.businessId,
      actorUserId: input.actor.userId,
      status: "failure",
      workflow: "system",
      correlationId: input.idempotencyKey,
      operationId: input.idempotencyKey,
      entityType: input.entityType,
      entityId: isUuid(input.entityId) ? input.entityId : null,
      errorCode,
      error: { message, classification: errorCode, source: "integration" },
      idempotencyKey: `system.integration_failed:${input.actor.businessId}:${input.idempotencyKey}:${errorCode}`,
    }); });
  } catch {
    // Accounting can be retried from the source row.
  }
}

export async function noteInvoice(
  actor: { businessId: string; userId?: string | null },
  name: Extract<OpsEventName, `invoice.${string}`>,
  operationId: string,
  metadata?: Record<string, unknown>,
  error?: unknown,
) {
  try {
    const failed = name.endsWith("failed");
    const message = error instanceof Error ? error.message : failed ? name : undefined;
    const errorCode = failed ? classifyOperationalError(message || name) : null;
    const retryToken = name === "invoice.processing_retried" ? new Date().toISOString().slice(0, 13) : "";
    await runDiagnostic(async () => { await recordOpsEvent({
      name,
      businessId: actor.businessId,
      actorUserId: actor.userId,
      status: failed ? "failure" : name.endsWith("started") || name.endsWith("retried") ? "started" : "success",
      operationId,
      correlationId: operationId,
      metadata,
      errorCode,
      error: failed ? { message, classification: errorCode || "unexpected", source: "worker" } : null,
      idempotencyKey: `${name}:${actor.businessId}:${operationId}${errorCode ? `:${errorCode}` : ""}${retryToken ? `:${retryToken}` : ""}`,
    }); });
  } catch {
    // Invoice state is already saved.
  }
}

type WorkerJob = {
  id: string;
  business_id: string;
  attempts: number;
  job_input?: { kind?: string };
  capture_run_id?: string | null;
};

export function planWorkerPhase(job: WorkerJob, phase: "start" | "success" | "failure", code?: string, message?: string, stack?: string): OpsEventInput[] {
  const invoice = job.job_input?.kind === "invoice";
  const operationId = job.capture_run_id || job.id;
  if (phase === "start") {
    if (!invoice) return [];
    const events: OpsEventInput[] = [{
      name: "invoice.processing_started",
      businessId: job.business_id,
      status: "started",
      operationId,
      metadata: { attempts: job.attempts },
      idempotencyKey: `invoice.processing_started:${job.business_id}:${job.id}:${job.attempts}`,
    }];
    if (job.attempts > 1) {
      events.push({
        name: "invoice.processing_retried",
        businessId: job.business_id,
        status: "started",
        operationId,
        metadata: { attempts: job.attempts },
        idempotencyKey: `invoice.processing_retried:${job.business_id}:${job.id}:${job.attempts}`,
      });
    }
    return events;
  }
  if (phase === "success") {
    if (invoice) {
      return [{
        name: "invoice.processing_completed",
        businessId: job.business_id,
        status: "success",
        operationId,
        idempotencyKey: `invoice.processing_completed:${job.business_id}:${job.id}`,
      }];
    }
    if (job.attempts > 1) {
      return [{
        name: "system.background_job_recovered",
        businessId: job.business_id,
        status: "recovered",
        operationId: job.id,
        metadata: { attempts: job.attempts },
        idempotencyKey: `system.background_job_recovered:${job.business_id}:${job.id}:${job.attempts}`,
      }];
    }
    return [];
  }
  const errorCode = code || "worker_failed";
  return [{
    name: invoice ? "invoice.processing_failed" : "system.background_job_failed",
    businessId: job.business_id,
    status: "failure",
    operationId,
    errorCode,
    error: { message: message || errorCode, classification: errorCode, source: "worker", stack, retryCount: job.attempts },
    idempotencyKey: `${invoice ? "invoice.processing_failed" : "system.background_job_failed"}:${job.business_id}:${job.id}:${job.attempts}:${errorCode}`,
  }];
}

export async function noteWorkerPhase(job: WorkerJob, phase: "start" | "success" | "failure", code?: string, message?: string, stack?: string) {
  try {
    for (const event of planWorkerPhase(job, phase, code, message, stack)) await recordOpsEvent(event);
  } catch {
    // Worker outcome is already published by the lease owner.
  }
}

const searchSamples = new Map<string, number>();

export async function noteSearch(actor: OperationalActor, input: { resultCount: number; queryLength: number; offset: number }) {
  try {
    if (input.offset !== 0 || input.queryLength < 2) return;
    if (!allowSearchSample(searchSamples, actor.businessId, Date.now())) return;
    await runDiagnostic(async () => { await recordOpsEvent({
      name: "inventory.search_completed",
      businessId: actor.businessId,
      actorUserId: actor.userId,
      status: "success",
      workflow: "search",
      metadata: { resultCount: input.resultCount, queryLength: input.queryLength },
    }); });
  } catch {
    // Search results are already returned.
  }
}

export async function noteSearchFailure(actor: OperationalActor, error: unknown) {
  try {
    const message = error instanceof Error ? error.message : "search_failed";
    const errorCode = classifyOperationalError(message);
    const minute = Math.floor(Date.now() / 60_000);
    await runDiagnostic(async () => { await recordOpsEvent({
      name: "system.api_error",
      businessId: actor.businessId,
      actorUserId: actor.userId,
      status: "failure",
      workflow: "search",
      errorCode,
      error: { message, classification: errorCode, source: "api" },
      idempotencyKey: `system.api_error:${actor.businessId}:search:${errorCode}:${minute}`,
    }); });
  } catch {
    // The search response is unchanged.
  }
}

/**
 * One diagnostic per posting attempt for Purchase, Sale and Production receive, keyed by the
 * client's operation ID so a founder can line up a merchant report with what the server did:
 * first commit, replay of an already committed request, or refusal. Never throws.
 */
export async function notePosting(input: {
  actor: { businessId: string; userId?: string | null };
  name: Extract<OpsEventName, "purchase.created" | "purchase.failed" | "sale.completed" | "sale.failed" | "production.receipt_created" | "production.receipt_failed">;
  operationId: string;
  entityType: string;
  entityId?: string | null;
  outcome: "first" | "replay" | "refused";
  httpStatus?: number;
  message?: string;
}) {
  try {
    if (!isUuid(input.operationId) || !isUuid(input.actor.businessId)) return;
    const failed = input.outcome === "refused";
    const errorCode = failed ? classifyOperationalError(input.message || "") : null;
    const context = await requestContext();
    await runDiagnostic(async () => { await recordOpsEvent({
      name: input.name,
      businessId: input.actor.businessId,
      actorUserId: input.actor.userId,
      status: failed ? "failure" : input.outcome === "replay" ? "recovered" : "success",
      correlationId: input.operationId,
      operationId: input.operationId,
      entityType: input.entityType,
      entityId: input.entityId && isUuid(input.entityId) ? input.entityId : null,
      errorCode,
      error: failed ? { message: input.message, classification: errorCode || undefined, source: "api" } : null,
      metadata: { kind: input.outcome, ...(input.httpStatus ? { phase: "http-" + input.httpStatus } : {}) },
      idempotencyKey: `${input.name}:${input.actor.businessId}:${input.operationId}:${input.outcome}${errorCode ? ":" + errorCode : ""}`,
      appVersion: context.appVersion,
      deviceCategory: context.deviceCategory,
      requestId: context.requestId,
    }); });
  } catch {
    // Diagnostics never change the posting result.
  }
}
