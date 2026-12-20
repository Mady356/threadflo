// One step of the steward: parse a report, find the baseline, diff, render.
// The caller supplies the report JSON, the history text, the revision and the
// time; the result says what line to append, and the caller decides whether to.
import { diffAgainstBaseline, type EvaluationDiff } from "./diff";
import {
  buildRecord,
  latestBaseline,
  parseHistory,
  serializeRecord,
  type HistoryRecord,
  type ParsedHistory,
} from "./history";
import type { RegisteredEvaluation } from "./registry";
import { renderDiff } from "./render";
import { PARSERS } from "./report";

export type StewardResult =
  | {
      ok: true;
      record: HistoryRecord;
      line: string;
      diff: EvaluationDiff;
      text: string;
      historyRejected: ParsedHistory["rejected"];
    }
  | { ok: false; errors: string[] };

export function stewardRun(input: {
  evaluation: RegisteredEvaluation;
  adapter: string;
  report: unknown;
  historyText: string;
  sha: string | null;
  recordedAt: string;
}): StewardResult {
  const parsed = PARSERS[input.evaluation.parser](input.report);
  if (!parsed.ok) return parsed;
  const history = parseHistory(input.historyText);
  const record = buildRecord({
    evaluationId: input.evaluation.id,
    sha: input.sha,
    adapter: input.adapter,
    recordedAt: input.recordedAt,
    caseSet: input.evaluation.caseSet,
    report: parsed.report,
  });
  const baseline = latestBaseline(
    history.records,
    input.evaluation.id,
    input.adapter,
  );
  const diff = diffAgainstBaseline(baseline, record);
  if (history.rejected.length) diff.caveats.push("history_lines_unreadable");
  return {
    ok: true,
    record,
    line: serializeRecord(record),
    diff,
    text: renderDiff(diff),
    historyRejected: history.rejected,
  };
}
