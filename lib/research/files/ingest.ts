import { withActor, type Db, type Tx } from "../db";
import { AccessDenied, ResearchError, RESEARCH_CONTRACT_VERSION, type SourceRecordInput } from "../contract";
import { isPlainObject, parseLossless, sha256, type JsonValue } from "../json";
import { persistRecords } from "../records";
import { audit } from "../audit";
import { parseCsv, parseXlsx, type Sheet } from "./tabular";
import { assertConnectionConsent } from "../consent";
import { duplicateIds, logicalDatasetKey, rowIdentity, validateSubmission, type FileSubmission } from "./submission";
import type { Cell } from "./tabular";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_JSON_RECORDS = 200_000;

type Kind = "csv" | "xlsx" | "json" | "pdf";

/** Content sniffing; the client's filename and media type are recorded but never trusted. */
export function sniff(bytes: Buffer, filename: string): Kind {
  const head = bytes.subarray(0, 8);
  if (head.toString("latin1", 0, 5) === "%PDF-") return "pdf";
  if (head[0] === 0x50 && head[1] === 0x4b) {
    if (!bytes.includes(Buffer.from("xl/workbook.xml"))) throw new ResearchError("ZIP file is not an XLSX workbook", "unsupported_file", 415);
    return "xlsx";
  }
  if (head.toString("latin1", 0, 2) === "MZ" || head.toString("latin1", 1, 4) === "ELF" || head.toString("latin1", 0, 2) === "#!") throw new ResearchError("executable files are not accepted", "unsupported_file", 415);
  if (bytes.includes(0)) throw new ResearchError("binary file type is not supported", "unsupported_file", 415);
  const text = bytes.toString("utf8");
  if (text.includes("�")) throw new ResearchError("text file is not valid UTF-8", "unsupported_file", 415);
  const t = text.replace(/^﻿/, "").trimStart();
  if ((t.startsWith("{") || t.startsWith("[")) && !/\.csv$/i.test(filename)) return "json";
  return "csv";
}

