import { getNode, GRAPH_NODES, type GraphNode } from "@/lib/living-map/graph";
import { ENGAGEMENT_EVENTS } from "@/lib/living-map/measurement";

/**
 * Metric definitions and pure calculators. Inputs are rows already loaded by
 * sources.ts. A metric with no instrumentation, no denominator, too few samples
 * or a truncated source returns a non-ok state and a null value, never zero.
 */
export const METRICS_VERSION = 1;
export const DEFAULT_WINDOW_DAYS = 30;
export const MAX_WINDOW_DAYS = 90;
export const DEFAULT_MIN_SAMPLE = 20;

export type MetricState = "ok" | "insufficient_data" | "unavailable";
export type MetricKind = "rate" | "count" | "median_ms";
export type Instrumentation = "live" | "pending";

export type MetricDefinition = {
  id: string;
  kind: MetricKind;
  title: string;
  definition: string;
  numerator: string;
  denominator: string | null;
  sources: string[];
  instrumentation: Instrumentation;
  minimumSample: number;
  /** Which nodes this metric applies to. */
  appliesTo: (node: GraphNode) => boolean;
  caveats: string[];
};

const hasOutcomes = (node: GraphNode) => Boolean(node.telemetry?.outcomes?.success.length && node.telemetry.outcomes.failure.length);
const insightNode = (node: GraphNode) => Boolean(node.telemetry?.insightRules?.length) && node.status === "implemented";
const actionNode = (node: GraphNode) => Boolean(node.telemetry?.proposalCapabilities?.length);

