import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { getNode, GRAPH_NODES, memberIds, nodeForInsightRule, nodeForProposalCapability, type GraphNode } from "@/lib/living-map/graph";
import {
  assessInsight, assessProposal, buildAssessmentRow, ENGAGEMENT_EVENTS, type Decision,
} from "@/lib/living-map/measurement";
import {
  auditKey, auditWitnessKey, computeMetric, metricsForNode, windowFor, workflowFailureMetric, type CountRow, type ExtractionRow, type InsightRow,
  type MetricInputs, type MetricResult, type OpsEventRow, type ProposalRow, type Window, type WorkflowFailureEvent,
} from "@/lib/living-map/metrics";
import { InvalidMetricScope, parseMetricBusinessId, readMetricRows } from "@/lib/living-map/metric-reads";
import { isUuid, workflowFor } from "@/lib/observability/model";

export { ROW_LIMIT } from "@/lib/living-map/metric-reads";

/**
 * Service-role reads for the operator APIs. Every query names its columns, is
 * bounded by a window and a row limit, and never selects free text, payloads,
 * stacks or document contents. Callers must already have passed the operator check.
 */
const AUDIT_CHUNK = 100;

type Db = ReturnType<typeof createSupabaseAdminClient>;
type Scope = { window: Window; businessId: string | null };

function admin(): Db | null {
  return hasSupabaseAdminClient() ? createSupabaseAdminClient() : null;
}

function eventNamesFor(nodes: GraphNode[]) {
  const names = new Set<string>();
  for (const node of nodes) {
    for (const name of node.telemetry?.opsEvents || []) names.add(name);
    for (const name of node.telemetry?.outcomes?.success || []) names.add(name);
    for (const name of node.telemetry?.outcomes?.failure || []) names.add(name);
    if (node.telemetry?.insightRules?.length) names.add(ENGAGEMENT_EVENTS.decided);
  }
  return Array.from(names);
}

type SourceQuery = ReturnType<ReturnType<Db["from"]>["select"]>;

function readRows<T>(db: Db, table: string, columns: string, filter: (query: SourceQuery) => SourceQuery,
  options?: Parameters<typeof readMetricRows>[2]) {
  const key = options?.key ?? "id";
  return readMetricRows<T>(table, ({ after, limit, count, head, signal }) => {
    let query = filter(db.from(table).select(columns, { count, head }));
    if (after !== null) query = query.gt(key, after);
    return (head ? query : query.order(key)).limit(limit).abortSignal(signal).retry(false);
  }, options);
}

/** Bounded global failure-rate read for the Control Room. The detail endpoints keep their broader evidence. */
export async function boundedWorkflowFailures(window: Window, db: Db, signal: AbortSignal) {
  const modules = GRAPH_NODES.filter(node => node.kind === "module");
  const measured = GRAPH_NODES.filter(node => metricsForNode(node.id).some(metric => metric.id === "workflow.failure_rate"));
  const names = [...new Set(measured.flatMap(node => [
    ...(node.telemetry?.outcomes?.success ?? []), ...(node.telemetry?.outcomes?.failure ?? []),
  ]))];
  const { rows, coverage } = await readRows<WorkflowFailureEvent>(db, "ops_events", "id, name, business_id, occurred_at",
    query => query.gte("occurred_at", window.from).lte("occurred_at", window.to).in("name", names),
    { rowLimit: 500, signal, singleStatement: true });
  const inputs: MetricInputs = { window, sources: { ops_events: coverage } };
  const results = modules.flatMap(module => memberIds(module.id).flatMap(id => {
    const node = getNode(id);
    const metric = node && workflowFailureMetric(node, inputs, rows);
    if (!metric) return [];
    const { nodeId, state, reason, value, numerator, denominator, sampleSize } = metric;
    return [{ moduleId: module.id, nodeId, state, reason, value, numerator, denominator, sampleSize }];
  }));
  return { results, coverage };
}

