import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { buildOpsRecord, interpretInsertError, type BuiltOpsRecord, type OpsEventInput } from "@/lib/observability/model";
import { buildPosthogCapture } from "@/lib/observability/posthog";

export type OpsSink = {
  insertEvent(row: Record<string, unknown>): Promise<"ok" | "duplicate" | "failed">;
  insertError(row: Record<string, unknown>): Promise<void>;
  noteSignal(signal: NonNullable<BuiltOpsRecord["signal"]>): Promise<void>;
};

const defaultSink: OpsSink = {
  async insertEvent(row) {
    if (!hasSupabaseAdminClient()) return "failed";
    try {
      const { error } = await createSupabaseAdminClient().from("ops_events").insert(row);
      return interpretInsertError(error?.code);
    } catch {
      return "failed";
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
    signal: AbortSignal.timeout(1500),
  }).catch(() => undefined);
}

/** Optional diagnostics. Never throws. A database or PostHog miss does not fail the caller. */
export async function recordOpsEvent(input: OpsEventInput, sink: OpsSink = defaultSink) {
  try {
    const built = buildOpsRecord(input);
    if (!built) return { ok: false, duplicate: false };
    const inserted = await sink.insertEvent(built.event);
    if (inserted === "failed") return { ok: false, duplicate: false };
    if (inserted === "ok") {
      if (built.error) await sink.insertError(built.error).catch(() => undefined);
      if (built.signal) await sink.noteSignal(built.signal).catch(() => undefined);
      forwardPosthog(built.event);
    }
    return { ok: true, duplicate: inserted === "duplicate" };
  } catch {
    return { ok: false, duplicate: false };
  }
}
