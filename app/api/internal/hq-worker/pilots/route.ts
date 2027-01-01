import { NextRequest } from "next/server";
import { sampleView } from "@/lib/hq-pilots/sample";
import { pilotsPage } from "@/lib/hq-pilots/service";
import { makeKey, removeShop, saveShop } from "@/lib/hq-pilots/store";
import { PilotsError } from "@/lib/hq-pilots/view";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { workerReply } from "@/lib/living-map/hq-worker-http";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";

// The hosted HQ database is in the US; keep HQ functions next to it.
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

// The local design preview, on the same terms as the workspace route's designFixture. It can never be true on the hosted HQ.
const designPreview = () => process.env.THREADFLO_MAP_DESIGN_FIXTURE === "1" && process.env.THREADFLO_BRAIN_MODE === "fixture"
  && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");

/** Pilots (docs/architecture/hq-pilots.md): founders only, on the hosted HQ only, like the rest of the founder API. */
async function access(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  if (!founder) return null;
  const config = hostedHqConfig();
  // A founder's own machine in design preview shows three invented shops and saves nothing.
  if (!config) return designPreview() ? { founder, db: null, sample: true } : null;
  if (process.env.THREADFLO_HQ_CHATGPT_READER === "1" || req.headers.get("host") !== new URL(config.origin).host) return null;
  let db = null;
  try { db = hostedDatabase(); } catch { /* No usable database setting: the page says so. */ }
  return { founder, db, sample: false };
}

function failed(error: unknown) {
  if (error instanceof PilotsError) return workerReply({ error: error.code }, error.status);
  // The class only. Nothing a founder typed reaches the log.
  console.error("[hq-pilots] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
  return workerReply({ error: "workspace_unavailable" }, 503);
}

/** The shops, what the app last counted in each, and how the link to the app stands. */
export async function GET(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  try {
    return workerReply(allowed.sample ? sampleView(new Date().toISOString()) : await pilotsPage(allowed.db));
  } catch (error) { return failed(error); }
}

export async function POST(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, allowed.founder.origin)) return workerReply({ error: "origin_denied" }, 403);
  try {
    const body = await readEngineeringCommand(req, 4096).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new PilotsError("invalid_command");
    const { db, founder } = allowed;
    if (allowed.sample) throw new PilotsError("sample_only", 409);
    if (!db) throw new PilotsError("workspace_unavailable", 503);
    if (body.action === "shop_save") return workerReply(await saveShop(db, founder.id, body));
    if (body.action === "shop_remove") return workerReply(await removeShop(db, founder.id, body));
    // The key is shown once, in this reply, and is never stored or logged.
    if (body.action === "key_make") return workerReply(await makeKey(db, founder.id));
    throw new PilotsError("invalid_command");
  } catch (error) { return failed(error); }
}