/** Load only the sources the requested metrics need. Null deliberately selects the operator-wide view. */
export async function loadMetricInputs(nodes: GraphNode[], scope: Scope, db: Db | null = admin()): Promise<MetricInputs> {
  const businessId = scope.businessId === null ? undefined : parseMetricBusinessId(scope.businessId);
  const inputs: MetricInputs = { window: scope.window, sources: {} };
  if (!db) return inputs;
  const needed = new Set(nodes.flatMap((node) => metricsForNode(node.id).flatMap((metric) => metric.sources)));
  const own = (query: SourceQuery) => businessId === undefined ? query : query.eq("business_id", businessId);
  const { from, to } = scope.window;
  const within = (query: SourceQuery, column: string) => own(query).gte(column, from).lte(column, to);
  const tasks: Promise<void>[] = [];
  if (needed.has("ops_events")) {
    const names = eventNamesFor(nodes);
    tasks.push(readRows<OpsEventRow>(db, "ops_events", "id, name, status, business_id, operation_id, entity_id, metadata, occurred_at",
      query => within(query, "occurred_at").in("name", names.length ? names : ["none"]))
      .then(({ rows, coverage }) => { inputs.opsEvents = rows; inputs.sources.ops_events = coverage; }));
  }
  if (needed.has("intelligence_insights")) {
    const rules = nodes.flatMap((node) => node.telemetry?.insightRules || []);
    tasks.push(readRows<InsightRow>(db, "intelligence_insights", "id, business_id, rule, rule_version, occurrence, status, first_detected_at",
      query => within(query, "first_detected_at").in("rule", rules.length ? rules : ["none"]))
      .then(({ rows, coverage }) => { inputs.insights = rows; inputs.sources.intelligence_insights = coverage; }));
  }
  if (needed.has("intelligence_proposals")) {
    const caps = nodes.flatMap((node) => node.telemetry?.proposalCapabilities || []);
    tasks.push(readRows<ProposalRow>(db, "intelligence_proposals", "id, business_id, capability, status, operation_id, created_at",
      query => within(query, "created_at").in("capability", caps.length ? caps : ["none"]))
      .then(({ rows, coverage }) => { inputs.proposals = rows; inputs.sources.intelligence_proposals = coverage; }));
  }
  if (needed.has("document_extractions")) {
    tasks.push(readRows<ExtractionRow>(db, "document_extractions", "id, business_id, status, model, prompt_version, created_at",
      query => within(query, "created_at"))
      .then(({ rows, coverage }) => { inputs.extractions = rows; inputs.sources.document_extractions = coverage; }));
  }
  if (needed.has("visual_human_corrections")) {
    tasks.push(readRows<CountRow>(db, "visual_human_corrections", "id, business_id", query => within(query, "created_at"))
      .then(({ rows, coverage }) => { inputs.corrections = rows; inputs.sources.visual_human_corrections = coverage; }));
  }
  if (needed.has("living_map_outcome_assessments")) {
    const ids = nodes.map((node) => node.id);
    tasks.push(readRows<CountRow & { node_id: string }>(db, "living_map_outcome_assessments", "id, business_id, node_id",
      query => within(query, "assessed_at").in("node_id", ids))
      .then(({ rows, coverage }) => { inputs.assessments = rows; inputs.sources.living_map_outcome_assessments = coverage; }));
  }
  await Promise.all(tasks);

  if (needed.has("intelligence_audit")) {
    const proposals = inputs.sources.intelligence_proposals;
    if (proposals?.available && !proposals.truncated) {
      const keys = [...new Set((inputs.proposals || []).filter(row => row.status === "applied")
        .map(auditKey).filter((key): key is string => Boolean(key && isUuid(key))))];
      const found = new Set<string>();
      const signal = AbortSignal.timeout(6000);
      let requests = 0;
      for (let i = 0; i < keys.length; i += AUDIT_CHUNK) {
        const { rows, coverage } = await readRows<{ business_id: string; operation_id: string }>(
          db, "intelligence_audit", "business_id, operation_id",
          query => own(query).in("operation_id", keys.slice(i, i + AUDIT_CHUNK)),
          { key: "operation_id", rowLimit: AUDIT_CHUNK, signal },
        );
        requests += coverage.requests ?? 0;
        if (!coverage.available || coverage.truncated) {
          inputs.sources.intelligence_audit = { ...coverage, rowLimit: keys.length, requests };
          return inputs;
        }
        for (const row of rows) found.add(auditWitnessKey(row.business_id, row.operation_id));
      }
      inputs.auditOperations = found;
      inputs.sources.intelligence_audit = {
        table: "intelligence_audit", rowsLoaded: found.size, rowLimit: keys.length,
        truncated: false, available: true, requests,
        consistency: requests > 1 ? "read_committed_pages" : requests === 1 ? "single_statement" : undefined,
      };
    }
  }
  return inputs;
}

export async function nodeMetrics(nodeId: string, options: { days?: unknown; businessId?: unknown }, db?: Db | null): Promise<MetricResult[] | null> {
  const businessId = parseMetricBusinessId(options.businessId) ?? null;
  const node = getNode(nodeId);
  if (!node) return null;
  const window = windowFor(options.days);
  const inputs = await loadMetricInputs([node], { window, businessId }, db);
  return metricsForNode(nodeId).map((metric) => computeMetric(metric, nodeId, inputs));
}

