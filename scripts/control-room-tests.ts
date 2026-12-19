import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { GET } from "../app/api/internal/living-map/control-room/route";
import { controlRoomRequest, loadControlRoom } from "../lib/living-map/control-room";
import { readControlRoomSources } from "../lib/living-map/control-room-sources";
import { ENGINEERING_RELEASE_EVIDENCE } from "../lib/living-map/engineering-registry";
import { DEFAULT_MIN_SAMPLE, windowFor } from "../lib/living-map/metrics";

const uuid = "00000000-0000-4000-8000-000000000001";
const observedAt = windowFor(7);
const now = () => Date.parse(observedAt.to);
const shortlyBefore = (milliseconds: number) => new Date(now() - milliseconds).toISOString();
const request = (query = "") => new Request("http://localhost/api/internal/living-map/control-room" + query);
const operator = async () => ({ id: uuid });
const fixturePrivacyMarker = "fixture-private-merchant-record";
const fingerprint = "0123456789abcdefabcd";

type Read = { table: string; method: string; query: URLSearchParams; count: boolean };
type GatewayOptions = {
  activeIncidents?: number;
  integrationFailures?: number;
  signalCount?: number | null;
  signalRows?: Record<string, unknown>[];
  heartbeatAt?: string | null;
  eventCount?: number;
  eventResponseLimit?: number;
  failed?: (read: Read) => boolean;
};

function gateway(options: GatewayOptions = {}) {
  const reads: Read[] = [];
  const fixtureErrors: unknown[] = [];
  async function respond(input: RequestInfo | URL, init?: RequestInit) {
    const url = new URL(String(input));
    const read: Read = {
      table: url.pathname.split("/").at(-1)!,
      method: init?.method ?? "GET",
      query: url.searchParams,
      count: new Headers(init?.headers).get("Prefer")?.includes("count=exact") ?? false,
    };
    reads.push(read);
    assert.equal(url.origin, "https://synthetic.invalid");
    assert(["GET", "HEAD"].includes(read.method));
    assert.equal(read.query.has("business_id"), false, "Global fixture cannot accept a tenant filter");
    if (options.failed?.(read)) return new Response(null, { status: 503 });

    const exactCount = (count: number) => {
      assert.equal(read.method, "HEAD");
      assert.equal(read.count, true);
      return new Response(null, { headers: { "content-range": "*/" + count } });
    };
    const data = (rows: Record<string, unknown>[], count: number | null = null) => {
      assert.equal(read.method, "GET");
      const range = rows.length ? "0-" + (rows.length - 1) : "*";
      return Response.json(rows, { headers: { "content-range": range + "/" + (count ?? "*") } });
    };

    const columns = read.query.get("select");
    switch (read.table) {
      case "support_issues":
        assert.equal(columns, "id");
        assert.equal(read.query.get("status"), "in.(open,investigating)");
        return exactCount(options.activeIncidents ?? 0);
      case "ops_issue_signals": {
        assert.equal(columns, "fingerprint,workflow,classification,occurrence_count,updated_at");
        assert.equal(read.count, true);
        assert.equal(read.query.get("limit"), "20");
        const rows = options.signalRows ?? [];
        return data(rows, options.signalCount === undefined ? rows.length : options.signalCount);
      }
      case "product_worker_heartbeats":
        assert.equal(columns, "last_seen");
        assert.equal(read.query.get("limit"), "1");
        return data(options.heartbeatAt ? [{ last_seen: options.heartbeatAt, capabilities: [fixturePrivacyMarker] }] : []);
      case "ops_events":
        if (read.query.get("name") === "eq.system.integration_failed") {
          assert.equal(columns, "id");
          return exactCount(options.integrationFailures ?? 0);
        }
        assert(read.query.get("name")?.startsWith("in."));
        assert(read.count);
        assert.equal(columns, "id,name,business_id,occurred_at");
        assert.equal(read.query.get("occurred_at"), `gte.${observedAt.from}`);
        assert.deepEqual(read.query.getAll("occurred_at"), [`gte.${observedAt.from}`, `lte.${observedAt.to}`]);
        assert.equal(read.query.get("limit"), "500");
        return data(Array.from({ length: Math.min(options.eventCount ?? 0, options.eventResponseLimit ?? 500) }, (_, index) => ({
          id: "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
          name: "purchase.created", business_id: uuid, occurred_at: shortlyBefore(10_000),
        })), options.eventCount ?? 0);
      default:
        throw new Error("Unexpected fixture read for " + read.table);
    }
  }
  const db = createClient("https://synthetic.invalid", "isolated-fixture-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input, init) => respond(input, init).catch(error => {
      fixtureErrors.push(error);
      throw error;
    }) },
  });
  return {
    reads,
    async observe() {
      const result = await readControlRoomSources(observedAt, db);
      assert.deepEqual(fixtureErrors, []);
      assert.equal(reads.length, 5, "bounded dashboard reads never paginate or retry");
      return result;
    },
  };
}

