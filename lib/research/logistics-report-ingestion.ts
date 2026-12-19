/** Provider-owned report interpretation using the shared file store and worker queue. */
import { withActor, type Db } from "./db";
import { AccessDenied, ResearchError } from "./contract";
import { ingestFile, sniff, MAX_UPLOAD_BYTES } from "./files/ingest";
import { parseCsv, parseXlsx, type Sheet } from "./files/tabular";
import { canonicalJson, parseLossless, sha256, type JsonValue } from "./json";
import { maskPayload } from "./sensitive";
import { audit } from "./audit";
import { requestConnect } from "./connections";
import { preparedReportCredentials } from "./logistics-report-attestation";
import {
  interpretLogisticsReport, partitionDelhiveryReportCohort, reportSheetFromJson,
  logisticsReportEvidenceRows,
  LogisticsReportError, type LogisticsReportInterpretation, type LogisticsProvider,
  type LogisticsReportKind, type ReportMapping, type ReportProvenance,
} from "./adapters/logistics-reports";

export interface LogisticsReportSpec {
  tenantId: string; documentId: string; provider: LogisticsProvider; kind: LogisticsReportKind;
  accountId: string; clientName?: string; period: { from: string; to: string };
  timezone: string; currency: string; generatedAt: string | null;
  sheetIndex?: number; jsonKeys?: string[]; mapping: ReportMapping;
  authorizationReference: string; units?: ReportProvenance["units"];
}

async function storedOriginal(db: Db, actor: string, tenantId: string, documentId: string) {
  return withActor(db, actor, async tx => {
    const tenant = (await tx.query("select id,consent_reference from research.tenants where id=$1", [tenantId])).rows[0];
    if (!tenant || !(await tx.query("select research.can($1,'import') as ok", [tenantId])).rows[0].ok) throw new AccessDenied("Report interpretation requires the tenant import grant");
    const doc = (await tx.query(`select d.id,original.filename,original.sha256,original.content
      from research.documents d cross join lateral research.original_document(d.id,'interpret_upload') original
      where d.id=$1 and d.tenant_id=$2`, [documentId, tenantId])).rows[0];
    if (!doc) throw new AccessDenied("An authorized original uploaded report and tenant sensitive scope are required");
    if (sha256(doc.content) !== doc.sha256) throw new ResearchError("Stored original checksum mismatch", "invalid_report", 422);
    return { tenant, doc };
  });
}

function sheetsFor(bytes: Buffer, filename: string, keys?: string[]): Sheet[] {
  const kind = sniff(bytes, filename);
  if (kind === "csv") return [parseCsv(bytes.toString("utf8"), "csv")];
  if (kind === "xlsx") return parseXlsx(bytes).sheets;
  if (kind === "json") {
    const values = parseLossless(bytes.toString("utf8").replace(/^\uFEFF/, ""));
    if (!Array.isArray(values) || !values.every(v => v !== null && typeof v === "object" && !Array.isArray(v))) throw new ResearchError("JSON report must be an array of objects", "invalid_report", 422);
    const sourceKeys = keys ?? [...new Set(values.flatMap(v => Object.keys(v!)))];
    return [reportSheetFromJson(values, sourceKeys)];
  }
  throw new ResearchError("PDF originals are preserved, but their report columns are not extracted", "unsupported_report_format", 422);
}

/** Header-only preparation never returns raw rows, tokens, original bytes or AWBs. */
export async function prepareLogisticsReport(db: Db, actor: string, input: { tenantId: string; filename: string; bytes: Buffer }) {
  if (input.bytes.length > MAX_UPLOAD_BYTES) throw new ResearchError("Report exceeds shared upload limit", "too_large", 413);
  const original = await ingestFile(db, actor, { ...input, documentOnly: true });
  const doc = await withActor(db, actor, async tx => (await tx.query(
    "select id,filename,sha256 from research.documents where id=$1 and tenant_id=$2 and origin='upload'", [original.documentId,input.tenantId])).rows[0]);
  if (!doc || sha256(input.bytes) !== doc.sha256) throw new ResearchError("Stored original checksum mismatch", "invalid_report", 422);
  const sheets = sheetsFor(input.bytes, doc.filename);
  return {
    original: { documentId: doc.id, sha256: doc.sha256, filename: doc.filename, datasets: original.datasets },
    sheets: sheets.map((sheet, index) => ({ index, name: sheet.name, headers: sheet.headers, rows: sheet.rows.length, warnings: sheet.warnings })),
    compatibility: "unverified_explicit_mapping",
  };
}

async function interpretationFor(db: Db, actor: string, spec: LogisticsReportSpec) {
  const { tenant, doc } = await storedOriginal(db, actor, spec.tenantId, spec.documentId);
  if (!spec.authorizationReference || spec.authorizationReference !== tenant.consent_reference) throw new AccessDenied("Report authorization reference must match the recorded tenant consent");
  const sheets = sheetsFor(doc.content, doc.filename, spec.jsonKeys);
  const index = spec.sheetIndex ?? 0;
  if (!Number.isSafeInteger(index) || index < 0 || index >= sheets.length) throw new ResearchError("Invalid report sheet selection", "invalid_report", 422);
  const report = interpretLogisticsReport({
    provider: spec.provider, kind: spec.kind, sheet: sheets[index], mapping: spec.mapping,
    provenance: {
      tenantId: spec.tenantId, accountId: spec.accountId, clientName: spec.clientName,
      documentId: doc.id, sha256: doc.sha256, filename: doc.filename,
      period: spec.period, timezone: spec.timezone, currency: spec.currency,
      generatedAt: spec.generatedAt, units: spec.units,
    },
    // A live merchant report is never inferred merely from an uploaded file or label.
    synthetic: false,
  });
  return { report, doc };
}

