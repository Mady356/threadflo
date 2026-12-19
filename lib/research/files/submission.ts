import { ResearchError, type BusinessCapability, BUSINESS_CAPABILITIES } from "../contract";

const LIVE_PROVIDER = /^(shopify|razorpay|shiprocket|delhivery|delhivery\.staging|meta\.ads|tally\.bridge|zoho\.books(?:\.[a-z]+)?)$/;

export interface FileSubmission {
  declaredSource: string;
  capability: BusinessCapability;
  columnMap: Record<string, string>;
  importVersion: string;
  evidenceClass: "uploaded" | "provider_report" | "manual";
  idColumn?: string;
}

export function validateSubmission(submission: FileSubmission, headers: string[]) {
  if (!submission.declaredSource.trim() || LIVE_PROVIDER.test(submission.declaredSource))
    throw new ResearchError("An upload must name its declared source and cannot use a live provider id.", "invalid_submission", 422);
  if (!BUSINESS_CAPABILITIES.includes(submission.capability)) throw new ResearchError("Unknown file capability.", "invalid_submission", 422);
  if (!submission.importVersion.trim()) throw new ResearchError("importVersion is required.", "invalid_submission", 422);
  const missing = Object.keys(submission.columnMap).filter((header) => !headers.includes(header));
  if (missing.length) throw new ResearchError(`Column map names missing headers: ${missing.slice(0, 8).join(", ")}`, "invalid_submission", 422);
  if (submission.idColumn && !headers.includes(submission.idColumn)) throw new ResearchError("Identity column is not in the file.", "invalid_submission", 422);
}

export function rowIdentity(sheet: string, row: number, cells: Record<string, string>, submission?: FileSubmission) {
  if (!submission?.idColumn) return { externalId: `${sheet}!${row}`, duplicate: false };
  const value = cells[submission.idColumn]?.trim();
  if (!value) throw new ResearchError(`Row ${row} has no value in ${submission.idColumn}.`, "invalid_submission", 422);
  return { externalId: value, duplicate: false };
}

/** One logical file across content revisions. The document hash is the version, not the dataset key. */
export function logicalDatasetKey(kind: "sheet" | "json", logical: string, sheet?: string) {
  return (kind === "json" ? `json:${logical}` : `sheet:${logical}:${sheet ?? ""}`).slice(0, 200);
}

export function duplicateIds(ids: string[]) {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) dup.add(id);
    seen.add(id);
  }
  return [...dup];
}