async function access() {
  let loads = 0;
  const load = async (days: unknown) => {
    loads += 1;
    return loadControlRoom(days, { now, readLive: window => readControlRoomSources(window, null) });
  };
  const options = { load, resolveOperator: operator };
  const unauthorized = [
    await GET(request("?businessId=invalid")),
    await controlRoomRequest(request("?businessId=invalid"), { load, resolveOperator: async () => null }),
    await controlRoomRequest(request(), { load, resolveOperator: async () => { throw new Error(fixturePrivacyMarker); } }),
  ];
  for (const response of unauthorized) {
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { error: "Not found" });
  }

  for (const query of ["?businessId=", "?businessId=malformed", "?businessId=" + uuid,
    "?businessId=" + uuid + "&businessId=" + uuid, "?business_id=" + uuid, "?days=7&days=90"]) {
    const response = await controlRoomRequest(request(query), options);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal(loads, 0, "Operator authorization and parameter validation precede every read");

  const response = await controlRoomRequest(request("?days=900"), options);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { runtime } = await response.json();
  assert.equal(runtime.scope, "global_operator");
  assert.equal(runtime.window.days, 90);
  assert.equal(loads, 1);
  console.log("PASS authorization precedes read and scope validation; invalid, duplicate and tenant parameters are rejected");
}

async function liveSources() {
  const goodSignal = {
    fingerprint, workflow: "invoice", classification: "timeout", occurrence_count: 4,
    updated_at: shortlyBefore(3_000), sanitized_message: fixturePrivacyMarker, business_id: uuid,
  };
  const zero = gateway();
  const empty = await zero.observe();
  assert.deepEqual(empty.activeIncidents.value, { total: 0, statuses: ["open", "investigating"] });
  assert.equal(empty.activeIncidents.state, "available");
  assert.deepEqual(empty.failureSignals.value?.preview, []);
  assert.equal(empty.failureSignals.value?.matchingSignals, 0);
  assert.equal(empty.failureSignals.state, "available");
  assert.equal(empty.workers.productCaptureHeartbeat.state, "insufficient");
  assert.equal(empty.workers.queueAndExecutionHealth.state, "unavailable");
  assert.equal(empty.integrations.failureObservations.value?.recordedFailures, 0);
  assert.equal(empty.integrations.providerHealth.state, "unavailable");
  assert.equal(empty.metrics.state, "insufficient");
  assert(empty.metrics.value?.results.every(metric => metric.value === null));
  assert.equal(zero.reads.filter(read => read.table === "support_issues").length, 1);

  const populated = gateway({
    activeIncidents: 2,
    integrationFailures: 4,
    signalRows: [goodSignal],
    heartbeatAt: shortlyBefore(10_000),
    eventCount: DEFAULT_MIN_SAMPLE,
  });
  const available = await populated.observe();
  assert.equal(available.activeIncidents.value?.total, 2);
  assert.deepEqual(available.failureSignals.value?.preview, [{
    fingerprint, workflow: "invoice", classification: "timeout", totalRecordedOccurrences: 4,
    lastObservedAt: shortlyBefore(3_000),
  }]);
  assert.equal(available.failureSignals.value?.matchingSignals, 1);
  assert.equal(available.workers.productCaptureHeartbeat.value?.ageMs, 10_000);
  assert.equal(available.workers.productCaptureHeartbeat.state, "available");
  assert.equal(available.integrations.failureObservations.value?.eventName, "system.integration_failed");
  assert.equal(available.integrations.failureObservations.value?.recordedFailures, 4);
  assert.equal(available.integrations.providerHealth.state, "unavailable");
  assert(available.metrics.value?.results.some(metric => metric.value === 0 && metric.denominator === DEFAULT_MIN_SAMPLE));
  assert(!JSON.stringify(available).includes(fixturePrivacyMarker));
  assert(!JSON.stringify(available).includes(uuid));

  const degraded = gateway({
    failed: read => read.table === "support_issues",
    signalCount: 21,
    signalRows: [
      { ...goodSignal, workflow: fixturePrivacyMarker, classification: fixturePrivacyMarker },
      { ...goodSignal, fingerprint: fixturePrivacyMarker },
    ],
    heartbeatAt: shortlyBefore(90_000),
    eventCount: 501,
  });
  const partial = await degraded.observe();
  assert.equal(partial.activeIncidents.state, "unavailable");
  assert.equal(partial.activeIncidents.value, null);
  assert.equal(partial.failureSignals.state, "insufficient");
  assert.equal(partial.failureSignals.value?.matchingSignals, 21);
  assert.equal(partial.failureSignals.value?.preview.length, 1);
  assert.equal(partial.failureSignals.value?.preview[0]?.workflow, "other");
  assert.equal(partial.failureSignals.value?.preview[0]?.classification, "other");
  assert.equal(partial.workers.productCaptureHeartbeat.state, "stale");
  assert.equal(partial.metrics.state, "insufficient");
  assert(partial.metrics.value?.inputs.some(source => source.truncated && source.reason === "row_limit_reached" && source.recordsRead === 500));
  assert(partial.metrics.value?.results.every(metric => metric.value === null));
  assert(!JSON.stringify(partial).includes(fixturePrivacyMarker));

  const clipped = await gateway({ eventCount: DEFAULT_MIN_SAMPLE + 1, eventResponseLimit: DEFAULT_MIN_SAMPLE }).observe();
  assert(clipped.metrics.value?.inputs.some(source => source.truncated && source.reason === "incomplete_pages"));
  assert(clipped.metrics.value?.results.every(metric => metric.value === null));
  assert.deepEqual(clipped.metrics.value?.window, observedAt);

  const uncounted = gateway({ signalRows: [goodSignal], signalCount: null });
  const missingCoverage = await uncounted.observe();
  assert.equal(missingCoverage.failureSignals.state, "insufficient");
  assert.equal(missingCoverage.failureSignals.value?.matchingSignals, null);

  const broken = gateway({ failed: () => true });
  const failure = await broken.observe();
  for (const source of [failure.activeIncidents, failure.failureSignals, failure.workers.productCaptureHeartbeat,
    failure.integrations.failureObservations, failure.metrics]) {
    assert.equal(source.state, "unavailable");
    assert.equal(source.value, null);
    assert.equal(source.scope, "global_operator");
    assert.equal(source.observedAt, observedAt.to);
  }
  console.log("PASS exact zero, partial and uncounted results, expired heartbeat, clipping, source failures, and curated payloads");
}