export const METRIC_DEFINITIONS: MetricDefinition[] = [
  { id: "workflow.failure_rate", kind: "rate", title: "Failure rate",
    definition: "Failure events over success plus failure events, using the node's declared outcome pair.",
    numerator: "ops_events named in outcomes.failure", denominator: "ops_events named in outcomes.success or outcomes.failure",
    sources: ["ops_events"], instrumentation: "live", minimumSample: DEFAULT_MIN_SAMPLE,
    appliesTo: hasOutcomes,
    caveats: ["Counts attempts, not distinct operations.", "ops_events is best effort: a lost insert undercounts."] },
  { id: "workflow.retry_rate", kind: "rate", title: "Retried operations",
    definition: "Operations with a failure followed by success, or two or more failures, over operations with any terminal event.",
    numerator: "distinct business and operation_id pairs that retried", denominator: "distinct business and operation_id pairs with a terminal event",
    sources: ["ops_events"], instrumentation: "live", minimumSample: DEFAULT_MIN_SAMPLE,
    appliesTo: hasOutcomes,
    caveats: ["Events without an operation id are excluded."] },
  { id: "invoice.unfinished_rate", kind: "rate", title: "Unfinished invoice steps",
    definition: "Operations that started this step in the window and have no completion in the loaded events.",
    numerator: "started operations without completion", denominator: "started operations",
    sources: ["ops_events"], instrumentation: "live", minimumSample: DEFAULT_MIN_SAMPLE,
    appliesTo: (node) => node.id === "step:invoice.upload" || node.id === "step:invoice.processing",
    caveats: ["Operations started near the end of the window may still finish.", "Drafts abandoned before a server call are not observable."] },
  { id: "insight.generated", kind: "count", title: "Insights generated",
    definition: "Insight rows for this rule first detected in the window.",
    numerator: "intelligence_insights by first_detected_at", denominator: null,
    sources: ["intelligence_insights"], instrumentation: "live", minimumSample: 1, appliesTo: insightNode,
    caveats: ["A returning condition reuses the row with a higher occurrence, so earlier occurrences are not counted separately."] },
  { id: "insight.resolution_rate", kind: "rate", title: "Conditions resolved",
    definition: "Insights first detected in the window whose condition is now resolved.",
    numerator: "rows with status resolved", denominator: "rows first detected in the window",
    sources: ["intelligence_insights"], instrumentation: "live", minimumSample: DEFAULT_MIN_SAMPLE, appliesTo: insightNode,
    caveats: ["Resolution is observed, not caused. See causal_status in assessments."] },
  { id: "insight.display_rate", kind: "rate", title: "Insights displayed",
    definition: "Insight occurrences displayed to at least one person over occurrences generated.",
    numerator: `distinct insight and occurrence with ${ENGAGEMENT_EVENTS.displayed}`, denominator: "insight occurrences generated in the window",
    sources: ["ops_events", "intelligence_insights"], instrumentation: "pending", minimumSample: DEFAULT_MIN_SAMPLE, appliesTo: insightNode,
    caveats: ["Insight cards do not report display yet."] },
  { id: "insight.open_rate", kind: "rate", title: "Displayed insights opened",
    definition: "Person-occurrences opened over person-occurrences displayed.",
    numerator: ENGAGEMENT_EVENTS.opened, denominator: ENGAGEMENT_EVENTS.displayed,
    sources: ["ops_events"], instrumentation: "pending", minimumSample: DEFAULT_MIN_SAMPLE, appliesTo: insightNode,
    caveats: ["Insight cards do not report display or open yet."] },
  { id: "insight.rejection_rate", kind: "rate", title: "Displayed insights dismissed",
    definition: "Person-occurrences dismissed over person-occurrences displayed.",
    numerator: `${ENGAGEMENT_EVENTS.decided} with decision rejected`, denominator: ENGAGEMENT_EVENTS.displayed,
    sources: ["ops_events"], instrumentation: "pending", minimumSample: DEFAULT_MIN_SAMPLE, appliesTo: insightNode,
    caveats: ["Decisions are live, but the denominator needs display events."] },
  { id: "insight.decisions", kind: "count", title: "Insight decisions",
    definition: "Server-recorded dismiss (rejected) and snooze (deferred) decisions in the window.",
    numerator: `${ENGAGEMENT_EVENTS.decided}`, denominator: null,
    sources: ["ops_events"], instrumentation: "live", minimumSample: 1, appliesTo: insightNode,
    caveats: ["Decisions made before this change were not evented.", "Insights have no accept or modify control."] },
  { id: "proposal.acceptance_rate", kind: "rate", title: "Proposals accepted",
    definition: "Proposals accepted (awaiting approval, applied or failed on apply) over proposals with a decision.",
    numerator: "status awaiting, applied or failed", denominator: "status awaiting, applied, failed, discarded or declined",
    sources: ["intelligence_proposals"], instrumentation: "live", minimumSample: DEFAULT_MIN_SAMPLE, appliesTo: actionNode,
    caveats: ["Pending, stale and expired proposals have no decision and are excluded.", "Proposals are immutable, so modified is not observable."] },
  { id: "proposal.verified_execution_rate", kind: "rate", title: "Applied proposals with verified execution",
    definition: "Applied proposals with an intelligence_audit row for their operation over applied proposals.",
    numerator: "applied with audit row", denominator: "status applied",
    sources: ["intelligence_proposals", "intelligence_audit"], instrumentation: "live", minimumSample: 1, appliesTo: actionNode,
    caveats: ["Below 1 means a proposal says applied without the authoritative record."] },
  { id: "proposal.lapse_rate", kind: "rate", title: "Proposals lapsed",
    definition: "Proposals that went stale or expired over proposals created in the window.",
    numerator: "status stale or expired", denominator: "proposals created",
    sources: ["intelligence_proposals"], instrumentation: "live", minimumSample: DEFAULT_MIN_SAMPLE, appliesTo: actionNode, caveats: [] },
  { id: "extraction.failure_rate", kind: "rate", title: "Extraction failures",
    definition: "Failed extractions over finished extractions, by model and prompt version.",
    numerator: "status failed", denominator: "status ready, needs_review or failed",
    sources: ["document_extractions"], instrumentation: "live", minimumSample: DEFAULT_MIN_SAMPLE,
    appliesTo: (node) => node.id === "model:invoice-extraction" || node.id === "step:invoice.processing", caveats: [] },
  { id: "extraction.review_rate", kind: "rate", title: "Extractions needing review",
    definition: "Extractions flagged needs_review over finished extractions, by model and prompt version.",
    numerator: "status needs_review", denominator: "status ready, needs_review or failed",
    sources: ["document_extractions"], instrumentation: "live", minimumSample: DEFAULT_MIN_SAMPLE,
    appliesTo: (node) => node.id === "model:invoice-extraction", caveats: ["needs_review is the model's own flag, not verified ground truth."] },
  { id: "vision.corrections", kind: "count", title: "Human corrections",
    definition: "visual_human_corrections rows created in the window.",
    numerator: "visual_human_corrections", denominator: null,
    sources: ["visual_human_corrections"], instrumentation: "live", minimumSample: 1,
    appliesTo: (node) => node.id === "model:garment-attributes",
    caveats: ["No reviewed denominator exists, so a correction rate is unavailable."] },
  { id: "assessment.coverage", kind: "count", title: "Outcome assessments",
    definition: "Stored outcome assessments for this node in the window.",
    numerator: "living_map_outcome_assessments", denominator: null,
    sources: ["living_map_outcome_assessments"], instrumentation: "live", minimumSample: 1,
    appliesTo: (node) => insightNode(node) || actionNode(node), caveats: ["Assessments are created on request by an operator."] },
];

