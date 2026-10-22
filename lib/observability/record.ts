import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { buildOpsRecord, interpretInsertError, type BuiltOpsRecord, type OpsEventInput } from "@/lib/observability/model";
import { buildPosthogCapture, POSTHOG_TIMEOUT_MS } from "@/lib/observability/posthog";

export const DIAGNOSTIC_TIMEOUT_MS = 1200;

export type EventInsert = { status: "ok" | "duplicate" | "failed"; id?: string };

export type OpsSink = {
  insertEvent(row: Record<string, unknown>): Promise<EventInsert>;
  insertError(row: Record<string, unknown>): Promise<void>;
  noteSignal(signal: NonNullable<BuiltOpsRecord["signal"]>): Promise<void>;
};

function bounded<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), DIAGNOSTIC_TIMEOUT_MS);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(fallback); },
    );
  });
}

const defaultSink: OpsSink = {
  async insertEvent(row) {
    if (!hasSupabaseAdminClient()) return { status: "failed" };
    try {
      const admin = createSupabaseAdminClient();
      const { data, error } = await admin.from("ops_events").insert(row).select("id").maybeSingle();
      if (!error && data && typeof data.id === "string") return { status: "ok", id: data.id };
      if (error?.code === "23505" && typeof row.business_id === "string" && typeof row.idempotency_key === "string") {
        const existing = await admin.from("ops_events").select("id").eq("business_id", row.business_id).eq("idempotency_key", row.idempotency_key).maybeSingle();
        return { status: "duplicate", id: typeof existing.data?.id === "string" ? existing.data.id : undefined };
      }
      return { status: interpretInsertError(error?.code) === "duplicate" ? "duplicate" : "failed" };
    } catch {
      return { status: "failed" };
    }
  },
  async insertError(row) {
    if (!hasSupabaseAdminClient()) return;
    await createSupabaseAdminClient().from("ops_errors").insert(row);
  },
  async noteSignal(signal) {
    if (!hasSupabaseAdminClient()) return;
    await createSupabaseAdminClient().rpc("ops_note_signal", {
      p_fingerprint: signal.fingerprint,
      p_classification: signal.classification,
      p_message: signal.message,
      p_workflow: signal.workflow,
      p_business: signal.businessId,
    });
  },
};

function forwardPosthog(row: Record<string, unknown>) {
  const capture = buildPosthogCapture({
    name: String(row.name),
    businessId: String(row.business_id),
    actorUserId: typeof row.actor_user_id === "string" ? row.actor_user_id : null,
    workflow: String(row.workflow),
    status: String(row.status),
    appVersion: typeof row.app_version === "string" ? row.app_version : null,
    deviceCategory: typeof row.device_category === "string" ? row.device_category : null,
    errorCode: typeof row.error_code === "string" ? row.error_code : null,
    occurredAt: typeof row.occurred_at === "string" ? row.occurred_at : undefined,
  }, { key: process.env.POSTHOG_KEY, host: process.env.POSTHOG_HOST });
  if (!capture || typeof fetch !== "function") return;
  void fetch(capture.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(capture.body),
    signal: AbortSignal.timeout(POSTHOG_TIMEOUT_MS),
  }).catch(() => undefined);
}

export type OpsWriteResult = { ok: boolean; duplicate: boolean; eventId: string | null };

/** Optional diagnostics. Never throws. A database or PostHog miss does not fail the caller. */
export async function recordOpsEvent(input: OpsEventInput, sink: OpsSink = defaultSink): Promise<OpsWriteResult> {
  try {
    const built = buildOpsRecord(input);
    if (!built) return { ok: false, duplicate: false, eventId: null };
    const inserted = await bounded(sink.insertEvent(built.event), { status: "failed" });
    if (inserted.status === "failed") return { ok: false, duplicate: false, eventId: null };
    if (inserted.status === "ok") {
      if (built.error) await bounded(sink.insertError(built.error).then(() => true, () => false), false);
      if (built.signal) await bounded(sink.noteSignal(built.signal).then(() => true, () => false), false);
      forwardPosthog(built.event);
    }
    return { ok: true, duplicate: inserted.status === "duplicate", eventId: inserted.id ?? null };
  } catch {
    return { ok: false, duplicate: false, eventId: null };
  }
}
