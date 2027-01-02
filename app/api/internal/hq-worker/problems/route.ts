import { NextRequest } from "next/server";
import { sampleView } from "@/lib/hq-problems/sample";
import { problemsPage } from "@/lib/hq-problems/service";
import { agreeProblems, moveProblem, removeProblem, restoreProblem, saveProblem } from "@/lib/hq-problems/store";
import { ProblemsError } from "@/lib/hq-problems/view";
import { componentRegistry } from "@/lib/living-map/component-workspace-server";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { founderLabels } from "@/lib/living-map/hq-logistics";
import { configuredFounderLabel, founderLabelFor } from "@/lib/living-map/hq-todos-view";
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

/** Problems (docs/architecture/hq-problems.md): founders only, on the hosted HQ only, like the rest of the founder API. */
async function access(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  if (!founder) return null;
  const config = hostedHqConfig();
  // A founder's own machine in design preview shows an invented example and saves nothing.
  if (!config) return designPreview() ? { founder, db: null, sample: true } : null;
  if (process.env.THREADFLO_HQ_CHATGPT_READER === "1" || req.headers.get("host") !== new URL(config.origin).host) return null;
  let db = null;
  try { db = hostedDatabase(); } catch { /* No usable database setting: the page says so. */ }
  return { founder, db, sample: false };
}

function failed(error: unknown) {
  if (error instanceof ProblemsError) return workerReply({ error: error.code }, error.status);
  // The class only. Nothing a founder typed, and nothing a shop said, reaches the log.
  console.error("[hq-problems] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
  return workerReply({ error: "workspace_unavailable" }, 503);
}

/** The problem statement and everything under it. */
export async function GET(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  const founders = founderLabels(), { founder } = allowed;
  // Who changed a problem last: the label in HQ's settings, or the signed-in founder's own.
  const labels = (id: string) => id === founder.id ? founderLabelFor(founders, { id, email: founder.email }) : configuredFounderLabel(founders, id, process.env.THREADFLO_HQ_FOUNDER_LABELS);
  return workerReply(allowed.sample ? sampleView() : await problemsPage(allowed.db, labels));
}

export async function POST(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, allowed.founder.origin)) return workerReply({ error: "origin_denied" }, 403);
  try {
    const body = await readEngineeringCommand(req, 65_536).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ProblemsError("invalid_command");
    const { db, founder } = allowed;
    if (allowed.sample) throw new ProblemsError("sample_only", 409);
    if (!db) throw new ProblemsError("workspace_unavailable", 503);
    if (body.action === "save") {
      const parts = new Set(componentRegistry().components.map(component => component.id));
      return workerReply(await saveProblem(db, founder.id, body, id => parts.has(id)));
    }
    if (body.action === "move") return workerReply(await moveProblem(db, body));
    if (body.action === "agree") return workerReply(await agreeProblems(db, founder.id, body));
    if (body.action === "remove") return workerReply(await removeProblem(db, founder.id, body));
    if (body.action === "restore") return workerReply(await restoreProblem(db, founder.id, body));
    throw new ProblemsError("invalid_command");
  } catch (error) { return failed(error); }
}