export function metricsForNode(nodeId: string) {
  const node = getNode(nodeId);
  if (!node) return [];
  return METRIC_DEFINITIONS.filter((metric) => metric.appliesTo(node));
}

export type Window = { from: string; to: string; days: number };

export function windowFor(days: unknown, now = Date.now()): Window {
  const parsed = typeof days === "string" ? Number(days) : typeof days === "number" ? days : DEFAULT_WINDOW_DAYS;
  const clamped = Number.isInteger(parsed) && parsed >= 1 ? Math.min(parsed, MAX_WINDOW_DAYS) : DEFAULT_WINDOW_DAYS;
  return { from: new Date(now - clamped * 86_400_000).toISOString(), to: new Date(now).toISOString(), days: clamped };
}

export type SourceCoverage = {
  table: string; rowsLoaded: number; rowLimit: number; truncated: boolean; available: boolean;
  reason?: "row_limit_reached" | "page_budget_reached" | "incomplete_pages" | "source_changed" | "query_failed" | "count_unavailable";
  consistency?: "single_statement" | "read_committed_pages";
  requests?: number;
};

export type MetricResult = {
  id: string;
  nodeId: string;
  kind: MetricKind;
  title: string;
  definition: string;
  numeratorDefinition: string;
  denominatorDefinition: string | null;
  state: MetricState;
  reason: string | null;
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  sampleSize: number;
  minimumSample: number;
  window: Window;
  coverage: { businesses: number; sources: SourceCoverage[] };
  breakdown?: Record<string, { numerator: number; denominator: number | null }>;
  caveats: string[];
  metricsVersion: number;
};

export type OpsEventRow = { name: string; status: string; business_id: string; operation_id: string | null; entity_id: string | null; metadata: Record<string, unknown> | null; occurred_at: string };
export type InsightRow = { id: string; business_id: string; rule: string; rule_version: string; occurrence: number; status: string; first_detected_at: string };
export type ProposalRow = { id: string; business_id: string; capability: string; status: string; operation_id: string | null; created_at: string };
export type ExtractionRow = { business_id: string; status: string; model: string; prompt_version: string; created_at: string };
export type CountRow = { business_id: string };

export type MetricInputs = {
  window: Window;
  sources: Partial<Record<string, SourceCoverage>>;
  opsEvents?: OpsEventRow[];
  insights?: InsightRow[];
  proposals?: ProposalRow[];
  /** Business/operation pairs present in intelligence_audit. */
  auditOperations?: Set<string>;
  extractions?: ExtractionRow[];
  corrections?: CountRow[];
  assessments?: CountRow[];
};

type MetricCounts = Pick<MetricResult, "numerator" | "denominator" | "sampleSize"> & { businesses: Set<string>; breakdown?: MetricResult["breakdown"] };

function finish(metric: MetricDefinition, nodeId: string, inputs: MetricInputs, part: MetricCounts | null, unavailableReason?: string): MetricResult {
  const coverage = metric.sources.map((table) => inputs.sources[table] || { table, rowsLoaded: 0, rowLimit: 0, truncated: false, available: false });
  const base = {
    id: metric.id, nodeId, kind: metric.kind, title: metric.title, definition: metric.definition,
    numeratorDefinition: metric.numerator, denominatorDefinition: metric.denominator,
    minimumSample: metric.minimumSample, window: inputs.window,
    caveats: coverage.some(source => source.consistency === "read_committed_pages")
      || coverage.filter(source => source.consistency === "single_statement").length > 1
      ? [...metric.caveats, "Reads used separate database statements. Matching counts do not prove a point-in-time snapshot."]
      : metric.caveats,
    metricsVersion: METRICS_VERSION,
  };
  const empty = { value: null, numerator: null, denominator: null, sampleSize: 0, coverage: { businesses: 0, sources: coverage } };
  if (metric.instrumentation === "pending") return { ...base, ...empty, state: "unavailable", reason: "not_instrumented" };
  if (unavailableReason === "not_applicable") return { ...base, ...empty, state: "unavailable", reason: unavailableReason };
  const incomplete = coverage.find(source => source.truncated);
  if (incomplete) return { ...base, ...empty, state: "insufficient_data", reason: incomplete.reason ?? "row_limit_reached" };
  const missing = coverage.find(source => !source.available);
  if (missing) return { ...base, ...empty, state: "unavailable", reason: `source_unavailable:${missing.table}` };
  if (unavailableReason || !part) return { ...base, ...empty, state: "unavailable", reason: unavailableReason || "source_unavailable" };
  const shared = { numerator: part.numerator, denominator: part.denominator, sampleSize: part.sampleSize, breakdown: part.breakdown, coverage: { businesses: part.businesses.size, sources: coverage } };
  if (part.sampleSize < metric.minimumSample) return { ...base, ...shared, value: null, state: "insufficient_data", reason: part.sampleSize === 0 ? "no_observations" : "below_minimum_sample" };
  const value = metric.kind === "count" ? part.numerator : part.denominator ? (part.numerator ?? 0) / part.denominator : null;
  if (value === null) return { ...base, ...shared, value: null, state: "insufficient_data", reason: "zero_denominator" };
  return { ...base, ...shared, value, state: "ok", reason: null };
}

