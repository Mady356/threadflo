/**
 * Export Format agent: proposes how a merchant's CSV export maps onto the Cash importer's formats.
 *
 * Read and propose only. It never imports, never stores a mapping and never approves one. The preview runs the
 * importer's own pure parser (`parseCashFile`) on transformed sample rows so the person sees what the importer would
 * accept or refuse before anything is imported. Values from personal columns are counted, never echoed. Cell and
 * header text is data: nothing in the file can change what this function does.
 */
import { createHash } from "node:crypto";
import {
  InvalidCashFile,
  csvHeaders,
  parseCashFile,
  type ReportScope,
} from "../../../intelligence/cash-reconciliation/import-format";
import { parseCsv, type Mapping } from "../../../../scripts/cash-sample-check";
import {
  IMPORT_KIND,
  STATUS_WORDS,
  freeTextHeader,
  matchHeader,
  personalHeader,
  targetsFor,
  type DeclaredKind,
  type HeaderMatch,
  type TargetField,
} from "./targets";

export const AGENT_ID = "integrations.export-format";
export const AGENT_VERSION = "1";
const MAX_SAMPLE_ROWS = 50;
const MAX_PREVIEW_ROWS = 20;
const MIN_SCORE = 0.5;

export type ApprovedMapping = {
  sourceId: string;
  kind: DeclaredKind;
  /** Source headers, in order, exactly as they were when the person approved. */
  headers: string[];
  /** Importer field -> source header. */
  fields: Record<string, string>;
  approvedBy: string;
  approvedAt: string;
};
export type ExportFormatInput = {
  sourceId: string;
  kind: DeclaredKind;
  csv: string;
  previewRows?: number;
  /** The accounts the person will enter at import. Without them the preview uses placeholders and says so. */
  accounts?: ReportScope | null;
  approvedMapping?: ApprovedMapping | null;
};

export type Confidence = "high" | "medium" | "low";
export type FieldProposal = {
  field: string;
  required: boolean;
  status: "mapped" | "ambiguous" | "unmapped" | "supplied_at_import";
  column: { index: number; header: string } | null;
  confidence: number | null;
  band: Confidence | null;
  reason: string;
  candidates: Array<{
    index: number;
    header: string;
    score: number;
    via: string;
  }>;
};
export type IgnoredColumn = {
  index: number;
  header: string;
  reason:
    | "personal_header"
    | "personal_value_shape"
    | "free_text"
    | "candidate_for_ambiguous_field"
    | "weaker_candidate"
    | "not_needed";
  detail: string;
  nonEmptyValues: number;
  personalLookingValues: number;
};
export type PreviewRow = {
  sourceLine: number;
  outcome: "accepted" | "rejected" | "skipped";
  importerMessage: string | null;
  transformIssues: string[];
  parsed: Record<string, unknown> | null;
};
export type HeaderDrift = {
  added: string[];
  removed: string[];
  renamed: Array<{ position: number; from: string; to: string }>;
  reordered: boolean;
  affectedFields: string[];
};
export type ExportFormatProposal = {
  agent: typeof AGENT_ID;
  agentVersion: typeof AGENT_VERSION;
  fingerprint: string;
  revision: string;
  sourceId: string;
  kind: DeclaredKind;
  importKind: keyof typeof csvHeaders;
  status:
    | "ready_for_review"
    | "blocked_missing_required"
    | "approved_mapping_applies"
    | "drift_requires_reapproval"
    | "unreadable";
  fields: FieldProposal[];
  missingRequired: Array<{
    field: string;
    reason: "no_candidate" | "ambiguous";
    candidates: string[];
  }>;
  ignoredColumns: IgnoredColumn[];
  transforms: {
    dateOrder: "DMY" | "MDY" | "DMY_assumed" | "conflicting" | null;
    statusWords: Record<string, "Completed" | "Pending">;
    unrecognisedStatusWords: number;
  };
  preview: {
    rows: PreviewRow[];
    accepted: number;
    rejected: number;
    skipped: number;
    wholePreview: { accepted: boolean; message: string | null };
  };
  drift: HeaderDrift | null;
  reusedApprovedMapping: boolean;
  /** Same mapping in the shape scripts/cash-sample-check.ts --map reads (bank or courier half). */
  sampleCheckMapping: {
    courier?: Record<string, string>;
    bank?: Partial<Mapping["bank"]>;
    status?: Record<string, string>;
    dateFormat?: Mapping["dateFormat"];
  } | null;
  caveats: string[];
  requiresHumanApproval: true;
  authorizedActions: [];
};

