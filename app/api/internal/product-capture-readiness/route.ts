import { NextResponse } from "next/server";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { captureDB } from "@/lib/server/smart-capture";
import { EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { captureError } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
export async function GET() {
  try {
    const a = await requireOperationalActor();
    if (!["owner", "admin"].includes(a.role))
      throw new AuthError("Administrator access required.", 403);
    const db = captureDB();
    const [schema, workers, queue, storage] = await Promise.all([
      db.rpc("product_capture_readiness"),
      db
        .from("product_worker_heartbeats")
        .select("version,capabilities,last_seen")
        .order("last_seen", { ascending: false })
        .limit(1),
      db
        .from("visual_pipeline_runs")
        .select("created_at", { count: "exact" })
        .eq("business_id", a.businessId)
        .eq("lease_protocol", 1)
        .eq("status", "queued")
        .order("created_at")
        .limit(1),
      db.storage
        .from(EVIDENCE_BUCKET)
        .list(`business/${a.businessId}/capture`, { limit: 1 }),
    ]);
    return NextResponse.json(
      {
        database: schema.error
          ? ["PGRST202", "42883"].includes(schema.error.code)
            ? "reachable"
            : "unavailable"
          : "reachable",
        schema: schema.error
          ? { status: "unavailable", requiredMigration: "041" }
          : schema.data?.schema,
        privateStorage: !storage.error,
        worker: workers.error
          ? { status: "unavailable" }
          : workers.data?.[0]
            ? {
                ...workers.data[0],
                status:
                  Date.now() - Date.parse(workers.data[0].last_seen) < 90000
                    ? "recent"
                    : "stale",
              }
            : { status: "not_seen" },
        queue: queue.error
          ? { status: "unavailable" }
          : {
              waiting: queue.count,
              oldest: queue.data?.[0]?.created_at || null,
            },
        webVersion: process.env.VERCEL_GIT_COMMIT_SHA || "local-unversioned",
        inferenceTriggered: false,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return captureError(e);
  }
}