const inWindow = (at: string, window: Window) => at >= window.from && at <= window.to;

function outcomeEvents<Row extends Pick<OpsEventRow, "name">>(node: GraphNode, rows: Row[]) {
  const success = new Set<string>(node.telemetry?.outcomes?.success || []);
  const failure = new Set<string>(node.telemetry?.outcomes?.failure || []);
  return rows.flatMap((row) => success.has(row.name) ? [{ row, failed: false }] : failure.has(row.name) ? [{ row, failed: true }] : []);
}

export type WorkflowFailureEvent = Pick<OpsEventRow, "name" | "business_id" | "occurred_at">;

function failureRate(node: GraphNode, rows: WorkflowFailureEvent[]): MetricCounts {
  const events = outcomeEvents(node, rows);
  return { numerator: events.filter((event) => event.failed).length, denominator: events.length, sampleSize: events.length, businesses: new Set(events.map((event) => event.row.business_id)) };
}

export function workflowFailureMetric(node: GraphNode, inputs: MetricInputs, rows: WorkflowFailureEvent[]) {
  const metric = metricsForNode(node.id).find(definition => definition.id === "workflow.failure_rate");
  return metric ? finish(metric, node.id, inputs, failureRate(node, rows)) : null;
}

function retryRate(node: GraphNode, rows: OpsEventRow[]): MetricCounts {
  const ops = new Map<string, { failures: number; success: boolean; business: string }>();
  for (const { row, failed } of outcomeEvents(node, rows)) {
    if (!row.operation_id) continue;
    const key = `${row.business_id}:${row.operation_id}`;
    const entry = ops.get(key) || { failures: 0, success: false, business: row.business_id };
    if (failed) entry.failures += 1; else entry.success = true;
    ops.set(key, entry);
  }
  const all = Array.from(ops.values());
  const retried = all.filter((entry) => entry.failures >= 2 || (entry.failures >= 1 && entry.success)).length;
  return { numerator: retried, denominator: all.length, sampleSize: all.length, businesses: new Set(all.map((entry) => entry.business)) };
}

function unfinishedRate(node: GraphNode, rows: OpsEventRow[]): MetricCounts {
  const startName = node.id === "step:invoice.upload" ? "invoice.upload_started" : "invoice.processing_started";
  const doneName = node.id === "step:invoice.upload" ? "invoice.upload_completed" : "invoice.processing_completed";
  const started = new Map<string, string>();
  const done = new Set<string>();
  for (const row of rows) {
    if (!row.operation_id) continue;
    const key = `${row.business_id}:${row.operation_id}`;
    if (row.name === startName) started.set(key, row.business_id);
    if (row.name === doneName) done.add(key);
  }
  const unfinished = Array.from(started.keys()).filter((key) => !done.has(key)).length;
  return { numerator: unfinished, denominator: started.size, sampleSize: started.size, businesses: new Set(started.values()) };
}

function insightsFor(node: GraphNode, inputs: MetricInputs) {
  const rules = new Set(node.telemetry?.insightRules || []);
  return (inputs.insights || []).filter((row) => rules.has(row.rule) && inWindow(row.first_detected_at, inputs.window));
}

function proposalsFor(node: GraphNode, inputs: MetricInputs) {
  const caps = new Set(node.telemetry?.proposalCapabilities || []);
  return (inputs.proposals || []).filter((row) => caps.has(row.capability) && inWindow(row.created_at, inputs.window));
}

function ratioOf<T extends { business_id: string }>(rows: T[], hit: (row: T) => boolean, include: (row: T) => boolean = () => true): MetricCounts {
  const scoped = rows.filter(include);
  return { numerator: scoped.filter(hit).length, denominator: scoped.length, sampleSize: scoped.length, businesses: new Set(scoped.map((row) => row.business_id)) };
}

