import { AuthError } from "@/lib/server/auth";
import { importAccess } from "@/lib/server/master-csv";
import { parseChoices, StartFileError, startFromFile } from "@/lib/server/start-from-files";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";
import { isMasterKind, maxCsvBytes } from "@/lib/threadflo/master-csv";
import { startFromFilesOn } from "@/lib/threadflo/start-from-files-switch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Reads one of the shop's own files and answers with what Threadflo understood and the import CSV made from it.
 * The file is parsed in memory for this request. Nothing is saved, and no file name, column name or cell is logged.
 * Records are created only when the person takes that CSV through the existing review and confirm.
 */
export async function POST(request: Request) {
  // Off: the same answer as a route that does not exist, before sign-in and before a byte is read.
  if (!startFromFilesOn()) return answer({ error: "Not found" }, 404);
  try {
    const url = new URL(request.url), params = url.searchParams;
    if (request.headers.get("origin") && request.headers.get("origin") !== url.origin) throw new AuthError("Request not allowed.", 403);
    const kind = params.get("kind") || "";
    if (!isMasterKind(kind)) throw new AuthError("Choose items, suppliers or customers.", 400);
    const choices = parseChoices(params.get("choices"));
    // The importer's own check: signed in, owner or admin of this business, and allowed to import this list in this branch.
    await importAccess(params.get("entity") || "", kind);
    const bytes = new Uint8Array(await (await boundedBody(request, maxCsvBytes)).arrayBuffer());
    return answer(startFromFile(bytes, kind, choices));
  } catch (error) {
    if (error instanceof AuthError || error instanceof StartFileError) return answer({ error: error.message }, error.status);
    if (error instanceof VisionError) return answer({ error: error.status === 413 ? "Choose a file up to 2 MB." : "Choose a file." }, error.status);
    console.warn("Start from files could not read a file", { error: error instanceof Error ? error.constructor.name : "unknown" });
    return answer({ error: "This file could not be read. Try again." }, 500);
  }
}
