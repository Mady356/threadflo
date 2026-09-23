/**
 * Browser client for the operational backend cutover.
 * When unavailable, callers keep using local OSStore mutations.
 */
export type OperationalMutationOperation =
  | "godown_transfer"
  | "sale"
  | "purchase_inward"
  | "job_issue"
  | "job_receive"
  | "purchase_return"
  | "sales_return";

export function isOperationalBackendPreferred() {
  if (typeof window === "undefined") return false;
  return process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND === "supabase";
}

export async function mutateOperational(input: {
  operation: OperationalMutationOperation;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  claimedBusinessId?: string | null;
}): Promise<{ ok: true; duplicate: boolean; result: Record<string, unknown>; isDemo?: boolean } | { ok: false; status: number; error: string }> {
  try {
    const res = await fetch("/api/operational/mutate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(input),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, error: String(json.error || res.statusText || "mutation_failed") };
    }
    return {
      ok: true,
      duplicate: Boolean(json.duplicate),
      result: (json.result || {}) as Record<string, unknown>,
      isDemo: Boolean(json.isDemo),
    };
  } catch (error) {
    return { ok: false, status: 0, error: error instanceof Error ? error.message : "network_error" };
  }
}

export async function queryOperationalSnapshot(businessId?: string | null) {
  const qs = businessId ? `?businessId=${encodeURIComponent(businessId)}` : "";
  const res = await fetch(`/api/operational/query${qs}`, {
    method: "GET",
    cache: "no-store",
    credentials: "include",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false as const, status: res.status, error: String(json.error || "query_failed") };
  }
  return { ok: true as const, ...json };
}