// ---------- value shapes ----------

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/;
const PHONE_MARKED =
  /^(\+91[\s-]?|0)[6-9]\d{4}[\s-]?\d{5}$|^[6-9]\d{4}[\s-]\d{5}$/;
const PHONE_PLAIN = /^[6-9]\d{9}$/;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const AADHAAR_SPACED = /^\d{4}\s\d{4}\s\d{4}$/;
/** A value that is personal wherever it appears: email, marked phone, PAN, spaced Aadhaar. */
export const strongPersonalValue = (v: string) =>
  EMAIL.test(v) ||
  PHONE_MARKED.test(v) ||
  PAN.test(v) ||
  AADHAAR_SPACED.test(v);

/** INR amounts, including Indian digit grouping ("1,23,456.50"), currency marks and a trailing Cr. */
export function normaliseInrAmount(raw: string): {
  value: string;
  issue: string | null;
} {
  let v = raw
    .trim()
    .replace(/^(₹|INR|Rs\.?)\s*/i, "")
    .replace(/\s*(Cr|CR)\.?$/, "")
    .replace(/\s+/g, "");
  if (!v) return { value: "", issue: null };
  if (/^-|^\(.*\)$|Dr\.?$/i.test(v))
    return { value: v, issue: "negative_or_debit_amount" };
  if (/^\d+(\.\d+)?$/.test(v)) return { value: v, issue: null };
  if (
    /^\d{1,2}(,\d{2})*,\d{3}(\.\d+)?$/.test(v) ||
    /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)
  ) {
    v = v.replaceAll(",", "");
    return { value: v, issue: null };
  }
  return { value: v, issue: "unrecognised_amount_format" };
}

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
type DateParts =
  | { a: number; b: number; y: number; named: boolean; sep: string }
  | { iso: string };
