import type { NextRequest } from "next/server";
import { handleMail, MailError, mailboxByKey, mailStored, maximumMailBytes } from "@/lib/hq-mail/store";
import { workerDatabase, workerReply } from "@/lib/living-map/hq-worker-http";
import { readEngineeringCommand } from "@/lib/observability/engineering-http";

// The hosted HQ database is in the US; keep HQ functions next to it.
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The founder's own Gmail script (docs/architecture/hq-mail.md). The key is checked before the body is read. */
export async function POST(req: NextRequest) {
  try {
    const db = workerDatabase(req);
    if (!db) return workerReply({ error: "not_found" }, 404);
    const mailbox = await mailboxByKey(db, req.headers.get("authorization"));
    // A missing table is HQ's fault, not the key's: the script stops for good on 401.
    if (!mailbox) return await mailStored(db) ? workerReply({ error: "unauthorized" }, 401) : workerReply({ error: "mail_unstored" }, 503);
    const body = await readEngineeringCommand(req, maximumMailBytes).catch(() => null);
    return workerReply(await handleMail(db, mailbox, body));
  } catch (error) {
    if (error instanceof MailError) return workerReply({ error: error.code }, error.status);
    // The class only. Nothing from an email reaches the log.
    console.error("[hq-mail] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return workerReply({ error: "unavailable" }, 503);
  }
}
