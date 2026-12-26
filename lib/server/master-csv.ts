import { createHash, randomUUID } from "node:crypto";
import { AuthError } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { UUID } from "@/lib/server/sales-workspace";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { readCorrectionCell, writeCsv } from "@/lib/threadflo/csv";
import { correctionColumns, isMasterKind, maxCsvBytes, type ImportRow, type MasterImport, type MasterKind } from "@/lib/threadflo/master-csv";
import { prepareMasterCsv } from "./master-csv-validation";

const privateHeaders = { "Cache-Control": "private, no-store" };

async function scope(entity: string, write = false) {
  if (!UUID.test(entity)) throw new AuthError("Choose a branch.", 400);
  const actor = await requireOperationalActor({ write });
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Import and export require an administrator.", 403);
  return { p_business: actor.businessId, p_group: actor.businessGroupId, p_entity: entity, p_actor: actor.userId };
}

async function call<T>(name: string, args: Record<string, unknown>) {
  const { data, error } = await createSupabaseAdminClient().rpc(name, args);
  if (error) {
    if (error.code === "42501") throw new AuthError("Import or export is not permitted in this branch.", 403);
    if (error.message.includes("merchant_csv_changed")) throw new AuthError("This import ID belongs to a different file. Check the original import.", 409);
    console.warn("Merchant CSV database operation unavailable", { operation: name, code: error.code });
    throw new AuthError("The service could not verify the result. Check the original import before confirming again.", 503);
  }
  return data as T;
}

/**
 * The importer's own sign-in, role and branch check, for a caller that reads a file and saves nothing.
 * It asks the database for a saved import under an ID that matches none, so `merchant_csv_scope` runs
 * exactly as it does for a review, and nothing is read back or written.
 */
export async function importAccess(entity: string, kind: MasterKind) {
  await call("merchant_csv_read", { ...await scope(entity, true), p_kind: kind, p_id: randomUUID(), p_corrections: false });
}

function csvResponse(filename: string, rows: Iterable<readonly unknown[]>) {
  return new Response(writeCsv(rows), { headers: {
    ...privateHeaders,
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="' + filename + '"',
    "X-Content-Type-Options": "nosniff",
  } });
}

export async function importRequest(request: Request) {
  const url = new URL(request.url), params = url.searchParams;
  const writing = request.method === "POST";
  if (writing && request.headers.get("origin") && request.headers.get("origin") !== url.origin) {
    throw new AuthError("Request not allowed.", 403);
  }
  const kind = params.get("kind") || "", id = params.get("id") || "", entity = params.get("entity") || "";
  if (!isMasterKind(kind) || !UUID.test(id)) throw new AuthError("Choose a valid import.", 400);
  const args = { ...await scope(entity, writing), p_kind: kind, p_id: id };
  let result: MasterImport | null;
  if (writing && params.get("action") === "review") {
    const filename = (params.get("file") || "").trim();
    if (!filename || filename.length > 240 || /[\u0000-\u001f\u007f]/.test(filename)) {
      throw new AuthError("Choose a valid CSV filename.", 400);
    }
    let parsed: ReturnType<typeof prepareMasterCsv>, fingerprint: string;
    try {
      const bytes = await (await boundedBody(request, maxCsvBytes)).arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      parsed = prepareMasterCsv(kind, text, params.get("rows") === "original");
      fingerprint = createHash("sha256").update(filename).update("\0").update(Buffer.from(bytes)).digest("hex");
    } catch (error) {
      const message = error instanceof VisionError && error.status === 413 ? "Choose a CSV up to 2 MB."
        : error instanceof TypeError ? "Save the file as UTF-8 CSV." : (error as Error).message;
      throw new AuthError(message, error instanceof VisionError ? error.status : 400);
    }
    result = await call("merchant_csv_review", {
      ...args, p_file: filename, p_fingerprint: fingerprint, p_headers: parsed.headers, p_rows: parsed.rows,
    });
  } else if (writing && params.get("action") === "confirm") {
    result = await call("merchant_csv_confirm", args);
  } else if (!writing) {
    const corrections = params.get("download") === "corrections";
    result = await call("merchant_csv_read", { ...args, p_corrections: corrections });
    if (result && corrections) {
      const report = result as Omit<MasterImport, "rows"> & { headers: string[]; rows: (ImportRow & { values: string[] })[] };
      const diagnostics = correctionColumns.map(value => value.toLowerCase());
      const keys = report.headers.map(value => value.trim().toLowerCase());
      const corrected = diagnostics.every(value => keys.includes(value));
      const kept = report.headers.map((value, index) => ({ value, index }))
        .filter(({ index }) => !diagnostics.includes(keys[index]));
      const preserved = (value: string) => corrected ? readCorrectionCell(value) : value;
      return csvResponse("threadflo-" + kind + "-corrections.csv", [
        [...kept.map(({ value }) => value), ...correctionColumns],
        ...report.rows.map(row => [
          ...kept.map(({ index }) => preserved(row.values[index] || "")), row.number, row.reason,
          row.values.length > report.headers.length ? JSON.stringify(row.values.slice(report.headers.length)) : "",
        ]),
      ]);
    }
  } else {
    throw new AuthError("Choose Review or Confirm.", 400);
  }
  if (!result) throw new AuthError("This import was not found in your current branch.", 404);
  return Response.json(result, { headers: privateHeaders });
}

const exportHeaders = [
  "Product ID", "Design ID", "Identity", "Branch ID", "Branch", "Name", "Category", "Status", "Product type", "Code",
  "Retained aliases (JSON)", "Supplier article code", "Catalogue barcode", "Fabric", "Colour", "Size", "Occasion", "HSN reference",
  "Unit", "Default retail (INR, GST included)", "Default wholesale (INR)", "Default cost (INR)", "Linked legacy master ID",
];

export async function productExport(request: Request) {
  const args = await scope(new URL(request.url).searchParams.get("entity") || "");
  const rows: unknown[][] = [exportHeaders];
  let cursor: string | null = null;
  do {
    const page: { rows: unknown[][]; next: string | null } =
      await call("merchant_csv_product_page", { ...args, p_after: cursor });
    for (const fields of page.rows) {
      fields[10] = JSON.stringify(fields[10]);
      rows.push(fields);
    }
    if (page.next && (!page.rows.length || (cursor && page.next <= cursor))) {
      throw new AuthError("The catalogue export could not be completed. Try again.", 503);
    }
    cursor = page.next;
  } while (cursor);
  return csvResponse("threadflo-products.csv", rows);
}