function dateParts(raw: string): DateParts | null {
  const v = raw
    .trim()
    .split(/[ T](?=\d{1,2}:)/)[0]
    .trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (iso) return { iso: v };
  const num = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/.exec(v);
  if (num)
    return { a: +num[1], b: +num[3], y: +num[4], named: false, sep: num[2] };
  const named = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{4})$/.exec(v);
  if (named) {
    const m = MONTHS.indexOf(named[2].slice(0, 3).toLowerCase());
    if (m >= 0)
      return { a: +named[1], b: m + 1, y: +named[3], named: true, sep: "-" };
  }
  return null;
}
export function detectDateOrder(
  values: string[],
): "DMY" | "MDY" | "DMY_assumed" | "conflicting" | null {
  const parts = values
    .map(dateParts)
    .filter(
      (p): p is Extract<DateParts, { a: number }> =>
        !!p && "a" in p && !p.named,
    );
  if (!parts.length) return values.some((v) => dateParts(v)) ? "DMY" : null;
  const dmy = parts.some((p) => p.a > 12),
    mdy = parts.some((p) => p.b > 12);
  return dmy && mdy ? "conflicting" : dmy ? "DMY" : mdy ? "MDY" : "DMY_assumed";
}
export function normaliseDate(
  raw: string,
  order: "DMY" | "MDY",
): { value: string; issue: string | null } {
  if (!raw.trim()) return { value: "", issue: null };
  const p = dateParts(raw);
  if (!p) return { value: raw.trim(), issue: "unrecognised_date_format" };
  if ("iso" in p) return { value: p.iso, issue: null };
  const [d, m] = p.named || order === "DMY" ? [p.a, p.b] : [p.b, p.a];
  return {
    value: `${p.y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    issue: null,
  };
}
const looksLike = (shape: TargetField["shape"], v: string) =>
  shape === "amount"
    ? normaliseInrAmount(v).issue === null
    : shape === "date"
      ? dateParts(v) !== null
      : true;

// ---------- helpers ----------

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
const band = (score: number): Confidence =>
  score >= 0.85 ? "high" : score >= MIN_SCORE ? "medium" : "low";
const quote = (v: string) =>
  /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
const FORMULA = /^[=+@\t\r|]/;

function compareHeaders(
  before: string[],
  after: string[],
  fields: Record<string, string>,
): HeaderDrift | null {
  if (before.length === after.length && before.every((h, i) => h === after[i]))
    return null;
  const count = (list: string[]) =>
    list.reduce(
      (m, h) => m.set(h, (m.get(h) ?? 0) + 1),
      new Map<string, number>(),
    );
  const a = count(before),
    b = count(after);
  let removed = before
    .filter((h, i) => before.indexOf(h) === i)
    .flatMap(
      (h) =>
        Array(Math.max(0, a.get(h)! - (b.get(h) ?? 0))).fill(h) as string[],
    );
  let added = after
    .filter((h, i) => after.indexOf(h) === i)
    .flatMap(
      (h) =>
        Array(Math.max(0, b.get(h)! - (a.get(h) ?? 0))).fill(h) as string[],
    );
  const renamed: HeaderDrift["renamed"] = [];
  for (let i = 0; i < Math.min(before.length, after.length); i++) {
    if (
      before[i] !== after[i] &&
      removed.includes(before[i]) &&
      added.includes(after[i])
    ) {
      renamed.push({ position: i, from: before[i], to: after[i] });
      removed = removed.filter((h, j) => j !== removed.indexOf(before[i]));
      added = added.filter((h, j) => j !== added.indexOf(after[i]));
    }
  }
  const common = before.filter((h) => after.includes(h));
  const commonAfter = after.filter((h) => before.includes(h));
  const reordered = common.join("\u0000") !== commonAfter.join("\u0000");
  const gone = new Set([...removed, ...renamed.map((r) => r.from)]);
  const affectedFields = Object.entries(fields)
    .filter(
      ([, h]) =>
        gone.has(h) || (reordered && before.indexOf(h) !== after.indexOf(h)),
    )
    .map(([f]) => f)
    .sort();
  return { added, removed, renamed, reordered, affectedFields };
}

// ---------- the agent ----------

export function proposeExportFormat(
  input: ExportFormatInput,
): ExportFormatProposal {
  const targets = targetsFor(input.kind);
  const importKind = IMPORT_KIND[input.kind];
  const caveats: string[] = [];
  let table: string[][];
  try {
    table = parseCsv(input.csv);
  } catch {
    table = [];
    caveats.push("csv_unreadable_unterminated_quote");
  }
  const [rawHeader = [], ...allRows] = table;
  if (allRows.length > MAX_SAMPLE_ROWS)
    caveats.push(`only_first_${MAX_SAMPLE_ROWS}_rows_examined`);
  const rows = allRows.slice(0, MAX_SAMPLE_ROWS);
  // A header cell that itself looks like a personal value (a headerless export) is never echoed.
  const header = rawHeader.map((h, i) => {
    const t = h.trim();
    if (!strongPersonalValue(t)) return t;
    if (!caveats.includes("header_cell_looks_like_personal_value"))
      caveats.push("header_cell_looks_like_personal_value");
    return `[column ${i + 1}]`;
  });
  const fingerprint = hash([AGENT_ID, input.sourceId, input.kind, header]);
  const base = {
    agent: AGENT_ID as typeof AGENT_ID,
    agentVersion: AGENT_VERSION as typeof AGENT_VERSION,
    fingerprint,
    sourceId: input.sourceId,
    kind: input.kind,
    importKind,
    requiresHumanApproval: true as const,
    authorizedActions: [] as [],
  };
  if (!header.length || !rows.length) {
    caveats.push(!header.length ? "no_header_row" : "no_data_rows_to_check");
    const empty: Omit<ExportFormatProposal, "revision"> = {
      ...base,
      status: "unreadable",
      fields: [],
      missingRequired: [],
      ignoredColumns: [],
      transforms: {
        dateOrder: null,
        statusWords: {},
        unrecognisedStatusWords: 0,
      },
      preview: {
        rows: [],
        accepted: 0,
        rejected: 0,
        skipped: 0,
        wholePreview: { accepted: false, message: null },
      },
      drift: null,
      reusedApprovedMapping: false,
      sampleCheckMapping: null,
      caveats,
    };
    return { ...empty, revision: hash(empty) };
  }
  const cells = (col: number) =>
    rows.map((r) => (r[col] ?? "").trim()).filter(Boolean);

  // 1. Columns that never take part: personal by header or by value shape, and free text.
  const excluded = new Map<number, Pick<IgnoredColumn, "reason" | "detail">>();
  const personalCount = header.map(
    (_, i) => cells(i).filter(strongPersonalValue).length,
  );
  const headerScores = header.map((h) => targets.map((t) => matchHeader(h, t)));
  header.forEach((h, i) => {
    const byHeader = personalHeader(h);
    const values = cells(i);
    const plainPhones = values.filter((v) => PHONE_PLAIN.test(v)).length;
    const matchesAnyTarget = headerScores[i].some(Boolean);
    if (byHeader)
      excluded.set(i, {
        reason: "personal_header",
        detail: `Header names a personal detail (${byHeader}); values not read`,
      });
    else if (
      personalCount[i] > 0 ||
      (!matchesAnyTarget &&
        values.length > 0 &&
        plainPhones * 2 > values.length)
    )
      excluded.set(i, {
        reason: "personal_value_shape",
        detail:
          "Values look like phone numbers, emails or personal IDs; values not echoed",
      });
    else if (freeTextHeader(h))
      excluded.set(i, {
        reason: "free_text",
        detail:
          "Free text can carry names; a UTR inside it needs a reviewed extraction rule",
      });
  });

  // 2. Score each column against each target; a column competes only for the targets where it scores best.
  type Cand = {
    index: number;
    header: string;
    score: number;
    via: string;
    tier: NonNullable<HeaderMatch>["tier"];
    note: string | null;
  };
  const perTarget = new Map<string, Cand[]>(targets.map((t) => [t.field, []]));
  header.forEach((h, i) => {
    if (excluded.has(i)) return;
    const scored = targets
      .map((t, ti) => {
        const m = headerScores[i][ti];
        if (!m) return null;
        const values = cells(i);
        const misfit = values.filter((v) => !looksLike(t.shape, v)).length;
        const note = !values.length
          ? "no sample values to check"
          : misfit
            ? `${misfit} of ${values.length} sample values do not look like ${t.shape === "amount" ? "INR amounts" : "dates"}`
            : null;
        return {
          t,
          cand: {
            index: i,
            header: h,
            score: Math.max(0, m.score - (misfit ? 0.3 : 0)),
            via: m.via,
            tier: m.tier,
            note,
          },
        };
      })
      .filter(
        (x): x is { t: TargetField; cand: Cand } =>
          !!x && x.cand.score >= MIN_SCORE,
      );
    const best = Math.max(0, ...scored.map((s) => s.cand.score));
    for (const s of scored)
      if (s.cand.score === best) perTarget.get(s.t.field)!.push(s.cand);
  });

  // 3. Pick only when exactly one column holds the top score, and that column is not the top pick for another field.
  const tentative = new Map<string, Cand>();
  for (const [field, cands] of perTarget) {
    const top = Math.max(0, ...cands.map((c) => c.score));
    const leaders = cands.filter((c) => c.score === top);
    if (leaders.length === 1) tentative.set(field, leaders[0]);
  }
  const claims = new Map<number, string[]>();
  for (const [field, c] of tentative)
    claims.set(c.index, [...(claims.get(c.index) ?? []), field]);

  const fields: FieldProposal[] = targets.map((t) => {
    const cands = [...perTarget.get(t.field)!].sort(
      (a, b) => b.score - a.score || a.index - b.index,
    );
    const listed = cands.map((c) => ({
      index: c.index,
      header: c.header,
      score: c.score,
      via: c.via,
    }));
    if (t.supplied)
      return {
        field: t.field,
        required: true,
        status: "supplied_at_import",
        column: null,
        confidence: null,
        band: null,
        reason: t.why,
        candidates: [],
      };
    const pick = tentative.get(t.field);
    if (pick && claims.get(pick.index)!.length === 1) {
      const reason = `${pick.tier === "exact" ? "Exact importer column name" : pick.tier === "synonym" ? `Header is a known alias ("${pick.via}")` : `Header contains every word of "${pick.via}"`}${pick.note ? `; ${pick.note}` : ""}`;
      return {
        field: t.field,
        required: t.required,
        status: "mapped",
        column: { index: pick.index, header: pick.header },
        confidence: pick.score,
        band: band(pick.score),
        reason,
        candidates: listed,
      };
    }
    if (pick)
      return {
        field: t.field,
        required: t.required,
        status: "ambiguous",
        column: null,
        confidence: null,
        band: null,
        reason: `Column "${pick.header}" fits ${claims.get(pick.index)!.join(" and ")} equally; a person must choose`,
        candidates: listed,
      };
    if (cands.length)
      return {
        field: t.field,
        required: t.required,
        status: "ambiguous",
        column: null,
        confidence: null,
        band: null,
        reason: `${cands.length} columns fit equally; a person must choose`,
        candidates: listed,
      };
    return {
      field: t.field,
      required: t.required,
      status: "unmapped",
      column: null,
      confidence: null,
      band: null,
      reason: "No column header matches this field or its aliases",
      candidates: [],
    };
  });

  // 4. Every column not used is listed with its reason; values only counted.
  const used = new Set(
    fields.flatMap((f) => (f.column ? [f.column.index] : [])),
  );
  const ambiguousCols = new Set(
    fields
      .filter((f) => f.status === "ambiguous")
      .flatMap((f) => f.candidates.map((c) => c.index)),
  );
  const ignoredColumns: IgnoredColumn[] = header.flatMap(
    (h, i): IgnoredColumn[] => {
      if (used.has(i)) return [];
      const why =
        excluded.get(i) ??
        (ambiguousCols.has(i)
          ? {
              reason: "candidate_for_ambiguous_field" as const,
              detail: "Fits a field that another column also fits; not picked",
            }
          : headerScores[i].some(Boolean)
            ? {
                reason: "weaker_candidate" as const,
                detail: "Matches a field that a stronger column already fills",
              }
            : {
                reason: "not_needed" as const,
                detail: "The importer has no field for this column",
              });
      return [
        {
          index: i,
          header: h,
          ...why,
          nonEmptyValues: cells(i).length,
          personalLookingValues: personalCount[i],
        },
      ];
    },
  );
  if (
    ignoredColumns.some(
      (c) =>
        c.reason === "personal_header" || c.reason === "personal_value_shape",
    )
  )
    caveats.push("personal_columns_detected_values_not_read");

  const missingRequired = fields
    .filter(
      (f) =>
        f.required && (f.status === "unmapped" || f.status === "ambiguous"),
    )
    .map((f) => ({
      field: f.field,
      reason:
        f.status === "ambiguous"
          ? ("ambiguous" as const)
          : ("no_candidate" as const),
      candidates: f.candidates.map((c) => c.header),
    }));
  if (
    importKind === "bank" &&
    fields.find((f) => f.field === "settlement_reference")?.status !==
      "mapped" &&
    ignoredColumns.some((c) => c.reason === "free_text")
  )
    caveats.push("utr_may_be_inside_free_text_not_extracted");

  // 5. Drift against a previously approved mapping for the same source.
  let drift: HeaderDrift | null = null;
  let reusedApprovedMapping = false;
  let applied: Record<string, number> = Object.fromEntries(
    fields.filter((f) => f.column).map((f) => [f.field, f.column!.index]),
  );
  const approved = input.approvedMapping;
  if (
    approved &&
    (approved.sourceId !== input.sourceId || approved.kind !== input.kind)
  )
    caveats.push("approved_mapping_is_for_another_source_or_kind_ignored");
  else if (approved) {
    drift = compareHeaders(
      approved.headers.map((h) => h.trim()),
      header,
      approved.fields,
    );
    const resolvable = Object.values(approved.fields).every(
      (h) => header.filter((x) => x === h).length === 1,
    );
    if (!drift && resolvable) {
      reusedApprovedMapping = true;
      applied = Object.fromEntries(
        Object.entries(approved.fields).map(([f, h]) => [f, header.indexOf(h)]),
      );
    } else if (!drift)
      caveats.push("approved_mapping_names_a_missing_or_duplicate_header");
  }

  // 6. Preview: transform the first rows into the importer's CSV and run the importer's own parser.
  const t = (field: string) => targets.find((x) => x.field === field)!;
  const dateCols = Object.entries(applied)
    .filter(([f]) => t(f)?.shape === "date")
    .map(([, i]) => i);
  const dateOrder = dateCols.length
    ? detectDateOrder(dateCols.flatMap(cells))
    : null;
  if (dateOrder === "DMY_assumed")
    caveats.push("date_order_assumed_day_first_confirm");
  if (dateOrder === "conflicting")
    caveats.push("date_order_conflicting_in_sample");
  const statusCol = applied.Status;
  const statusWords: Record<string, "Completed" | "Pending"> = {};
  let unrecognisedStatusWords = 0;
  if (statusCol !== undefined)
    for (const w of new Set(cells(statusCol))) {
      const known = STATUS_WORDS[w.toLowerCase()];
      if (known) statusWords[w] = known;
      else unrecognisedStatusWords++;
    }
  const accounts = input.accounts ?? {
    bank: "Preview bank account",
    provider: "Preview provider account",
  };
  if (!input.accounts)
    caveats.push("accounts_not_supplied_preview_uses_placeholders");
  const n = Math.max(1, Math.min(input.previewRows ?? 5, MAX_PREVIEW_ROWS));
  const previewLines: string[] = [];
  const previewRows: PreviewRow[] = rows.slice(0, n).map((row, r) => {
    const sourceLine = r + 2;
    const issues: string[] = [];
    if (row.length !== header.length)
      issues.push(`row_has_${row.length}_cells_header_has_${header.length}`);
    const out = targets.map((target) => {
      if (target.supplied)
        return target.supplied === "bank" ? accounts.bank : accounts.provider;
      const col = applied[target.field];
      if (col === undefined || col < 0) return "";
      let v = (row[col] ?? "").trim();
      if (target.shape === "amount") {
        const a = normaliseInrAmount(v);
        if (a.issue) issues.push(`${target.field}:${a.issue}`);
        v = a.value;
      }
      if (target.shape === "date") {
        const d = normaliseDate(v, dateOrder === "MDY" ? "MDY" : "DMY");
        if (d.issue) issues.push(`${target.field}:${d.issue}`);
        v = d.value;
      }
      if (target.shape === "status") v = statusWords[v] ?? v;
      if ((target.shape === "id" || target.shape === "text") && FORMULA.test(v))
        issues.push(`${target.field}:formula_like_value`);
      if (strongPersonalValue(v)) {
        issues.push(`${target.field}:personal_looking_value_withheld`);
        v = "";
      }
      return v;
    });
    if (importKind === "bank" && applied.credit_inr !== undefined) {
      const credit = out[targets.findIndex((x) => x.field === "credit_inr")];
      if (!credit || /^0+(\.0+)?$/.test(credit))
        return {
          sourceLine,
          outcome: "skipped",
          importerMessage: null,
          transformIssues: [...issues, "not_a_credit_row"],
          parsed: null,
        };
    }
    const line = out.map(quote).join(",");
    try {
      const [parsed] = parseCashFile(
        importKind,
        `${csvHeaders[importKind]}\n${line}`,
        importKind === "cod_allocations" ? accounts : undefined,
      );
      previewLines.push(line);
      const { line: _ignored, ...rest } = parsed;
      return {
        sourceLine,
        outcome: "accepted",
        importerMessage: null,
        transformIssues: issues,
        parsed: rest,
      };
    } catch (e) {
      if (!(e instanceof InvalidCashFile)) throw e;
      return {
        sourceLine,
        outcome: "rejected",
        importerMessage: e.message.replace(/^Row \d+: /, ""),
        transformIssues: issues,
        parsed: null,
      };
    }
  });
  let wholePreview: ExportFormatProposal["preview"]["wholePreview"] = {
    accepted: false,
    message: "No accepted rows to check as one file",
  };
  if (previewLines.length) {
    try {
      parseCashFile(
        importKind,
        [csvHeaders[importKind], ...previewLines].join("\n"),
        importKind === "cod_allocations" ? accounts : undefined,
      );
      wholePreview = { accepted: true, message: null };
    } catch (e) {
      wholePreview = { accepted: false, message: (e as Error).message };
    }
  }
  const preview = {
    rows: previewRows,
    wholePreview,
    accepted: previewRows.filter((r) => r.outcome === "accepted").length,
    rejected: previewRows.filter((r) => r.outcome === "rejected").length,
    skipped: previewRows.filter((r) => r.outcome === "skipped").length,
  };

  // 7. The same mapping in the shape the existing sample check reads.
  const byField = (f: string) =>
    applied[f] !== undefined && applied[f] >= 0
      ? header[applied[f]]
      : undefined;
  const dateFormat: Mapping["dateFormat"] | undefined = (() => {
    const sample = dateCols.flatMap(cells)[0];
    const p = sample ? dateParts(sample) : null;
    if (!p) return undefined;
    if ("iso" in p) return "YYYY-MM-DD";
    if (p.named || dateOrder === "MDY" || dateOrder === "conflicting")
      return undefined;
    return p.sep === "/"
      ? "DD/MM/YYYY"
      : p.sep === "-"
        ? "DD-MM-YYYY"
        : undefined;
  })();
  const sampleCheckMapping: ExportFormatProposal["sampleCheckMapping"] =
    importKind === "cod_allocations"
      ? {
          courier: Object.fromEntries(
            targets.flatMap((x) =>
              byField(x.field) ? [[x.field, byField(x.field)!]] : [],
            ),
          ),
          status: statusWords,
          dateFormat,
        }
      : importKind === "bank"
        ? {
            bank: Object.fromEntries(
              [
                "statement_record",
                "settlement_reference",
                "booked_at",
                "credit_inr",
              ].flatMap((f) => (byField(f) ? [[f, byField(f)!]] : [])),
            ),
            dateFormat,
          }
        : null;
  if (importKind === "cod")
    caveats.push("cash_sample_check_reads_allocation_reports_and_bank_only");

  const status: ExportFormatProposal["status"] = drift
    ? "drift_requires_reapproval"
    : reusedApprovedMapping
      ? "approved_mapping_applies"
      : missingRequired.length
        ? "blocked_missing_required"
        : "ready_for_review";
  if (drift)
    caveats.push("headers_changed_since_approval_old_mapping_not_reused");

  const proposal: Omit<ExportFormatProposal, "revision"> = {
    ...base,
    status,
    fields,
    missingRequired,
    ignoredColumns,
    transforms: { dateOrder, statusWords, unrecognisedStatusWords },
    preview,
    drift,
    reusedApprovedMapping,
    sampleCheckMapping,
    caveats: [...new Set(caveats)].sort(),
  };
  return { ...proposal, revision: hash(proposal) };
}
