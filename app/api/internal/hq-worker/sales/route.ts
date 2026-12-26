import { NextRequest } from "next/server";
import { salesChat, salesView, sendMail, suggestReply, unsendMail } from "@/lib/hq-sales/service";
import { removeKit, removePerson, saveDraft, saveKit, savePerson } from "@/lib/hq-sales/store";
import { SalesError } from "@/lib/hq-sales/view";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { founderLabels } from "@/lib/living-map/hq-logistics";
import { founderLabelFor } from "@/lib/living-map/hq-todos-view";
import { workerReply } from "@/lib/living-map/hq-worker-http";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";

// The hosted HQ database is in the US; keep HQ functions next to it.
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** Sales (docs/architecture/hq-sales.md): founders only, on the hosted HQ only, like the rest of the founder API. */
async function access(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  const config = founder && hostedHqConfig();
  if (!founder || !config || process.env.THREADFLO_HQ_CHATGPT_READER === "1" || req.headers.get("host") !== new URL(config.origin).host) return null;
  let db = null;
  try { db = hostedDatabase(); } catch { /* No usable database setting: the page says so. */ }
  const founders = founderLabels();
  return { founder, db, founders, me: { id: founder.id, label: founderLabelFor(founders, { id: founder.id, email: founder.email }) } };
}

function failed(error: unknown) {
  if (error instanceof SalesError) return workerReply({ error: error.code }, error.status);
  // The class only. Nothing a founder typed, and nothing from a chat or an email, reaches the log.
  console.error("[hq-sales] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
  return workerReply({ error: "workspace_unavailable" }, 503);
}

/** The sheet and the kit, or with ?person= and ?channel= one person's conversation. */
export async function GET(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  try {
    const person = req.nextUrl.searchParams.get("person");
    if (person === null) return workerReply(await salesView(allowed.db, allowed.me, allowed.founders, req.headers.get("x-vercel-oidc-token")));
    if (!allowed.db) throw new SalesError("sales_unstored", 409);
    return workerReply(await salesChat(allowed.db, allowed.me, person, req.nextUrl.searchParams.get("channel")));
  } catch (error) { return failed(error); }
}

export async function POST(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, allowed.founder.origin)) return workerReply({ error: "origin_denied" }, 403);
  try {
    const body = await readEngineeringCommand(req, 16_384).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new SalesError("invalid_command");
    const { db, founder, me } = allowed;
    if (!db) throw new SalesError("sales_unstored", 409);
    if (body.action === "person_save") return workerReply(await savePerson(db, founder.id, body, allowed.founders));
    if (body.action === "person_remove") return workerReply(await removePerson(db, founder.id, body));
    if (body.action === "kit_save") return workerReply(await saveKit(db, founder.id, body));
    if (body.action === "kit_remove") return workerReply(await removeKit(db, founder.id, body));
    if (body.action === "draft_save") return workerReply(await saveDraft(db, founder.id, body));
    if (body.action === "mail_send") return workerReply(await sendMail(db, me, body));
    if (body.action === "mail_unsend") return workerReply(await unsendMail(db, me, body));
    if (body.action === "suggest") return workerReply(await suggestReply(db, me, body.person, body.channel, req.headers.get("x-vercel-oidc-token")));
    throw new SalesError("invalid_command");
  } catch (error) { return failed(error); }
}