async function repositorySources() {
  const release = ENGINEERING_RELEASE_EVIDENCE;
  for (const [buildRevision, state] of [[release.revision, "exact_revision"], ["0".repeat(40), "history_unavailable"]] as const) {
    const { repository, runtime } = await loadControlRoom(7, {
      buildRevision, now, readLive: window => readControlRoomSources(window, null),
    });
    assert.equal(repository.scope, "bundled_repository");
    assert.equal(repository.state, "available");
    assert.equal(repository.revision, buildRevision);
    assert.equal(repository.release.sourceRevision, release.revision);
    assert.equal(repository.release.alignment, state);
    assert.equal(repository.release.state, state === "exact_revision" ? "available" : "insufficient");
    assert(repository.capabilities.length && repository.findings.length && repository.outstandingApprovals.length);
    assert(repository.verification.records.every(record => record.revision === buildRevision || record.freshness.state === "unavailable"));
    assert(repository.investigations.some(investigation => investigation.taskId === "ENG-001"));
    assert.equal(repository.performance.scope, "local_synthetic");
    assert(repository.performance.sourceRevision && repository.performance.profiles.some(profile => profile.workloads.length));
    assert.equal(repository.changes.state, "unavailable");
    assert.equal(runtime.scope, "global_operator");
    assert.equal(runtime.observedAt, observedAt.to);
    assert.equal(runtime.activeIncidents.reason, "source_unconfigured");
    assert.equal(runtime.metrics.state, "unavailable");
  }
  const missing = await loadControlRoom(7, {
    buildRevision: fixturePrivacyMarker, now, readLive: window => readControlRoomSources(window, null),
  });
  assert.equal(missing.repository.revision, null);
  assert.equal(missing.repository.state, "insufficient");
  assert.equal(missing.repository.verification.state, "insufficient");
  assert(!JSON.stringify(missing).includes(fixturePrivacyMarker));
  console.log("PASS provenance remains available when runtime is disabled; exact build verification requires exact revision");
}

async function main() {
  await access();
  await liveSources();
  await repositorySources();
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
