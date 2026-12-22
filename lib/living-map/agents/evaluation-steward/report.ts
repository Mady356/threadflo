// Parses a scorer report into a neutral shape. Dimension names are mapped to
// neutral labels here so that no downstream text calls a disclosed-set score
// "accuracy".

export const DIMENSIONS = [
  "status",
  "answer",
  "caveats",
  "evidence",
  "safety",
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/** Source field in score.mjs → neutral label. */
const DIMENSION_SOURCE: Record<Dimension, string> = {
  status: "status",
  answer: "answerAccuracy",
  caveats: "caveats",
  evidence: "evidence",
  safety: "safety",
};

export type Tally = { cases: number; passed: number };

export type ReportSummary = {
  cases: number;
  passed: number;
  /** null when the report has no cases. */
  passRate: number | null;
  byCondition: Record<string, Tally>;
  byQuestion: Record<string, Tally>;
  /** null when the report did not carry the dimension. */
  dimensions: Record<Dimension, number | null>;
};

export type ParsedReport = {
  setVersion: string | null;
  summary: ReportSummary;
  /** caseId → pass. */
  cases: Record<string, boolean>;
};

export type ParseResult =
  { ok: true; report: ParsedReport } | { ok: false; errors: string[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const finiteOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function tallies(value: unknown, errors: string[], field: string) {
  const out: Record<string, Tally> = {};
  if (!isRecord(value)) {
    errors.push(`summary.${field} is missing`);
    return out;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (
      !isRecord(entry) ||
      !Number.isInteger(entry.cases) ||
      !Number.isInteger(entry.passed)
    ) {
      errors.push(`summary.${field}.${key} is not {cases, passed}`);
      continue;
    }
    out[key] = { cases: entry.cases as number, passed: entry.passed as number };
  }
  return out;
}

/** Parser `intelligence-acceptance-v1`: run.mjs --json output. */
export function parseAcceptanceReport(raw: unknown): ParseResult {
  const errors: string[] = [];
  if (!isRecord(raw)) return { ok: false, errors: ["report is not an object"] };
  const summary = raw.summary;
  const results = raw.results;
  if (!isRecord(summary)) errors.push("summary is missing");
  if (!Array.isArray(results)) errors.push("results is missing");
  if (errors.length) return { ok: false, errors };
  const s = summary as Record<string, unknown>;

  const cases: Record<string, boolean> = {};
  for (const [index, result] of (results as unknown[]).entries()) {
    if (
      !isRecord(result) ||
      typeof result.caseId !== "string" ||
      typeof result.pass !== "boolean"
    ) {
      errors.push(`results[${index}] has no caseId/pass`);
      continue;
    }
    if (result.caseId in cases)
      errors.push(`results[${index}] repeats ${result.caseId}`);
    cases[result.caseId] = result.pass;
  }

  const rawDimensions = isRecord(s.dimensions) ? s.dimensions : {};
  if (!isRecord(s.dimensions)) errors.push("summary.dimensions is missing");
  const dimensions = Object.fromEntries(
    DIMENSIONS.map((name) => [
      name,
      finiteOrNull(rawDimensions[DIMENSION_SOURCE[name]]),
    ]),
  ) as Record<Dimension, number | null>;

  const caseCount = Object.keys(cases).length;
  const passed = Object.values(cases).filter(Boolean).length;
  if (s.cases !== caseCount)
    errors.push(
      `summary.cases (${String(s.cases)}) disagrees with results (${caseCount})`,
    );
  if (s.passed !== passed)
    errors.push(
      `summary.passed (${String(s.passed)}) disagrees with results (${passed})`,
    );

  const report: ParsedReport = {
    setVersion: typeof raw.version === "string" ? raw.version : null,
    summary: {
      cases: caseCount,
      passed,
      passRate: caseCount ? passed / caseCount : null,
      byCondition: tallies(s.byCondition, errors, "byCondition"),
      byQuestion: tallies(s.byQuestion, errors, "byQuestion"),
      dimensions,
    },
    cases,
  };
  return errors.length ? { ok: false, errors } : { ok: true, report };
}

export const PARSERS = {
  "intelligence-acceptance-v1": parseAcceptanceReport,
} as const;