function reportPartitions(report: LogisticsReportInterpretation, authorizationRef: string) {
  if (report.provider !== "delhivery" || report.kind !== "shipment_history") return [];
  return partitionDelhiveryReportCohort(report, {
    tenantId: report.provenance.tenantId, accountId: report.provenance.accountId,
    clientName: report.provenance.clientName ?? "", reportDocumentId: report.provenance.documentId,
    reportSha256: report.provenance.sha256, authorizationRef,
  });
}

/** Original bytes + interpreted derivative both use ingestFile; no separate persistence. */
export async function ingestLogisticsInterpretation(db: Db, actor: string, spec: LogisticsReportSpec) {
  const { report, doc } = await interpretationFor(db, actor, spec);
  const envelopes = logisticsReportEvidenceRows(report);
  const derived = await ingestFile(db, actor, {
    tenantId: spec.tenantId, filename: `derived-${report.provider}-${report.kind}-${doc.sha256.slice(0, 12)}.json`,
    bytes: Buffer.from(canonicalJson(envelopes as unknown as JsonValue)),
  });
  let partitions: ReturnType<typeof reportPartitions> = [];
  let cohortLimitation: string | null = null;
  try { partitions = reportPartitions(report, spec.authorizationReference); }
  catch (error) { if (!(error instanceof LogisticsReportError)) throw error; cohortLimitation = error.message; }
  await withActor(db, actor, tx => audit(tx, actor, spec.tenantId, "logistics_report_interpreted", doc.id, {
    provider: spec.provider, report_kind: spec.kind, rows: report.rows.length,
    derivative_document: derived.documentId, compatibility: report.compatibility,
  }));
  return {
    original: { documentId: doc.id, sha256: doc.sha256, filename: doc.filename },
    derivative: derived,
    summary: {
      compatibility: report.compatibility, classification: report.classification,
      rows: report.rows.length, usableRows: report.rows.filter(r => r.usable && !r.duplicateOf).length,
      duplicateRows: report.rows.filter(r => r.duplicateOf).length,
      invalidRows: report.rows.filter(r => !r.usable).length,
      missingMappedFields: report.missingMappedFields,
      unmappedFields: report.unmappedFields,
      missingGenerationTimestamp: report.provenance.generatedAt === null,
      warnings: report.warnings, limitations: report.limitations, cohortLimitation,
    },
    // Only metadata leaves the API; report AWBs stay in the worker-bound credential envelope.
    partitions: partitions.map(p => ({ index: p.partition.index, total: p.partition.total, count: p.partition.selectedAwbs, coverage: p.coverage })),
    preview: envelopes.slice(0, 3).map(row => maskPayload(row)),
  };
}

/** Re-derive account-bound cohort from the stored original, then use standard worker connect. */
export async function connectLogisticsReport(db: Db, actor: string, input: {
  spec: LogisticsReportSpec; partitionIndex: number; apiToken: string; writeAccessExceptionReference: string; synthetic: boolean; staging?: boolean;
}) {
  const { report } = await interpretationFor(db, actor, input.spec);
  const partitions = reportPartitions(report, input.spec.authorizationReference);
  const partition = partitions.find(p => p.partition.index === input.partitionIndex);
  if (!partition) throw new ResearchError("Select a valid report partition", "invalid_report", 422);
  // The staging variant is a separate reviewed adapter with a fixed staging origin.
  const provider = input.synthetic ? "synthetic.delhivery" : input.staging ? "delhivery.staging" : "delhivery";
  // An in-flight run must finish with its exact cohort; reconnecting cannot change it.
  await withActor(db, actor, async tx => {
    const live = (await tx.query("select r.id from research.import_runs r join research.connections c on c.id=r.connection_id where c.tenant_id=$1 and c.provider=$2 and c.external_account_id=$3 and r.status in ('queued','running') limit 1", [input.spec.tenantId, provider, input.spec.accountId])).rows[0];
    if (live) throw new ResearchError("Finish or cancel the current cohort collection before selecting another partition", "cohort_run_active", 409);
  });
  const existing = await withActor(db, actor, async tx => (await tx.query("select id,credential_epoch from research.connections where tenant_id=$1 and provider=$2 and external_account_id=$3", [input.spec.tenantId, provider, input.spec.accountId])).rows[0] ?? null);
  return requestConnect(db, actor, {
    tenantId: input.spec.tenantId, provider,
    credentials: preparedReportCredentials({
      api_token: input.apiToken, account_id: input.spec.accountId,
      client_name: input.spec.clientName ?? "", account_authorization_reference: input.spec.authorizationReference,
      write_access_exception_reference: input.writeAccessExceptionReference,
      report_cohort: JSON.stringify(partition),
    }, { actor, tenantId: input.spec.tenantId, provider, accountId: input.spec.accountId, expectedConnectionId: existing?.id ?? null, expectedCredentialEpoch: existing?.credential_epoch ?? null }),
  });
}
