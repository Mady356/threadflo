import { NextRequest, NextResponse } from "next/server";
import { engineeringGoalId, requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { policyCatalog } from "@/scripts/engineering-control-plane/phase3/policies.mjs";
import { PlanStore } from "@/scripts/engineering-control-plane/phase3/state.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const response = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });
const statuses: Record<string, number> = {
  invalid_command: 400, invalid_goal: 400, invalid_check: 400, unknown_goal: 404,
  stale_goal: 409, invalid_transition: 409, idempotency_conflict: 409, artifact_unavailable: 409, artifact_integrity_failed: 409,
};

function failure(error: unknown) {
  const code = error instanceof Error && Object.hasOwn(statuses, error.message) ? error.message : "workspace_unavailable";
  return response({ error: code }, statuses[code] ?? 503);
}

function withPlans<T>(run: (store: PlanStore) => T) {
  const directory = process.env.THREADFLO_ENGINEERING_STATE_DIR;
  if (!directory) throw new Error("workspace_unavailable");
  const { store } = openState(directory, PlanStore);
  try { return run(store as PlanStore); }
  finally { store.close(); }
}

async function command(req: NextRequest) {
  const reader = req.body?.getReader();
  if (!reader) throw new Error("invalid_command");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 48_000) { await reader.cancel(); throw new Error("invalid_command"); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { throw new Error("invalid_command"); }
  finally { reader.releaseLock(); }
}

export async function GET(req: NextRequest) {
  if (!await requireEngineeringFounder()) return response({ error: "not_found" }, 404);
  const id = req.nextUrl.searchParams.get("id");
  if (id !== null && !engineeringGoalId.test(id)) return response({ error: "invalid_command" }, 400);
  try {
    if (req.nextUrl.searchParams.has("artifact")) {
      if (!id) return response({ error: "invalid_command" }, 400);
      const artifact = withPlans(store => store.viewedArtifact(id));
      if (req.nextUrl.searchParams.get("artifact") === "download") {
        return new NextResponse(artifact.patch, { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="engineering-${id}.patch"`, "X-Artifact-SHA256": artifact.sha256, "X-Artifact-Verified": String(artifact.verified) } });
      }
      return response(artifact);
    }
    return response({ ...withPlans(store => store.overview(id)), policies: policyCatalog() });
  } catch (error) { return failure(error); }
}

export async function POST(req: NextRequest) {
  const actor = await requireEngineeringFounder();
  if (!actor) return response({ error: "not_found" }, 404);
  if (req.headers.get("origin") !== actor.origin || !req.headers.get("content-type")?.startsWith("application/json")) {
    return response({ error: "origin_denied" }, 403);
  }
  try {
    const input = await command(req);
    return response(withPlans(store => store.details(store.send(actor.id, input))));
  } catch (error) { return failure(error); }
}
