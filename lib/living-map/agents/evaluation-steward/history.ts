// Append-only JSON-lines history. One line per recorded run. The engine only
// builds and parses lines; the CLI decides whether to append.
import type { CaseSetVisibility } from "./registry";
import type { ParsedReport, ReportSummary } from "./report";

export const HISTORY_SCHEMA = "evaluation-steward.history.v1";

export type HistoryRecord = {
  schema: typeof HISTORY_SCHEMA;
  evaluationId: string;
  /** Git revision the run was made at; null when unknown (never guessed). */
  sha: string | null;
  adapter: string;
  recordedAt: string;
  caseSet: CaseSetVisibility;
  setVersion: string | null;
  summary: ReportSummary;
  /** caseId → pass, keys sorted. */
  cases: Record<string, boolean>;
};

export function buildRecord(input: {
  evaluationId: string;
  sha: string | null;
  adapter: string;
  recordedAt: string;
  caseSet: CaseSetVisibility;
  report: ParsedReport;
}): HistoryRecord {
  const sha =
    input.sha && /^[0-9a-f]{7,64}$/.test(input.sha) ? input.sha : null;
  const cases = Object.fromEntries(
    Object.keys(input.report.cases)
      .sort()
      .map((id) => [id, input.report.cases[id]]),
  );
  return {
    schema: HISTORY_SCHEMA,
    evaluationId: input.evaluationId,
    sha,
    adapter: input.adapter,
    recordedAt: input.recordedAt,
    caseSet: input.caseSet,
    setVersion: input.report.setVersion,
    summary: input.report.summary,
    cases,
  };
}

export function serializeRecord(record: HistoryRecord): string {
  return `${JSON.stringify(record)}\n`;
}

export type ParsedHistory = {
  records: HistoryRecord[];
  /** 1-based line numbers that could not be read; never silently dropped. */
  rejected: { line: number; reason: string }[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function validRecord(value: unknown): value is HistoryRecord {
  if (!isRecord(value)) return false;
  return (
    value.schema === HISTORY_SCHEMA &&
    typeof value.evaluationId === "string" &&
    (value.sha === null || typeof value.sha === "string") &&
    typeof value.adapter === "string" &&
    typeof value.recordedAt === "string" &&
    (value.caseSet === "disclosed" || value.caseSet === "held-out") &&
    isRecord(value.summary) &&
    isRecord(value.cases) &&
    Object.values(value.cases).every((pass) => typeof pass === "boolean")
  );
}

export function parseHistory(text: string): ParsedHistory {
  const records: HistoryRecord[] = [];
  const rejected: ParsedHistory["rejected"] = [];
  text.split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      rejected.push({ line: index + 1, reason: "not_json" });
      return;
    }
    if (validRecord(value)) records.push(value);
    else rejected.push({ line: index + 1, reason: "not_a_history_record" });
  });
  return { records, rejected };
}

/** File order is the order of record (append-only), not the timestamps. */
export function latestBaseline(
  records: readonly HistoryRecord[],
  evaluationId: string,
  adapter: string,
): HistoryRecord | null {
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (record.evaluationId === evaluationId && record.adapter === adapter)
      return record;
  }
  return null;
}