const MEDIA: Record<Kind, string> = { csv: "text/csv", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", json: "application/json", pdf: "application/pdf" };

function cellText(cells: Cell[]): Record<string, string> {
  return Object.fromEntries(cells.filter((cell) => cell.header).map((cell) => [cell.header as string, cell.raw ?? ""]));
}

async function uploadsConnection(tx: Tx, actor: string, tenantId: string) {
  const existing = (await tx.query("select id, tenant_id, status from research.connections where tenant_id = $1 and provider = 'file.upload' and external_account_id = 'uploads'", [tenantId])).rows[0];
  if (existing) return existing;
  return (await tx.query(
    `insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by)
     values ($1, 'file.upload', '1.0.0', $2, 'uploads', 'Uploaded files', 'file_upload', $3) returning id, tenant_id, status`,
    [tenantId, RESEARCH_CONTRACT_VERSION, actor])).rows[0];
}

export async function ingestFile(db: Db, actor: string, input: { tenantId: string; filename: string; bytes: Buffer; declaredMediaType?: string; documentOnly?: boolean; submission?: FileSubmission }) {
  if (input.bytes.length > MAX_UPLOAD_BYTES) throw new ResearchError(`file exceeds ${MAX_UPLOAD_BYTES} bytes`, "too_large", 413);
  if (!input.bytes.length) throw new ResearchError("empty file", "invalid", 422);
  const filename = input.filename.replace(/[^\w.\- ()]/g, "_").slice(0, 200) || "upload";
  const kind = sniff(input.bytes, filename);
  const digest = sha256(input.bytes);

  // Parse before opening the transaction so a hostile file cannot hold database resources.
  let sheets: Sheet[] = [];
  let workbookWarnings: string[] = [];
  let jsonRecords: Array<{ path: string; value: JsonValue }> = [];
  let status: "tabular_parsed" | "json_parsed" | "not_extracted" | "rejected" = "not_extracted";
  const notes: string[] = [];
  try {
    if (input.documentOnly) notes.push("Original retained byte-for-byte; provider-specific interpretation supplies separately masked research evidence.");
    else if (kind === "csv") { sheets = [parseCsv(input.bytes.toString("utf8"), "csv")]; status = "tabular_parsed"; }
    else if (kind === "xlsx") { const x = parseXlsx(input.bytes); sheets = x.sheets; workbookWarnings = x.warnings; status = "tabular_parsed"; }
    else if (kind === "json") {
      const value = parseLossless(input.bytes.toString("utf8").replace(/^﻿/, ""));
      if (Array.isArray(value)) {
        if (value.length > MAX_JSON_RECORDS) throw new ResearchError(`JSON array exceeds ${MAX_JSON_RECORDS} elements`, "too_large", 413);
        jsonRecords = value.map((v, i) => ({ path: `$[${i}]`, value: v }));
      } else jsonRecords = [{ path: "$", value }];
      status = "json_parsed";
    } else notes.push("PDF stored as an original document; text and tables were not extracted in this phase.");
  } catch (e) {
    if (e instanceof ResearchError && e.code === "unsafe_file") throw e;
    if (e instanceof ResearchError) throw e;
    throw new ResearchError(`file could not be parsed: ${(e as Error).message.slice(0, 120)}`, "unparseable_file", 422);
  }
  notes.push(...workbookWarnings);
  if (input.submission) {
    if (!sheets.length) throw new ResearchError("A column map needs a CSV or Excel file.", "invalid_submission", 422);
    for (const sh of sheets) {
      validateSubmission(input.submission, sh.headers.map((header) => header.text));
      const ids = sh.rows.map((r) => rowIdentity(sh.name, r.row, cellText(r.cells), input.submission).externalId);
      const dup = duplicateIds(ids);
      if (dup.length) throw new ResearchError(`Duplicate values in ${input.submission.idColumn}: ${dup.slice(0, 5).join(", ")}`, "duplicate_rows", 422);
    }
  }

  return withActor(db, actor, async (tx) => {
    const tenant = (await tx.query("select id from research.tenants where id = $1", [input.tenantId])).rows[0];
    if (!tenant) throw new AccessDenied();
    await assertConnectionConsent(tx, input.tenantId, "file.upload", "uploads");
    const conn = await uploadsConnection(tx, actor, input.tenantId);
    const dup = (await tx.query("select id from research.documents where connection_id = $1 and sha256 = $2", [conn.id, digest])).rows[0];
    if (dup) return { documentId: dup.id, duplicate: true, datasets: [] as string[] };
    const doc = (await tx.query(
      `insert into research.documents(tenant_id, connection_id, filename, media_type, sha256, byte_size, content, origin, provenance, extraction_status, extraction_notes, uploaded_by)
       values ($1, $2, $3, $4, $5, $6, $7, 'upload', $8, $9, $10, $11) returning id`,
      [input.tenantId, conn.id, filename, MEDIA[kind], digest, input.bytes.length, input.bytes,
        JSON.stringify({ original_filename: input.filename.slice(0, 300), declared_media_type: input.declaredMediaType ?? null, detected: kind, uploaded_at: new Date().toISOString() }),
        status, JSON.stringify(notes), actor])).rows[0];

    const datasets: string[] = [];
    const ingestSet = async (key: string, descriptor: Record<string, unknown>, records: SourceRecordInput[]) => {
      const ds = (await tx.query(
        `insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor) values ($1, $2, $3, $4)
         on conflict (connection_id, dataset_key) do update set descriptor = excluded.descriptor returning id`,
        [input.tenantId, conn.id, key, JSON.stringify(descriptor)])).rows[0];
      const run = (await tx.query(
        `insert into research.import_runs(tenant_id, connection_id, dataset_id, mode, params, status, requested_by, started_at, finished_at, retrieved_count, distinct_count, pages, expected_count)
         values ($1, $2, $3, 'file', $4, 'completed', $5, now(), now(), $6, $6, 1, $6) returning id`,
        [input.tenantId, conn.id, ds.id, JSON.stringify({ document_id: doc.id }), actor, records.length])).rows[0];
      for (let i = 0; i < records.length; i += 1000) {
        const res = await persistRecords(tx, { tenantId: input.tenantId, connectionId: conn.id, datasetId: ds.id, runId: run.id }, records.slice(i, i + 1000));
        await tx.query("update research.import_runs set versions_created = versions_created + $2 where id = $1", [run.id, res.versionsCreated]);
      }
      await tx.query("update research.datasets set last_run_id = $2, last_complete_run_id = $2, last_complete_at = now() where id = $1", [ds.id, run.id]);
      datasets.push(ds.id);
    };
    const provenance = {
      document_id: doc.id, file_sha256: digest, filename, verified_provider: false,
      ...(input.submission ? { declared_source: input.submission.declaredSource, evidence_class: input.submission.evidenceClass, import_version: input.submission.importVersion, capability: input.submission.capability } : { evidence_class: "uploaded" }),
    };
    const logical = input.submission?.declaredSource?.trim() || filename;
    for (const [si, sh] of sheets.entries()) {
      const key = logicalDatasetKey("sheet", logical, sh.name);
      await ingestSet(key, {
        key, label: `${filename} › ${sh.name}`, objectTypes: ["row"], source: { document_id: doc.id, filename, sheet: sh.name, sheet_index: si },
        headers: sh.headers, headerRow: sh.headerRow, warnings: sh.warnings,
        identity: { field: "sheet!row", semantics: "row position within this file version; not a business identifier", scope: "dataset" },
        pagination: { kind: "none", maxPageSize: 1000, reportsTotal: true }, listCompleteness: "document", consistency: "snapshot",
        incremental: { supported: false, note: "each upload is its own immutable dataset" }, deletion: { semantics: "unknown", note: "not applicable to files" },         history: { available: false, note: "single file" },
        businessCapabilities: [{ capability: input.submission?.capability ?? "documents.files", support: "declared" }],
      }, sh.rows.map((r) => {
        const text = cellText(r.cells);
        return { objectType: "row", externalId: rowIdentity(sh.name, r.row, text, input.submission).externalId, completeness: "document" as const, payload: { sheet: r.sheet, row: r.row, cells: r.cells, mapped: input.submission ? Object.fromEntries(Object.entries(input.submission.columnMap).map(([header, field]) => [field, text[header] ?? null])) : undefined } as unknown as JsonValue, provenance };
      }));
    }
    if (jsonRecords.length) {
      const key = logicalDatasetKey("json", logical);
      await ingestSet(key, {
        key, label: `${filename} › JSON`, objectTypes: [isPlainObject(jsonRecords[0].value) ? "json_object" : "json_value"], source: { document_id: doc.id, filename },
        identity: { field: "$[index]", semantics: "position in the uploaded JSON array; any id fields remain inside the payload unchanged", scope: "dataset" },
        pagination: { kind: "none", maxPageSize: 1000, reportsTotal: true }, listCompleteness: "document", consistency: "snapshot",
        incremental: { supported: false, note: "each upload is its own immutable dataset" }, deletion: { semantics: "unknown", note: "not applicable to files" }, history: { available: false, note: "single file" },
      }, jsonRecords.map((r) => ({ objectType: isPlainObject(r.value) ? "json_object" : "json_value", externalId: r.path, payload: r.value, completeness: "document" as const, provenance })));
    }
    await audit(tx, actor, input.tenantId, "file_ingested", doc.id, { kind, bytes: input.bytes.length, datasets: datasets.length, status });
    return { documentId: doc.id, duplicate: false, datasets, kind, status, notes, sheetWarnings: sheets.map((s) => ({ sheet: s.name, warnings: s.warnings })) };
  });
}
