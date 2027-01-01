import {perfSpan} from '@/lib/server/performance';
import { createHash } from "node:crypto";
import type { AppRole } from "@/lib/auth-types";
import { ROLE_FUNCTION_PRESETS, type FunctionKey } from "@/lib/function-access";
import { AuthError, requireAuth } from "@/lib/server/auth";
import { seesBuyingPrices } from "@/lib/buying-prices";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export type OperationalActor = {
  userId: string;
  businessId: string;
  businessGroupId: string;
  role: AppRole;
  isDemo: boolean;
};

const WRITE_ROLES: AppRole[] = ["owner", "admin", "manager", "staff", "purchase", "production", "inventory", "sales"];

const OPERATION_FUNCTIONS: Record<string, FunctionKey[]> = {
  godown_transfer: ["godown_transfer"],
  sale: ["checkout", "sales_entry"],
  purchase_inward: ["purchase_entry"],
  job_issue: ["job_issue"],
  job_receive: ["job_receive"],
  purchase_return: ["purchase_entry"],
  sales_return: ["return_request"],
};

export function assertOperationRole(role: AppRole, operation: string) {
  const required = OPERATION_FUNCTIONS[operation];
  if (!required) throw new AuthError(`Unsupported operation: ${operation}`, 400);
  if (role === "owner" || role === "admin" || role === "manager") return;
  // Sending goods back or correcting an amount shows what was paid, so it stays with the people who may see that.
  if (operation === "purchase_return" && !seesBuyingPrices(role)) throw new AuthError("Ask a manager to return or correct a saved purchase.", 403);
  const allowed = ROLE_FUNCTION_PRESETS[role] || [];
  if (!required.some((key) => allowed.includes(key))) {
    throw new AuthError("Your role cannot post this operation.", 403);
  }
}

export function idempotencyReplayDecision(
  existing: { status?: string | null; request_hash?: string | null } | null,
  requestHash: string,
): "replay" | "mismatch" | "in_progress" | "start" {
  if (!existing) return "start";
  if (existing.status === "committed") {
    if (existing.request_hash && existing.request_hash !== requestHash) return "mismatch";
    return "replay";
  }
  if (existing.status === "in_progress") return "in_progress";
  return "start";
}

export async function requireOperationalActor(opts?: { write?: boolean }): Promise<OperationalActor> {
  if (!isSupabaseConfigured() || !hasSupabaseAdminClient()) {
    throw new AuthError("Operational backend is not configured.", 503);
  }
  const user = await perfSpan("auth_user",()=>requireAuth());
  if (!user.businessId) throw new AuthError("Business membership required.", 403);
  if (!user.role) throw new AuthError("Role required.", 403);
  if (opts?.write && !WRITE_ROLES.includes(user.role)) {
    throw new AuthError("Insufficient permissions for operational write.", 403);
  }

  const admin = createSupabaseAdminClient();
  const { data: group } = await admin
    .from("business_groups")
    .select("id, is_demo, auth_business_id")
    .or(`auth_business_id.eq.${user.businessId},id.eq.${user.businessId}`)
    .maybeSingle();

  const businessGroupId = (group?.id as string) || user.businessId;
  const isDemo = Boolean(group?.is_demo);

  return {
    userId: user.id,
    businessId: user.businessId,
    businessGroupId,
    role: user.role,
    isDemo,
  };
}

export function hashPayload(payload: unknown) {
  return createHash("sha256").update(JSON.stringify(payload ?? {})).digest("hex");
}

export async function beginIdempotency(input: {
  businessId: string;
  operation: string;
  idempotencyKey: string;
  requestHash: string;
}): Promise<{ replay: true; snapshot: Record<string, unknown> } | { replay: false }> {
  const admin = createSupabaseAdminClient();
  const { data: existing } = await admin
    .from("operational_idempotency_keys")
    .select("*")
    .eq("business_id", input.businessId)
    .eq("operation", input.operation)
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();

  const decision = idempotencyReplayDecision(existing, input.requestHash);
  if (decision === "mismatch") {
    throw new AuthError("Idempotency key was already used with a different payload.", 409);
  }
  if (decision === "replay") {
    return { replay: true, snapshot: (existing?.response_snapshot as Record<string, unknown>) || {} };
  }
  if (decision === "in_progress") {
    throw new AuthError("Duplicate request is already in progress.", 409);
  }

  const { error } = await admin.from("operational_idempotency_keys").upsert(
    {
      business_id: input.businessId,
      operation: input.operation,
      idempotency_key: input.idempotencyKey,
      request_hash: input.requestHash,
      status: "in_progress",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "business_id,operation,idempotency_key" },
  );
  if (error) throw new AuthError(error.message, 500);
  return { replay: false };
}

export async function commitIdempotency(input: {
  businessId: string;
  operation: string;
  idempotencyKey: string;
  snapshot: Record<string, unknown>;
}) {
  const admin = createSupabaseAdminClient();
  await admin
    .from("operational_idempotency_keys")
    .update({
      status: "committed",
      response_snapshot: input.snapshot,
      updated_at: new Date().toISOString(),
      error_message: null,
    })
    .eq("business_id", input.businessId)
    .eq("operation", input.operation)
    .eq("idempotency_key", input.idempotencyKey);
}

export async function failIdempotency(input: {
  businessId: string;
  operation: string;
  idempotencyKey: string;
  errorMessage: string;
}) {
  const admin = createSupabaseAdminClient();
  await admin
    .from("operational_idempotency_keys")
    .update({
      status: "failed",
      error_message: input.errorMessage.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq("business_id", input.businessId)
    .eq("operation", input.operation)
    .eq("idempotency_key", input.idempotencyKey);
}

export async function logOperationalFailure(input: {
  businessId: string;
  operation: string;
  transactionId?: string | null;
  idempotencyKey?: string | null;
  actorUserId?: string | null;
  errorCategory: string;
  message: string;
  metadata?: Record<string, unknown>;
}) {
  if (!hasSupabaseAdminClient()) return;
  const admin = createSupabaseAdminClient();
  await admin.from("operational_mutation_log").insert({
    business_id: input.businessId,
    operation: input.operation,
    transaction_id: input.transactionId || null,
    idempotency_key: input.idempotencyKey || null,
    actor_user_id: input.actorUserId || null,
    error_category: input.errorCategory,
    message: input.message.slice(0, 1000),
    metadata: input.metadata || {},
  });
}