function countOf(rows: { business_id: string }[]): MetricCounts {
  return { numerator: rows.length, denominator: null, sampleSize: rows.length, businesses: new Set(rows.map((row) => row.business_id)) };
}

function byModel(rows: ExtractionRow[], hit: (row: ExtractionRow) => boolean): MetricCounts {
  const finished = rows.filter((row) => row.status === "ready" || row.status === "needs_review" || row.status === "failed");
  const breakdown: NonNullable<MetricResult["breakdown"]> = {};
  for (const row of finished) {
    const key = `${row.model}@${row.prompt_version}`;
    const entry = breakdown[key] || { numerator: 0, denominator: 0 };
    entry.denominator = (entry.denominator || 0) + 1;
    if (hit(row)) entry.numerator += 1;
    breakdown[key] = entry;
  }
  return { ...ratioOf(finished, hit), breakdown };
}

export function computeMetric(metric: MetricDefinition, nodeId: string, inputs: MetricInputs): MetricResult {
  const node = getNode(nodeId);
  if (!node || !metric.appliesTo(node)) return finish(metric, nodeId, inputs, null, "not_applicable");
  const ops = inputs.opsEvents || [];
  switch (metric.id) {
    case "workflow.failure_rate": return finish(metric, nodeId, inputs, failureRate(node, ops));
    case "workflow.retry_rate": return finish(metric, nodeId, inputs, retryRate(node, ops));
    case "invoice.unfinished_rate": return finish(metric, nodeId, inputs, unfinishedRate(node, ops));
    case "insight.generated": return finish(metric, nodeId, inputs, countOf(insightsFor(node, inputs)));
    case "insight.resolution_rate": return finish(metric, nodeId, inputs, ratioOf(insightsFor(node, inputs), (row) => row.status === "resolved"));
    case "insight.decisions": {
      const rules = new Set(node.telemetry?.insightRules || []);
      const decided = ops.filter((row) => row.name === ENGAGEMENT_EVENTS.decided && rules.has(String(row.metadata?.rule || "")));
      const breakdown: NonNullable<MetricResult["breakdown"]> = {};
      for (const row of decided) {
        const key = String(row.metadata?.decision || "unknown");
        breakdown[key] = { numerator: (breakdown[key]?.numerator || 0) + 1, denominator: null };
      }
      return finish(metric, nodeId, inputs, { ...countOf(decided), breakdown });
    }
    case "proposal.acceptance_rate":
      return finish(metric, nodeId, inputs, ratioOf(proposalsFor(node, inputs),
        (row) => ["awaiting", "applied", "failed"].includes(row.status),
        (row) => ["awaiting", "applied", "failed", "discarded", "declined"].includes(row.status)));
    case "proposal.verified_execution_rate": {
      if (!inputs.auditOperations) return finish(metric, nodeId, inputs, null, "source_unavailable:intelligence_audit");
      const audit = inputs.auditOperations;
      return finish(metric, nodeId, inputs, ratioOf(proposalsFor(node, inputs),
        (row) => {
          const key = auditKey(row);
          return key !== null && audit.has(auditWitnessKey(row.business_id, key));
        }, (row) => row.status === "applied"));
    }
    case "proposal.lapse_rate": return finish(metric, nodeId, inputs, ratioOf(proposalsFor(node, inputs), (row) => row.status === "stale" || row.status === "expired"));
    case "extraction.failure_rate": return finish(metric, nodeId, inputs, byModel(inputs.extractions || [], (row) => row.status === "failed"));
    case "extraction.review_rate": return finish(metric, nodeId, inputs, byModel(inputs.extractions || [], (row) => row.status === "needs_review"));
    case "vision.corrections": return finish(metric, nodeId, inputs, countOf(inputs.corrections || []));
    case "assessment.coverage": return finish(metric, nodeId, inputs, countOf(inputs.assessments || []));
    default: return finish(metric, nodeId, inputs, null, "not_implemented");
  }
}

/** purchase.delivery audits key on the proposal id; production.due_date on its operation id. */
export function auditKey(row: Pick<ProposalRow, "capability" | "id" | "operation_id">) {
  return row.capability === "purchase.delivery" ? row.id : row.operation_id;
}

export function auditWitnessKey(businessId: string, operationId: string) {
  return `${businessId}:${operationId}`;
}

export function nodesWithMetrics() {
  return GRAPH_NODES.filter((node) => metricsForNode(node.id).length > 0).map((node) => node.id);
}
