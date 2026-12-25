import { NextRequest } from "next/server";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { workerReply } from "@/lib/living-map/hq-worker-http";
import { deleteFile, filesStatus, filesView, finishUpload, openFile, saveFile, startUpload } from "@/lib/living-map/hq-files";
import { filesConfig, filesMissing, filesStorage } from "@/lib/living-map/hq-files-storage";
import { FilesError } from "@/lib/living-map/hq-files-view";
import { noteItems } from "@/lib/living-map/hq-slack-notes-route";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * HQ's files (docs/architecture/hq-files.md): founders only, on the hosted HQ only, like the rest of the founder API.
 * No file passes through this route. It answers with a signed address and the founder's browser sends the file straight
 * to the private bucket; opening a file answers with a link that works for 60 seconds.
 */
async function access(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  const config = founder && hostedHqConfig();
  if (!founder || !config || process.env.THREADFLO_HQ_CHATGPT_READER === "1" || req.headers.get("host") !== new URL(config.origin).host) return null;
  let db = null;
  try { db = hostedDatabase(); } catch { /* No usable database setting: shown in Keys & settings. */ }
  return { founder, db };
}
const storage = () => { const config = filesConfig(); return config && filesStorage(config); };
const items = () => new Set(noteItems().map(item => item.id));

export async function GET(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  return workerReply(await filesView(allowed.db, filesMissing()));
}

export async function POST(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, allowed.founder.origin)) return workerReply({ error: "origin_denied" }, 403);
  try {
    const body = await readEngineeringCommand(req, 16_384).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new FilesError("invalid_command");
    const { db, founder } = allowed;
    if (!db) throw new FilesError("files_unstored");
    if (body.action === "start") return workerReply(await startUpload(db, storage(), founder.id, body, items()));
    if (body.action === "finish") return workerReply(await finishUpload(db, storage(), founder.id, body));
    if (body.action === "open") return workerReply(await openFile(db, storage(), body));
    if (body.action === "save") return workerReply(await saveFile(db, founder.id, body, items()));
    if (body.action === "delete") return workerReply(await deleteFile(db, storage(), founder.id, body));
    throw new FilesError("invalid_command");
  } catch (error) {
    if (error instanceof FilesError) return workerReply({ error: error.code }, filesStatus(error.code));
    // The class only. What the founder typed, a file's name and its address never reach the log.
    console.error("[hq-files] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return workerReply({ error: "workspace_unavailable" }, 503);
  }
}