/** One line per module: graph size, status mix, and module-level failure rate where it is defined. */
export async function systemOverview(options: { days?: unknown; businessId?: unknown }, db?: Db | null) {
  if (options.businessId !== undefined) throw new InvalidMetricScope("This view is global. Omit businessId.");
  const client = db === undefined ? admin() : db;
  const window = windowFor(options.days);
  const modules = GRAPH_NODES.filter((node) => node.kind === "module");
  const measured = GRAPH_NODES.filter((node) => metricsForNode(node.id).some((metric) => metric.sources.includes("ops_events") && metric.instrumentation === "live" && metric.id.startsWith("workflow.")));
  const inputs = await loadMetricInputs(measured, { window, businessId: null }, client);
  const failure = (nodeId: string) => {
    const metric = metricsForNode(nodeId).find((candidate) => candidate.id === "workflow.failure_rate");
    return metric ? computeMetric(metric, nodeId, inputs) : null;
  };
  return {
    window,
    configured: Boolean(client),
    modules: modules.map((module) => {
      const members = memberIds(module.id).map((id) => getNode(id)).filter((node): node is GraphNode => Boolean(node));
      return {
        id: module.id,
        name: module.name,
        nodes: members.length,
        status: {
          implemented: members.filter((node) => node.status === "implemented").length,
          partial: members.filter((node) => node.status === "partial").length,
          disabled: members.filter((node) => node.status === "disabled").length,
          proposed: members.filter((node) => node.status === "proposed").length,
        },
        failureRates: members.map((node) => failure(node.id)).filter((result): result is MetricResult => Boolean(result))
          .map(({ nodeId, state, reason, value, numerator, denominator, sampleSize }) => ({ nodeId, state, reason, value, numerator, denominator, sampleSize })),
      };
    }),
    sources: inputs.sources,
  };
}

const ISSUE_MODULES: Record<string, string[]> = {
  "module:purchase": ["purchase", "invoice"], "module:sales": ["sales"], "module:production": ["production"],
  "module:inventory": ["inventory", "search"], "module:vision": ["invoice"],
};

function moduleOf(nodeId: string) {
  return GRAPH_NODES.find((node) => node.kind === "module" && memberIds(node.id).includes(nodeId))?.id ?? null;
}

/** Incident context for a node: fingerprinted signals and issue counts. No report text, no business ids. */
export async function nodeIncidents(nodeId: string, db: Db | null = admin()) {
  const node = getNode(nodeId);
  if (!node || !db) return { available: false as const };
  const workflows = Array.from(new Set(memberIds(nodeId).flatMap((id) => getNode(id)?.telemetry?.opsEvents || []).map((name) => workflowFor(name))));
  const issueModules = ISSUE_MODULES[moduleOf(nodeId) || ""] || [];
  const names = eventNamesFor([node]);
  const window = windowFor(30);
  const [signals, issues, versions] = await Promise.all([
    workflows.length
      ? db.from("ops_issue_signals").select("fingerprint, classification, workflow, business_count, occurrence_count, sharing, updated_at")
        .in("workflow", workflows).order("occurrence_count", { ascending: false }).order("fingerprint").limit(20)
      : Promise.resolve({ data: [], error: null }),
    issueModules.length
      ? readRows<{ status: string }>(db, "support_issues", "id, status",
        query => query.in("module", issueModules).in("status", ["open", "investigating"]))
      : null,
    readRows<{ app_version: string | null }>(db, "ops_events", "id, app_version",
      query => query.in("name", names.length ? names : ["none"]).gte("occurred_at", window.from).lte("occurred_at", window.to)),
  ]);
  const versionCounts = new Map<string, number>();
  for (const row of versions.rows) {
    const key = row.app_version || "unknown";
    versionCounts.set(key, (versionCounts.get(key) || 0) + 1);
  }
  const issueRows = issues?.rows ?? [];
  return {
    available: true as const,
    signals: signals.error ? null : (signals.data || []).map((row: Record<string, unknown>) => ({
      fingerprint: String(row.fingerprint), classification: row.classification ? String(row.classification) : null, workflow: row.workflow ? String(row.workflow) : null,
      businessCount: Number(row.business_count || 0), occurrenceCount: Number(row.occurrence_count || 0), sharing: String(row.sharing),
      updatedAt: row.updated_at ? String(row.updated_at) : null,
    })),
    openIssues: issues && (!issues.coverage.available || issues.coverage.truncated) ? null : {
      open: issueRows.filter((row) => row.status === "open").length,
      investigating: issueRows.filter((row) => row.status === "investigating").length,
      modules: issueModules,
    },
    appVersions: !versions.coverage.available || versions.coverage.truncated
      ? null : Array.from(versionCounts.entries()).map(([version, events]) => ({ version, events })),
  };
}

export type AssessResult =
  | { ok: true; inserted: boolean; assessment: Record<string, unknown> }
  | { ok: false; status: number; error: string };

