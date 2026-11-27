/**
 * Pure interpretations of authorized logistics file reports. Shared ingestFile
 * remains the sole original-byte/storage path; this module has no DB or network.
 * Public help documents report concepts, not stable downloadable column schemas.
 * Therefore every mapping is explicit and native-format compatibility is unverified.
 */
import type { Cell, Row, Sheet } from "../files/tabular";
import { canonicalJson, isPlainObject, payloadHash, RawNumber, type JsonValue } from "../json";
import { isSensitiveName, isSensitiveValue, maskPayload } from "../sensitive";

import { REPORT_FIELDS, REPORT_FIELD_GROUPS, reportFields, providerReportEvidence } from "./logistics-report-fields";
import type { LogisticsProvider, LogisticsReportKind, ReportField, ColumnBinding, ReportMapping, ProviderReportEvidence } from "./logistics-report-fields";
export { REPORT_KINDS, reportFields } from "./logistics-report-fields";
export type { LogisticsProvider, LogisticsReportKind, ReportField, ColumnBinding, ReportMapping } from "./logistics-report-fields";
export interface ReportProvenance {
  tenantId: string; accountId: string; clientName?: string;
  documentId: string; sha256: string; filename: string;
  period: { from: string; to: string }; timezone: string; currency: string; generatedAt: string | null;
  /** Explicit source units; weight/dimensions are never guessed from a column label. */
  units?: { weight?: "kg" | "g"; dimensions?: "cm" | "mm" };
}
export interface ReportRowReference { sheet: string; row: number }
export interface InterpretedReportRow {
  rowReference: ReportRowReference; sourceRow: Row; values: Partial<Record<ReportField, string>>;
  missingFields: ReportField[]; invalidFields: Array<{ field: ReportField; reason: string }>;
  unmappedColumns: number[]; duplicateOf?: ReportRowReference; conflictingIdentityRows?: ReportRowReference[];
  conflictingIdentityCount?: number; conflictReferencesTruncated?: boolean;
  usable: boolean;
  financialEvidence: Array<{ field: ReportField; amount: string; currency: string; meaning: string; createsAccountingRecord: false }>;
}
export interface LogisticsReportInterpretation {
  provider: LogisticsProvider; kind: LogisticsReportKind; provenance: ReportProvenance;
  compatibility: "unverified_explicit_mapping";
  providerEvidence: ProviderReportEvidence;
  classification: "synthetic_verified" | "merchant_report_unverified";
  originalHeaders: Sheet["headers"]; mapping: ReportMapping; rows: InterpretedReportRow[];
  missingMappedFields: ReportField[]; unmappedFields: ReportField[]; warnings: string[]; limitations: string[];
  sensitivePaths: string[];
}
export class LogisticsReportError extends Error {
  constructor(message: string, readonly code = "invalid_report") { super(message); this.name = "LogisticsReportError"; }
}

