/**
 * Staging/production cutover: commit finalized ops to Supabase before local success.
 */
import {
  isOperationalBackendPreferred,
  mutateOperational,
  type OperationalMutationOperation,
} from "@/lib/operational/backend-client";
import { hydrateOperationalFromServer } from "@/lib/operational/hydrate";

export function newIdempotencyKey(operation: string, seed?: string) {
  const base = seed?.trim() || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${operation}:${base}`;
}

export type OperationalCommitResult = {
  duplicate: boolean;
  result: Record<string, unknown>;
  isDemo?: boolean;
};

export async function commitOperationalMutation(input: {
  operation: OperationalMutationOperation;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  claimedBusinessId?: string | null;
}): Promise<OperationalCommitResult> {
  if (!isOperationalBackendPreferred()) {
    throw new Error("Operational backend is not enabled.");
  }
  const result = await mutateOperational({
    operation: input.operation,
    idempotencyKey: input.idempotencyKey,
    payload: input.payload,
    claimedBusinessId: input.claimedBusinessId,
  });
  if (!result.ok) {
    throw new Error(result.error || `Failed to commit ${input.operation}`);
  }
  return {
    duplicate: result.duplicate,
    result: result.result,
    isDemo: result.isDemo,
  };
}

export async function refreshOperationalCache(scope?:string) {
  return hydrateOperationalFromServer(scope,{fresh:true});
}