/** Derive an assessment from authoritative records and store it. The business id always comes from the subject row. */
export async function assessSubject(input: { subjectKind: unknown; subjectId: unknown }, db: Db | null = admin()): Promise<AssessResult> {
  if (!db) return { ok: false, status: 503, error: "Assessments are unavailable." };
  if (typeof input.subjectId !== "string" || !isUuid(input.subjectId)) return { ok: false, status: 400, error: "Unknown subject." };
  const id = input.subjectId;
  let built;
  if (input.subjectKind === "proposal") {
    const { data: proposal, error } = await db.from("intelligence_proposals")
      .select("id, business_id, capability, status, rules, operation_id, record_id, created_at").eq("id", id).maybeSingle();
    if (error || !proposal) return { ok: false, status: 404, error: "Unknown subject." };
    const nodeId = nodeForProposalCapability(String(proposal.capability));
    if (!nodeId) return { ok: false, status: 422, error: "This capability is not on the graph." };
    const key = auditKey({ capability: String(proposal.capability), id: String(proposal.id), operation_id: proposal.operation_id ? String(proposal.operation_id) : null });
    const audit = key ? await db.from("intelligence_audit").select("operation_id").eq("operation_id", key).eq("business_id", proposal.business_id).maybeSingle() : { data: null, error: null };
    if (audit.error) return { ok: false, status: 503, error: "Audit records are unavailable." };
    let domainEvent: boolean | null = null;
    if (proposal.capability === "production.due_date" && proposal.operation_id && proposal.record_id) {
      const event = await db.from("production_job_events").select("id").eq("id", proposal.operation_id).eq("production_job_id", proposal.record_id).maybeSingle();
      if (event.error) return { ok: false, status: 503, error: "Production records are unavailable." };
      domainEvent = Boolean(event.data);
    }
    built = buildAssessmentRow(assessProposal({
      id: String(proposal.id), businessId: String(proposal.business_id), capability: String(proposal.capability), status: String(proposal.status),
      rules: String(proposal.rules), operationId: proposal.operation_id ? String(proposal.operation_id) : null, createdAt: String(proposal.created_at),
    }, nodeId, audit.data ? { operationId: String(audit.data.operation_id) } : null, domainEvent));
  } else if (input.subjectKind === "insight") {
    const { data: insight, error } = await db.from("intelligence_insights")
      .select("id, business_id, rule, rule_version, occurrence, status").eq("id", id).maybeSingle();
    if (error || !insight) return { ok: false, status: 404, error: "Unknown subject." };
    const nodeId = nodeForInsightRule(String(insight.rule));
    if (!nodeId) return { ok: false, status: 422, error: "This rule is not on the graph." };
    const decisions = await readRows<{ metadata: Record<string, unknown> | null }>(db, "ops_events", "id, metadata",
      query => query.eq("business_id", insight.business_id).eq("name", ENGAGEMENT_EVENTS.decided).eq("entity_id", id), { rowLimit: 200 });
    if (!decisions.coverage.available || decisions.coverage.truncated) {
      return { ok: false, status: 503, error: "Decision evidence is incomplete." };
    }
    const seen = new Set(decisions.rows
      .filter((row) => Number(row.metadata?.occurrence) === Number(insight.occurrence))
      .map((row) => String(row.metadata?.decision || "")));
    // Several people can disagree. Only a single recorded decision is attributed to the occurrence.
    const decision = seen.size === 1 ? (Array.from(seen)[0] as Decision) : null;
    built = buildAssessmentRow(assessInsight({
      id: String(insight.id), businessId: String(insight.business_id), rule: String(insight.rule), ruleVersion: String(insight.rule_version),
      occurrence: Number(insight.occurrence), status: String(insight.status),
    }, nodeId, decision));
  } else {
    return { ok: false, status: 400, error: "Unknown subject." };
  }
  if (!built.ok) return { ok: false, status: 422, error: built.error };
  const inserted = await db.from("living_map_outcome_assessments").insert(built.row).select("id, assessed_at").maybeSingle();
  if (inserted.error && inserted.error.code !== "23505") return { ok: false, status: 503, error: "The assessment could not be stored." };
  return { ok: true, inserted: !inserted.error, assessment: { ...built.row, id: inserted.data?.id ?? null } };
}

export async function recentAssessments(nodeId: string, db: Db | null = admin()) {
  if (!db || !getNode(nodeId)) return null;
  const { data, error } = await db.from("living_map_outcome_assessments")
    .select("id, node_id, subject_kind, subject_id, subject_occurrence, subject_version, operation_id, decision, execution_evidence, outcome, outcome_evidence, causal_status, evidence, limitations, method_version, contract_version, assessed_at")
    .eq("node_id", nodeId).order("assessed_at", { ascending: false }).order("id", { ascending: false }).limit(100);
  return error ? null : data;
}
