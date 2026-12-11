import { InvalidCashFile, MAX_FILE_BYTES } from "@/lib/intelligence/cash-reconciliation/import-format";
import { importCashFile, recentBankEvidence } from "@/lib/server/cash-imports";
import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { cashFixturesEnabled, listSettlementBatches, settlementDetail } from "@/lib/server/cash-reconciliation";
import { intelligenceActor, uuid } from "@/lib/server/intelligence-workspace";

export const runtime = "nodejs";
const reply = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

async function readCsv(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "text/csv")
    throw new AuthError("Upload a UTF-8 CSV file.", 415);
  const reader = request.body?.getReader();
  if (!reader) throw new InvalidCashFile("Choose a CSV file.");
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new AuthError("File exceeds 128 KiB.", 413);
      }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts)); }
  catch { throw new InvalidCashFile("Save the file as UTF-8 CSV."); }
}

async function handle(request: Request) {
  try {
    if (!cashFixturesEnabled()) throw new AuthError("Cash reconciliation is unavailable.", 404);
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (request.method === "POST" && origin && origin !== url.origin)
      throw new AuthError("Request not allowed.", 403);
    const actor = await intelligenceActor();
    const entity = uuid(url.searchParams.get("entity"));
    const source = url.searchParams.get("import");
    if (source !== null) {
      if (source === "bank" && request.method === "GET") return reply(await recentBankEvidence(actor, entity));
      if (request.method !== "POST" || (source !== "bank" && source !== "cod" && source !== "cod_allocations")) throw new AuthError("Unknown import.", 400);
      const header = (name: string) => {
        try { return decodeURIComponent(request.headers.get(name) ?? ""); }
        catch { throw new InvalidCashFile("Invalid import details."); }
      };
      const accounts = source === "cod_allocations"
        ? { bank: header("x-cash-bank-account"), provider: header("x-cash-courier-account") } : undefined;
      return reply(await importCashFile(actor, entity, source, await readCsv(request), header("x-cash-file-name"), accounts));
    }
    const batch = url.searchParams.get("batch");
    const caseId = url.searchParams.get("case");
    if (request.method === "POST") return reply(await settlementDetail(actor, entity, { batch: uuid(batch) }, true));
    if (caseId !== null) return reply(await settlementDetail(actor, entity, { caseId: uuid(caseId) }));
    if (batch !== null) return reply(await settlementDetail(actor, entity, { batch: uuid(batch) }));
    return reply(await listSettlementBatches(actor, entity));
  } catch (error) {
    if (error instanceof InvalidCashFile) return reply({ error: error.message }, 400);
    return error instanceof AuthError ? reply({ error: error.message }, error.status)
      : reply({ error: "Cash settlement evidence is temporarily unavailable." }, 503);
  }
}
export const GET = handle;
export const POST = handle;