const FIELDS = REPORT_FIELDS;
const { FREIGHT, WEIGHT, COD } = REPORT_FIELD_GROUPS;
const MONEY = new Set<ReportField>([...FREIGHT.filter(f => f !== "document_reference"), "cod_order_value", "collected_amount", "awaiting_remittance", "deduction_amount", "remittance_amount", "wallet_recharge_amount", "wallet_debit_amount", "wallet_credit_amount", "wallet_balance", "invoice_amount", "paid_amount", "outstanding_amount", "note_amount"]);
const MEASURE = new Set<ReportField>(WEIGHT.filter(f => /weight|length|width|height/.test(f)));
const DATE = new Set<ReportField>(["shipment_date", "settlement_date", "transaction_date", "invoice_date", "due_date", "issued_date"]);
const identityRef = (p: ReportProvenance, row: InterpretedReportRow, field: ReportField) => canonicalJson([p.tenantId, p.accountId, row.values[field]]);
const decimal = (value: string, places: number) => {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || (match[3]?.length ?? 0) > places) return null;
  const sign = match[1] === "-" && !/^0+$/.test(`${match[2]}${match[3] ?? ""}`) ? "-" : "";
  return `${sign}${match[2].replace(/^0+(?=\d)/, "")}.${(match[3] ?? "").padEnd(places, "0")}`;
};
const hasOffset = (value: string) => /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value);
function validDate(value: string) {
  const date = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(value)?.[1];
  if (!date || Number.isNaN(Date.parse(date)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return false;
  if (value === date) return true;
  return /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && !Number.isNaN(Date.parse(value));
}
function validateProvenance(p: ReportProvenance) {
  for (const [key, value] of Object.entries({ tenantId: p.tenantId, accountId: p.accountId, documentId: p.documentId, filename: p.filename })) {
    if (typeof value !== "string" || !value.trim() || value.length > 256) throw new LogisticsReportError(`Invalid provenance ${key}`);
  }
  if (!/^[a-f0-9]{64}$/.test(p.sha256)) throw new LogisticsReportError("Original document sha256 required");
  if (!/^[A-Z]{3}$/.test(p.currency)) throw new LogisticsReportError("Explicit ISO currency required");
  try { new Intl.DateTimeFormat("en", { timeZone: p.timezone }).format(); } catch { throw new LogisticsReportError("Explicit valid timezone required"); }
  if (!p.timezone || !validDate(p.period?.from ?? "") || !validDate(p.period?.to ?? "") || Date.parse(p.period.from) > Date.parse(p.period.to)) throw new LogisticsReportError("Explicit valid report period required");
  if (p.generatedAt !== null && (!hasOffset(p.generatedAt) || !validDate(p.generatedAt))) throw new LogisticsReportError("Generation time must have timezone offset or be null when absent");
}

function financialMeaning(field: ReportField): string {
  if (field === "estimated_freight") return "estimate_not_billed";
  if (field === "wallet_recharge_amount") return "wallet_funding_not_shipping_expense";
  if (["wallet_debit_amount", "wallet_credit_amount", "wallet_balance"].includes(field)) return "wallet_movement_or_balance_not_additional_expense";
  if (["invoice_amount", "paid_amount", "outstanding_amount", "note_amount"].includes(field)) return "document_or_liability_evidence_not_additive_to_charge_lines";
  if (COD.includes(field)) return "reported_cod_fact_not_verified_bank_receipt";
  if (["credit_amount", "refund_amount"].includes(field)) return "reported_credit_or_refund_not_verified_bank_receipt";
  return "source_reported_charge_or_adjustment_not_posted_accounting";
}

export function interpretLogisticsReport(input: {
  provider: LogisticsProvider; kind: LogisticsReportKind; provenance: ReportProvenance;
  sheet: Sheet; mapping: ReportMapping; synthetic?: boolean;
}): LogisticsReportInterpretation {
  const { provider, kind, provenance, sheet, mapping } = input;
  if (!["shiprocket", "delhivery"].includes(provider) || !Object.hasOwn(FIELDS, kind)) throw new LogisticsReportError("Unsupported provider/report kind");
  validateProvenance(provenance);
  if (!sheet.name || sheet.headerRow === null || !sheet.headers.length) throw new LogisticsReportError("Parsed original headers are required");
  if (sheet.rows.length > 200_000) throw new LogisticsReportError("Report row limit exceeded");
  if (new Set(sheet.headers.map(h => h.col)).size !== sheet.headers.length || sheet.headers.some(h => !Number.isSafeInteger(h.col) || h.col < 0)) throw new LogisticsReportError("Invalid original header positions");
  if (new Set(sheet.rows.map(row => row.row)).size !== sheet.rows.length) throw new LogisticsReportError("Duplicate source row positions");
  if (sheet.warnings.some(w => /quote|differing column|more than .*headers|row limit|part missing/i.test(w))) throw new LogisticsReportError("Malformed or truncated shared report parse; original remains stored");
  const bindings = new Map<ReportField, number>();
  const used = new Set<number>();
  for (const [field, binding] of Object.entries(mapping) as Array<[ReportField, ColumnBinding]>) {
    if (!FIELDS[kind].includes(field) || !binding || typeof binding.header !== "string") throw new LogisticsReportError(`Unsupported field mapping ${field}`);
    const matches = sheet.headers.filter(h => h.text === binding.header && (binding.col === undefined || h.col === binding.col));
    if (matches.length !== 1) throw new LogisticsReportError(`Header mapping for ${field} is missing or ambiguous; select exact header and column`);
    if (used.has(matches[0].col)) throw new LogisticsReportError("One source column cannot be reclassified into multiple financial facts");
    if (MEASURE.has(field) && (field.includes("weight") ? !provenance.units?.weight : !provenance.units?.dimensions)) throw new LogisticsReportError(`Explicit source units required for ${field}`);
    bindings.set(field, matches[0].col); used.add(matches[0].col);
  }
  if (!bindings.size) throw new LogisticsReportError("Explicit column mapping required; column names are never guessed");
  const fingerprints = new Map<string, ReportRowReference>();
  const rows: InterpretedReportRow[] = sheet.rows.map(source => {
    if (!Number.isSafeInteger(source.row) || source.row <= 0 || source.sheet !== sheet.name) throw new LogisticsReportError("Invalid original row reference");
    if (source.cells.some(c => !sheet.headers.some(h => h.col === c.col))) throw new LogisticsReportError("Row has columns without original headers");
    if (new Set(source.cells.map(c => c.col)).size !== source.cells.length) throw new LogisticsReportError("Duplicate cell position in source row");
    const rowReference = { sheet: source.sheet, row: source.row };
    const row: InterpretedReportRow = { rowReference, sourceRow: structuredClone(source), values: {}, missingFields: [], invalidFields: [], unmappedColumns: source.cells.filter(c => !used.has(c.col)).map(c => c.col), usable: true, financialEvidence: [] };
    for (const [field, col] of bindings) {
      const cell = source.cells.find(c => c.col === col);
      const raw = cell?.raw;
      if (!cell || raw === null || raw === undefined || raw === "") { row.missingFields.push(field); continue; }
      if (cell.formula || cell.type === "error" || cell.type === "json_object") { row.invalidFields.push({ field, reason: "Formula, error or non-scalar cell cannot establish evidence" }); continue; }
      let value = raw;
      if (raw !== raw.trim()) { row.invalidFields.push({ field, reason: "Whitespace requires explicit source review; original preserved" }); continue; }
      if (MONEY.has(field)) {
        const amount = decimal(raw, 2);
        if (amount === null) { row.invalidFields.push({ field, reason: "Unrecognized monetary format; no currency/thousands/decimal convention inferred" }); continue; }
        value = amount;
      } else if (MEASURE.has(field) && !/^\d+(?:\.\d+)?$/.test(raw)) { row.invalidFields.push({ field, reason: "Unrecognized measurement" }); continue; }
      else if (field === "quantity" && !/^\d+$/.test(raw)) { row.invalidFields.push({ field, reason: "Expected nonnegative integer quantity" }); continue; }
      else if (DATE.has(field) && !validDate(raw)) { row.invalidFields.push({ field, reason: "Only explicit ISO date or offset timestamp supported; original date format unverified" }); continue; }
      else if (["awb", "original_awb", "replacement_awb"].includes(field) && !/^[A-Za-z0-9][A-Za-z0-9._~-]{0,99}$/.test(raw)) { row.invalidFields.push({ field, reason: "Invalid AWB token" }); continue; }
      if (field === "account_id" && value !== provenance.accountId) row.invalidFields.push({ field, reason: "Report row account differs from authorized source scope" });
      if (field === "client_name" && provenance.clientName !== undefined && value !== provenance.clientName) row.invalidFields.push({ field, reason: "Report row client differs from authorized source scope" });
      row.values[field] = value;
      if (MONEY.has(field)) row.financialEvidence.push({ field, amount: value, currency: provenance.currency, meaning: financialMeaning(field), createsAccountingRecord: false });
    }
    const fingerprint = payloadHash(source.cells.map(c => ({ col: c.col, raw: c.raw, type: c.type, formula: c.formula ?? null })));
    if (fingerprints.has(fingerprint)) row.duplicateOf = fingerprints.get(fingerprint);
    else fingerprints.set(fingerprint, rowReference);
    row.usable = row.invalidFields.length === 0;
    return row;
  });
  const identities = new Map<string, InterpretedReportRow[]>();
  const identityField: ReportField = bindings.has("record_id") ? "record_id" : kind === "billing_invoice" ? "invoice_number" : kind === "credit_note" ? "note_id" : "record_id";
  rows.filter(r => r.values[identityField]).forEach(row => {
    const key = identityRef(provenance, row, identityField);
    const group = identities.get(key) ?? []; group.push(row); identities.set(key, group);
  });
  for (const group of identities.values()) {
    if (new Set(group.map(row => payloadHash(row.sourceRow.cells.map(c => ({ col: c.col, raw: c.raw, type: c.type, formula: c.formula ?? null }))))).size > 1) {
      const references = group.slice(0, 100).map(r => r.rowReference);
      group.forEach(row => { row.conflictingIdentityRows = references; row.conflictingIdentityCount = group.length; row.conflictReferencesTruncated = group.length > references.length; row.usable = false; });
    }
  }
  return {
    provider, kind, provenance: structuredClone(provenance), compatibility: "unverified_explicit_mapping",
    providerEvidence: providerReportEvidence(provider, kind),
    classification: input.synthetic ? "synthetic_verified" : "merchant_report_unverified",
    originalHeaders: structuredClone(sheet.headers), mapping: structuredClone(mapping), rows,
    missingMappedFields: [...new Set(rows.flatMap(r => r.missingFields))], unmappedFields: reportFields(kind).filter(field => !bindings.has(field)), warnings: [...sheet.warnings],
    sensitivePaths: ["rows[].sourceRow", "rows[].values.bank_utr"],
    limitations: [
      "Exact provider export column schema has not been verified against an authorized original report; explicit mapping compatibility is unverified.",
      "Original bytes remain authoritative in shared file storage. Headers/rows here are the existing shared parser's positional representation.",
      "Report period describes supplied rows, not complete merchant history. Filters, gaps, omitted pages and historical retention remain unverified.",
      "Customer fields remain in restricted original rows; mapped financial evidence is a source claim, never an operational/accounting posting or bank receipt verification.",
      ...(provenance.generatedAt === null ? ["Report generation timestamp absent; not inferred from upload time."] : []),
      ...(!bindings.has("account_id") && !bindings.has("client_name") ? ["Native row account/client identity absent; shared merchant/report authorization and separate provider account validation remain required."] : []),
    ],
  };
}

/** Explicit JSON-table bridge after shared lossless JSON intake; never guesses keys or flattens objects. */
export function reportSheetFromJson(values: JsonValue, keys: string[], name = "json-report"): Sheet {
  if (!Array.isArray(values) || !keys.length || new Set(keys).size !== keys.length || keys.length > 512) throw new LogisticsReportError("JSON report requires an array and explicit unique keys");
  const headers = keys.map((text, col) => ({ text, col, ref: String(col) }));
  const rows: Row[] = values.map((record, index) => {
    if (!isPlainObject(record)) throw new LogisticsReportError("JSON report row must be an object");
    if (Object.keys(record).some(key => !keys.includes(key))) throw new LogisticsReportError("Explicit JSON keys must preserve every original field; no implicit dropping");
    const cells: Cell[] = keys.map((key, col) => {
      const value = record[key];
      const scalar = value === undefined || value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value instanceof RawNumber;
      return { col, ref: `${col}:${index}`, header: key, raw: value === undefined || value === null ? null : typeof value === "string" ? value : canonicalJson(value), type: scalar ? "json_scalar" : "json_object" };
    });
    return { sheet: name, row: index + 1, cells };
  });
  return { name, headerRow: 0, headers, rows, warnings: [] };
}

/** Review raw source sensitivity before normalization can turn a phone/account into an apparent amount. */
function publicReportValues(report: LogisticsReportInterpretation, row: InterpretedReportRow): InterpretedReportRow["values"] {
  return Object.fromEntries(Object.entries(row.values).filter(([key, value]) => {
    const field = key as ReportField;
    if (typeof value !== "string") return false;
    const binding = report.mapping[field];
    if (!binding) return false;
    const headers = report.originalHeaders.filter(header => header.text === binding.header && (binding.col === undefined || binding.col === header.col));
    if (headers.length !== 1) return false;
    const cell = row.sourceRow.cells.find(source => source.col === headers[0].col);
    if (!cell || typeof cell.raw !== "string") return false;
    const sensitiveHeader = (header: string) => isSensitiveName(header) || isSensitiveName(header.replace(/([a-z])([A-Z])/g, "$1 $2"));
    if (sensitiveHeader(binding.header) || sensitiveHeader(cell.header ?? "") || isSensitiveValue(cell.raw)) return false;
    if (MONEY.has(field)) return decimal(value, 2) !== null;
    if (MEASURE.has(field)) return /^\d+(?:\.\d+)?$/.test(value);
    if (DATE.has(field)) return validDate(value);
    return field === "quantity" && /^\d+$/.test(value);
  })) as InterpretedReportRow["values"];
}

/**
 * Persistable file.upload evidence envelopes. Sensitive raw values live under the
 * foundation's existing billing ancestor, so masking does not depend on adapter
 * paths or whether this envelope is inspected as an object or inside an array.
 */
export function logisticsReportEvidenceRows(report: LogisticsReportInterpretation) {
  return report.rows.map(row => ({
    evidenceType: "derived_logistics_report", provider: report.provider, reportKind: report.kind,
    compatibility: report.compatibility, classification: report.classification,
    providerEvidence: structuredClone(report.providerEvidence),
    provenance: structuredClone(report.provenance), originalHeaders: structuredClone(report.originalHeaders), mapping: structuredClone(report.mapping),
    rowReference: structuredClone(row.rowReference), values: publicReportValues(report, row),
    missingFields: [...row.missingFields], invalidFields: structuredClone(row.invalidFields), unmappedColumns: [...row.unmappedColumns],
    ...(row.duplicateOf ? { duplicateOf: structuredClone(row.duplicateOf) } : {}),
    ...(row.conflictingIdentityRows ? { conflictingIdentityRows: structuredClone(row.conflictingIdentityRows), conflictingIdentityCount: row.conflictingIdentityCount, conflictReferencesTruncated: row.conflictReferencesTruncated } : {}),
    usable: row.usable,
    // Static semantic labels are safe to profile; original amount observations remain source evidence below.
    financialEvidenceSummary: row.financialEvidence.map(({ field, currency, meaning }) => ({ field, currency, meaning, createsAccountingRecord: false })),
    billing: {
      sourceRow: structuredClone(row.sourceRow), sourceValues: structuredClone(row.values),
      financialEvidence: structuredClone(row.financialEvidence),
    },
    physicalReceiptVerified: false, accountingPosted: false, limitations: [...report.limitations],
  }));
}

export function logisticsReportPreview(report: LogisticsReportInterpretation) {
  const preview = maskPayload(report, report.sensitivePaths) as LogisticsReportInterpretation;
  preview.rows.forEach((row, index) => {
    row.values = publicReportValues(report, report.rows[index]);
    row.financialEvidence = row.financialEvidence.filter(evidence => Object.hasOwn(row.values, evidence.field));
  });
  return preview;
}

export interface ReportAuthorizationEvidence {
  tenantId: string; accountId: string; clientName: string;
  reportDocumentId: string; reportSha256: string; authorizationRef: string;
}
export interface ReportDerivedShipmentCohort {
  provider: "delhivery"; tenantId: string; accountId: string; clientName: string;
  report: Pick<ReportProvenance, "documentId" | "sha256" | "filename" | "period" | "timezone" | "currency" | "generatedAt">;
  authorizationRef: string; coverage: "authorized_report_rows_only" | "selected_report_partition";
  fullReport: { interpretedRows: number; usableAwbRows: number; distinctAwbs: number };
  partition: { index: number; total: number; selectedAwbs: number };
  shipments: Array<{ awb: string; rowReferences: ReportRowReference[]; orderReference?: string; shipmentDate?: string; direction?: string }>;
  limitations: string[];
}
/** Caller must first validate shared consent and stored original document ownership/hash. */
export function deriveDelhiveryReportCohort(report: LogisticsReportInterpretation, authorization: ReportAuthorizationEvidence): ReportDerivedShipmentCohort {
  const p = report.provenance;
  if (report.provider !== "delhivery" || report.kind !== "shipment_history") throw new LogisticsReportError("Only a Delhivery shipment report can supply the shipment cohort", "unauthorized_cohort");
  if (!authorization?.authorizationRef?.trim() || !authorization.clientName?.trim() || authorization.tenantId !== p.tenantId || authorization.accountId !== p.accountId || authorization.clientName !== p.clientName || authorization.reportDocumentId !== p.documentId || authorization.reportSha256 !== p.sha256) throw new LogisticsReportError("Shared report authorization evidence does not match source scope/document", "unauthorized_cohort");
  if (!report.mapping.awb) throw new LogisticsReportError("An explicitly mapped report AWB field is required", "unauthorized_cohort");
  const eligible = report.rows.filter(row => row.usable && /^[0-9]{8,30}$/.test(row.values.awb ?? ""));
  const groups = new Map<string, InterpretedReportRow[]>();
  eligible.forEach(row => { const group = groups.get(row.values.awb!) ?? []; group.push(row); groups.set(row.values.awb!, group); });
  const unique = (rows: InterpretedReportRow[], field: ReportField) => {
    const values = [...new Set(rows.map(r => r.values[field]).filter((value): value is string => value !== undefined))];
    return values.length === 1 ? values[0] : undefined;
  };
  const shipments = [...groups].map(([awb, rows]) => ({ awb, rowReferences: rows.map(row => row.rowReference),
    ...(unique(rows, "order_reference") ? { orderReference: unique(rows, "order_reference") } : {}),
    ...(unique(rows, "shipment_date") ? { shipmentDate: unique(rows, "shipment_date") } : {}),
    ...(unique(rows, "direction") ? { direction: unique(rows, "direction") } : {}),
  }));
  if (!shipments.length) throw new LogisticsReportError("No usable authorized shipment rows in the supplied report", "unauthorized_cohort");
  return {
    provider: "delhivery", tenantId: p.tenantId, accountId: p.accountId, clientName: authorization.clientName,
    report: { documentId: p.documentId, sha256: p.sha256, filename: p.filename, period: p.period, timezone: p.timezone, currency: p.currency, generatedAt: p.generatedAt },
    authorizationRef: authorization.authorizationRef, coverage: "authorized_report_rows_only",
    fullReport: { interpretedRows: report.rows.length, usableAwbRows: eligible.length, distinctAwbs: shipments.length },
    partition: { index: 1, total: 1, selectedAwbs: shipments.length }, shipments,
    limitations: ["Only rows from the authorized stored report; no arbitrary AWB expansion or complete historical enumeration.", "Report provenance and consent are checked by the shared caller; provider client/account access must also be validated before enrichment.", "Native report format unverified; ambiguous optional order/date/direction evidence is left unset, never automatically linked."],
  };
}

export function partitionDelhiveryReportCohort(report: LogisticsReportInterpretation, authorization: ReportAuthorizationEvidence, options = { maxSerializedBytes: 4096, maxAwbs: 50 }): ReportDerivedShipmentCohort[] {
  if (!Number.isSafeInteger(options.maxAwbs) || options.maxAwbs < 1 || options.maxAwbs > 50 || !Number.isSafeInteger(options.maxSerializedBytes) || options.maxSerializedBytes < 512 || options.maxSerializedBytes > 4096) throw new LogisticsReportError("Cohort partition must respect shared 4096-byte/50-AWB limits");
  const full = deriveDelhiveryReportCohort(report, authorization);
  const partitions: ReportDerivedShipmentCohort[] = [];
  let current: ReportDerivedShipmentCohort["shipments"] = [];
  const make = (shipments: ReportDerivedShipmentCohort["shipments"]): ReportDerivedShipmentCohort => ({ ...full, coverage: "selected_report_partition", shipments, partition: { index: 999999, total: 999999, selectedAwbs: shipments.length } });
  for (const shipment of full.shipments) {
    const candidate = [...current, shipment];
    if (candidate.length > options.maxAwbs || Buffer.byteLength(JSON.stringify(make(candidate)), "utf8") > options.maxSerializedBytes) {
      if (!current.length) throw new LogisticsReportError("One shipment's required source provenance exceeds bounded cohort size");
      partitions.push(make(current)); current = [shipment];
      if (Buffer.byteLength(JSON.stringify(make(current)), "utf8") > options.maxSerializedBytes) throw new LogisticsReportError("One shipment's required source provenance exceeds bounded cohort size");
    } else current = candidate;
  }
  if (current.length) partitions.push(make(current));
  return partitions.map((partition, index) => ({ ...partition, partition: { ...partition.partition, index: index + 1, total: partitions.length } }));
}
