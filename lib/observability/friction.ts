export type FrictionEvent = {
  name: string;
  workflow: string;
  status: "started" | "success" | "failure" | "recovered";
  businessId: string;
  operationId?: string | null;
  correlationId?: string | null;
  occurredAt: string;
};

export type FrictionSignal = {
  fingerprint: string;
  workflow: string | null;
  businessCount: number;
  sharing: string;
  occurrenceCount: number;
};

export function summarizeFriction(events: FrictionEvent[], issues: { route: string | null; module: string }[], signals: FrictionSignal[]) {
  const byWorkflow = new Map<string, { failures: number; successes: number }>();
  for (const event of events) {
    const row = byWorkflow.get(event.workflow) || { failures: 0, successes: 0 };
    if (event.status === "failure") row.failures += 1;
    if (event.status === "success") row.successes += 1;
    byWorkflow.set(event.workflow, row);
  }
  const failureRateByWorkflow = Array.from(byWorkflow.entries()).map(([workflow, counts]) => {
    const terminal = counts.failures + counts.successes;
    return { workflow, ...counts, failureRate: terminal ? counts.failures / terminal : null };
  }).sort((a, b) => (b.failureRate ?? -1) - (a.failureRate ?? -1));

  const attempts = new Map<string, { operationId: string; failures: number; recovered: boolean }>();
  for (const event of events) {
    if (!event.operationId) continue;
    const key = `${event.businessId}:${event.operationId}`;
    const row = attempts.get(key) || { operationId: event.operationId, failures: 0, recovered: false };
    if (event.status === "failure") row.failures += 1;
    if (event.status === "success" || event.status === "recovered") row.recovered = true;
    attempts.set(key, row);
  }
  const repeatedAttempts = Array.from(attempts.values())
    .filter((row) => row.failures >= 2 || (row.failures >= 1 && row.recovered));

  const started = new Set<string>();
  const finished = new Set<string>();
  for (const event of events) {
    if (!event.operationId) continue;
    const key = `${event.businessId}:${event.operationId}`;
    if (event.name === "invoice.upload_started" || event.name === "invoice.processing_started") started.add(key);
    if (event.name === "invoice.upload_completed" || event.name === "invoice.processing_completed") finished.add(key);
  }
  const invoiceAbandonment = Array.from(started).filter((id) => !finished.has(id)).map((id) => id.split(":").slice(1).join(":"));

  const successCorrelations = new Set<string>();
  for (const event of events) {
    if (event.status === "success" && event.correlationId) successCorrelations.add(`${event.businessId}:${event.correlationId}`);
  }
  const committedThenIntegrationFailed = events.flatMap((event) => (
    event.name === "system.integration_failed" && event.correlationId && successCorrelations.has(`${event.businessId}:${event.correlationId}`) ? [event.correlationId] : []
  ));

  const routes = new Map<string, number>();
  for (const issue of issues) {
    const key = issue.route || issue.module;
    routes.set(key, (routes.get(key) || 0) + 1);
  }

  const durations: number[] = [];
  const byCorrelation = new Map<string, FrictionEvent[]>();
  for (const event of events) {
    if (!event.correlationId) continue;
    const list = byCorrelation.get(event.correlationId) || [];
    list.push(event);
    byCorrelation.set(event.correlationId, list);
  }
  for (const list of Array.from(byCorrelation.values())) {
    const start = list.filter((event) => event.status === "started").map((event) => Date.parse(event.occurredAt)).filter((value) => Number.isFinite(value));
    const done = list.filter((event) => event.status === "success").map((event) => Date.parse(event.occurredAt)).filter((value) => Number.isFinite(value));
    if (!start.length || !done.length) continue;
    const delta = Math.min(...done) - Math.min(...start);
    if (delta >= 0) durations.push(delta);
  }
  durations.sort((a, b) => a - b);
  const medianStepMs = durations.length ? durations[Math.floor(durations.length / 2)] : null;

  return {
    failureRateByWorkflow,
    repeatedAttempts,
    invoiceAbandonment,
    committedThenIntegrationFailed,
    issueRoutes: Array.from(routes.entries()).map(([route, reports]) => ({ route, reports })).sort((a, b) => b.reports - a.reports),
    sharedFingerprints: signals.filter((signal) => signal.businessCount >= 2 || signal.sharing !== "individual"),
    medianStepMs,
    sampleSize: events.length,
  };
}
