import { NextRequest } from "next/server";
import { gmailManifest, gmailScript } from "@/lib/hq-mail/script";
import { connectMailbox, disconnectMailbox, MailError, mailMessages, mailView } from "@/lib/hq-mail/store";
import { founderLabels } from "@/lib/living-map/hq-logistics";
import { founderLabelFor } from "@/lib/living-map/hq-todos-view";
import { workerDatabase, workerReply } from "@/lib/living-map/hq-worker-http";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";

// The hosted HQ database is in the US; keep HQ functions next to it.
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function failed(error: unknown) {
  if (error instanceof MailError) return workerReply({ error: error.code }, error.status);
  console.error("[hq-mail] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
  return workerReply({ error: "workspace_unavailable" }, 503);
}
async function access(req: NextRequest) {
  const founder = await requireEngineeringFounder(), db = founder && workerDatabase(req);
  return founder && db ? { founder, db } : null;
}

/** Gmail in HQ, for founders: the mailboxes and conversations, or with ?threads= the emails of one conversation. */
export async function GET(req: NextRequest) {
  try {
    const allowed = await access(req);
    if (!allowed) return workerReply({ error: "not_found" }, 404);
    const threads = req.nextUrl.searchParams.get("threads");
    return workerReply(threads === null ? await mailView(allowed.db, allowed.founder.id) : { messages: await mailMessages(allowed.db, threads.split(",")) });
  } catch (error) { return failed(error); }
}

export async function POST(req: NextRequest) {
  try {
    const allowed = await access(req);
    if (!allowed) return workerReply({ error: "not_found" }, 404);
    const { founder, db } = allowed;
    if (!sameOriginEngineeringCommand(req, founder.origin)) return workerReply({ error: "origin_denied" }, 403);
    const body = await readEngineeringCommand(req, 1024).catch(() => null);
    if (body?.action === "connect") {
      const key = await connectMailbox(db, { id: founder.id, label: founderLabelFor(founderLabels(), { id: founder.id, email: founder.email }) }, body.mailbox);
      return workerReply({ script: gmailScript(founder.origin + "/api/internal/hq-mail/gmail", key), manifest: gmailManifest });
    }
    if (body?.action === "disconnect") { await disconnectMailbox(db, founder.id, body.mailbox); return workerReply({ ok: true }); }
    throw new MailError("invalid_command");
  } catch (error) { return failed(error); }
}
