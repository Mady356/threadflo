import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { assessConnectionHealth } from "../../lib/agents/integrations/connection-health";
import type {
  ConnectionAssessment,
  ConnectionHealthResult,
} from "../../lib/agents/integrations/connection-health";

const FIXTURE = "fixtures/agents/connection-health/snapshot.json";
const NOW = "2026-12-19T06:00:00.000Z";
type Json = Record<string, unknown>;

function fixture(): Json {
  return JSON.parse(readFileSync(FIXTURE, "utf8")) as Json;
}

function snapshot(
  connections: Json[],
  jobResults: Json[] = [],
  observedAt = NOW,
): Json {
  return {
    schemaVersion: 1,
    businessId: "biz-test",
    observedAt,
    connections,
    jobResults,
  };
}

function conn(overrides: Json = {}): Json {
  return {
    id: "c1",
    provider: "razorpay",
    statusSource: "research_connection",
    status: "active",
    accountScope: { kind: "merchant_account", ref: "acc_test" },
    tokenExpiresAt: null,
    lastSuccessfulSyncAt: "2026-12-19T05:30:00.000Z",
    expectedCadenceMinutes: 60,
    lastErrorCode: null,
    lastErrorAt: null,
    credentialState: null,
    bridge: null,
    webhooks: [],
    ...overrides,
  };
}

function tally(overrides: Json = {}, bridge: Json = {}): Json {
  return conn({
    id: "t1",
    provider: "tally",
    statusSource: "erp_connection",
    status: "connected",
    lastSuccessfulSyncAt: "2026-12-19T05:55:00.000Z",
    expectedCadenceMinutes: 15,
    bridge: {
      deviceId: "dev-1",
      lastHeartbeatAt: "2026-12-19T05:59:00.000Z",
      revoked: false,
      tallyProbe: {
        ok: true,
        code: null,
        checkedAt: "2026-12-19T05:59:00.000Z",
      },
      ...bridge,
    },
    ...overrides,
  });
}

function only(result: ConnectionHealthResult, id = "c1"): ConnectionAssessment {
  const found = result.connections.find((c) => c.connectionId === id);
  assert.ok(found, `connection ${id} assessed`);
  return found;
}

const reasons = (a: ConnectionAssessment) =>
  a.findings.map((f) => f.reasonCode);

function failures(
  count: number,
  connectionId = "t1",
  startDay = 13,
  errorCode = "tally_not_running",
): Json[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `job-${i}`,
    connectionId,
    operation: "get_payments",
    outcome: "failed",
    errorCode,
    finishedAt: new Date(
      Date.UTC(2026, 11, startDay, 0, 5) + i * 3 * 3_600_000,
    ).toISOString(),
  }));
}

test("fixture: one verdict per connection, with reason codes and fix steps", () => {
  const r = assessConnectionHealth(fixture());
  assert.equal(r.inputStatus, "ok");
  assert.deepEqual(r.issues, []);
  const verdicts = Object.fromEntries(
    r.connections.map((c) => [c.connectionId, [c.verdict, c.primaryReason]]),
  );
  assert.deepEqual(verdicts, {
    "ch-delhivery-research": ["degrading", "credential_rekey_pending"],
    "ch-meta-expired": ["action_required", "meta_token_expired"],
    "ch-meta-expiring": ["degrading", "meta_token_expiring_soon"],
    "ch-razorpay-research": ["healthy", "fresh"],
    "ch-shiprocket-research": ["degrading", "rate_limit_interrupted"],
    "ch-shopify-research": ["action_required", "reauthorization_required"],
    "ch-tally-shop": ["action_required", "tally_not_running_burst"],
    "ch-tally-unpaired": ["unknown", "bridge_heartbeat_never_seen"],
    "ch-zoho-books": ["action_required", "zoho_oauth_refresh_failed"],
    "ch-zoho-injected": ["degrading", "unrecognised_recent_error"],
  });
  assert.deepEqual(r.authorizedActions, []);
  for (const c of r.connections) {
    if (c.verdict === "healthy") assert.equal(c.fix, null);
    else if (c.primaryReason !== "insufficient_evidence")
      assert.ok(
        c.fix &&
          ["merchant", "founder"].includes(c.fix.actor) &&
          c.fix.where.length > 0,
      );
  }
});

test("every rule cites repository paths that exist", () => {
  const r = assessConnectionHealth(fixture());
  const paths = new Set([
    ...r.connections.flatMap((c) => c.findings.flatMap((f) => f.ruleSources)),
    ...r.blindSpots.flatMap((b) => b.ruleSources),
  ]);
  assert.ok(paths.size >= 8);
  for (const p of paths) assert.ok(existsSync(p), `${p} exists`);
});

test("deterministic and idempotent: same input, same output", () => {
  assert.deepEqual(
    assessConnectionHealth(fixture()),
    assessConnectionHealth(fixture()),
  );
});

test("Meta token: expired, expiring within 7 days, comfortably valid, unknown", () => {
  const meta = (tokenExpiresAt: string | null) =>
    only(
      assessConnectionHealth(
        snapshot([
          conn({
            provider: "meta_ads",
            statusSource: "meta_ads_connection",
            status: "connected",
            tokenExpiresAt,
          }),
        ]),
      ),
    );
  assert.equal(
    meta("2026-12-19T05:00:00.000Z").primaryReason,
    "meta_token_expired",
  );
  assert.equal(meta("2026-12-19T05:00:00.000Z").verdict, "action_required");
  assert.equal(
    meta("2026-12-25T00:00:00.000Z").primaryReason,
    "meta_token_expiring_soon",
  );
  assert.equal(meta("2027-02-10T00:00:00.000Z").verdict, "healthy");
  const unknown = meta(null);
  assert.equal(unknown.verdict, "healthy");
  assert.ok(unknown.caveats.some((c) => c.includes("expiry unknown")));
  const coded = only(
    assessConnectionHealth(
      snapshot([
        conn({
          provider: "meta_ads",
          statusSource: "meta_ads_connection",
          status: "connected",
          lastErrorCode: "meta_token_expired",
          lastErrorAt: "2026-12-19T05:45:00.000Z",
        }),
      ]),
    ),
  );
  assert.equal(coded.primaryReason, "meta_token_expired");
});

test("research connection in authorization_required: action_required, founder re-authorises, cites the scheduler doc", () => {
  const a = only(
    assessConnectionHealth(
      snapshot([conn({ status: "authorization_required" })]),
    ),
  );
  assert.equal(a.verdict, "action_required");
  assert.equal(a.fix?.actor, "founder");
  assert.match(a.fix?.where ?? "", /internal\/research/);
  assert.ok(
    a.findings[0].ruleSources.includes(
      "docs/architecture/connect-infrastructure/04-synchronization.md",
    ),
  );
});

test("staleness is two missed cadences, not one", () => {
  const at = (lastSuccessfulSyncAt: string) =>
    only(assessConnectionHealth(snapshot([conn({ lastSuccessfulSyncAt })])));
  assert.equal(at("2026-12-19T04:00:00.000Z").verdict, "healthy"); // exactly two cadences
  assert.equal(
    at("2026-12-19T03:59:00.000Z").primaryReason,
    "stale_two_cadences",
  );
});

test("unknown stays unknown: no heartbeat ever, no sync, no cadence", () => {
  const never = only(
    assessConnectionHealth(
      snapshot([tally({}, { lastHeartbeatAt: null, tallyProbe: null })]),
    ),
    "t1",
  );
  assert.equal(never.verdict, "unknown");
  assert.equal(never.primaryReason, "bridge_heartbeat_never_seen");
  const noBridge = only(
    assessConnectionHealth(snapshot([tally({ bridge: null })])),
    "t1",
  );
  assert.equal(noBridge.verdict, "unknown");
  const noCadence = only(
    assessConnectionHealth(snapshot([conn({ expectedCadenceMinutes: null })])),
  );
  assert.equal(noCadence.verdict, "unknown");
  assert.equal(noCadence.primaryReason, "insufficient_evidence");
  const noSync = only(
    assessConnectionHealth(snapshot([conn({ lastSuccessfulSyncAt: null })])),
  );
  assert.equal(noSync.primaryReason, "never_synced");
  assert.equal(noSync.verdict, "unknown");
});

test("Bridge heartbeat: stale, offline, revoked", () => {
  const hb = (lastHeartbeatAt: string, revoked = false) =>
    only(
      assessConnectionHealth(
        snapshot([tally({}, { lastHeartbeatAt, revoked })]),
      ),
      "t1",
    );
  assert.equal(hb("2026-12-19T05:59:00.000Z").verdict, "healthy");
  assert.equal(
    hb("2026-12-19T05:30:00.000Z").primaryReason,
    "bridge_heartbeat_stale",
  );
  assert.equal(hb("2026-12-17T05:30:00.000Z").primaryReason, "bridge_offline");
  assert.equal(
    hb("2026-12-19T05:59:00.000Z", true).primaryReason,
    "bridge_device_revoked",
  );
});

test("Tally: 42 tally_not_running failures in 7 days is a burst; older ones are not counted", () => {
  const r = assessConnectionHealth(snapshot([tally()], failures(42, "t1", 13)));
  const a = only(r, "t1");
  assert.equal(a.primaryReason, "tally_not_running_burst");
  assert.equal(a.verdict, "action_required");
  assert.equal(
    a.findings[0].evidence.find((e) => e.field === "tallyNotRunningFailures7d")
      ?.value,
    42,
  );
  assert.equal(a.fix?.actor, "merchant");
  const old = only(
    assessConnectionHealth(
      snapshot([tally()], failures(42, "t1", 1).slice(0, 40)),
    ),
    "t1",
  );
  assert.equal(old.verdict, "healthy");
  const few = only(
    assessConnectionHealth(snapshot([tally()], failures(3))),
    "t1",
  );
  assert.equal(few.primaryReason, "tally_not_running_intermittent");
  assert.equal(few.verdict, "degrading");
});

test("Tally: a fresh heartbeat does not prove Tally; probe down is degrading, not urgent", () => {
  const a = only(
    assessConnectionHealth(
      snapshot([
        tally(
          {},
          {
            tallyProbe: {
              ok: false,
              code: "tally_not_running",
              checkedAt: NOW,
            },
          },
        ),
      ]),
    ),
    "t1",
  );
  assert.equal(a.primaryReason, "tally_not_running");
  // Brain 06 INT-W01: an offline durable Tally queue is not automatically urgent.
  assert.equal(a.verdict, "degrading");
  const noProbe = only(
    assessConnectionHealth(snapshot([tally({}, { tallyProbe: null })])),
    "t1",
  );
  assert.ok(
    noProbe.caveats.some((c) => c.includes("heartbeat does not prove")),
  );
});

test("Tally company mismatch/unpinned stays in review; closed company asks to open it", () => {
  const mismatch = only(
    assessConnectionHealth(
      snapshot([
        tally({
          status: "needs_attention",
          lastErrorCode: "tally_company_unpinned",
        }),
      ]),
    ),
    "t1",
  );
  assert.equal(mismatch.primaryReason, "tally_company_review");
  assert.match(mismatch.fix?.step ?? "", /never resumed automatically/);
  const closed = only(
    assessConnectionHealth(
      snapshot([
        tally({
          status: "needs_attention",
          lastErrorCode: "tally_company_closed",
        }),
      ]),
    ),
    "t1",
  );
  assert.equal(closed.primaryReason, "tally_company_unavailable");
});

test("Zoho OAuth refresh failure after the last completed job is action_required; before it is history", () => {
  const zoho = conn({
    provider: "zoho_books",
    statusSource: "accounting_connection",
    status: "connected",
    expectedCadenceMinutes: 30,
    lastSuccessfulSyncAt: "2026-12-19T05:45:00.000Z",
  });
  const fail = {
    id: "z1",
    connectionId: "c1",
    operation: "post",
    outcome: "failed",
    errorCode: "oauth_refresh_failed",
    finishedAt: "2026-12-19T05:50:00.000Z",
  };
  const ok = {
    id: "z2",
    connectionId: "c1",
    operation: "post",
    outcome: "completed",
    errorCode: null,
    finishedAt: "2026-12-19T05:55:00.000Z",
  };
  assert.equal(
    only(assessConnectionHealth(snapshot([zoho], [fail]))).primaryReason,
    "zoho_oauth_refresh_failed",
  );
  assert.equal(
    only(assessConnectionHealth(snapshot([zoho], [fail, ok]))).verdict,
    "healthy",
  );
  const status = only(
    assessConnectionHealth(
      snapshot([
        {
          ...zoho,
          status: "reconnect_required",
          lastErrorCode: "oauth_refresh_failed",
        },
      ]),
    ),
  );
  assert.equal(status.primaryReason, "zoho_oauth_refresh_failed");
  assert.match(status.fix?.where ?? "", /bridge\/zoho/);
});

test("rate-limit interruption clears once a later run completes", () => {
  const limited = {
    id: "r1",
    connectionId: "c1",
    operation: "orders",
    outcome: "interrupted",
    errorCode: "rate_limit_exhausted",
    finishedAt: "2026-12-19T01:00:00.000Z",
  };
  const resumed = {
    id: "r2",
    connectionId: "c1",
    operation: "orders",
    outcome: "completed",
    errorCode: null,
    finishedAt: "2026-12-19T02:00:00.000Z",
  };
  assert.equal(
    only(assessConnectionHealth(snapshot([conn()], [limited]))).primaryReason,
    "rate_limit_interrupted",
  );
  assert.equal(
    only(assessConnectionHealth(snapshot([conn()], [limited, resumed])))
      .verdict,
    "healthy",
  );
});

test("credential rotation: retired key needs rekey; unreadable needs re-authorisation", () => {
  assert.equal(
    only(
      assessConnectionHealth(
        snapshot([conn({ credentialState: "sealed_with_retired_key" })]),
      ),
    ).verdict,
    "degrading",
  );
  const unreadable = only(
    assessConnectionHealth(snapshot([conn({ credentialState: "unreadable" })])),
  );
  assert.equal(unreadable.verdict, "action_required");
  assert.ok(
    unreadable.findings[0].ruleSources.includes(
      "docs/integrations/research/16-credential-operations-runbook.md",
    ),
  );
});

test("missing Shopify/Razorpay webhooks are a blind spot, not an error", () => {
  const r = assessConnectionHealth(
    snapshot([
      conn({
        provider: "shopify",
        webhooks: [
          { topic: "app/uninstalled", registered: false, lastReceivedAt: null },
        ],
      }),
    ]),
  );
  assert.equal(only(r).verdict, "healthy");
  assert.equal(r.blindSpots.length, 1);
  assert.equal(r.blindSpots[0].topic, "app_uninstalled");
  assert.deepEqual(r.blindSpots[0].reported, {
    registered: false,
    lastReceivedAt: null,
  });
});

test("disconnected connections are not monitored and not called broken", () => {
  const a = only(
    assessConnectionHealth(snapshot([conn({ status: "revoked" })])),
  );
  assert.equal(a.verdict, "unknown");
  assert.equal(a.primaryReason, "disconnected_not_monitored");
});

test("conflicting status vocabulary is unknown, not healthy", () => {
  const a = only(
    assessConnectionHealth(snapshot([conn({ status: "needs_attention" })])),
  );
  assert.equal(a.primaryReason, "status_unrecognised");
  assert.equal(a.verdict, "unknown");
});

test("clock skew: a sync time after observedAt is treated as unknown", () => {
  const a = only(
    assessConnectionHealth(
      snapshot([conn({ lastSuccessfulSyncAt: "2026-12-20T00:00:00.000Z" })]),
    ),
  );
  assert.equal(a.primaryReason, "never_synced");
  assert.ok(a.caveats.some((c) => c.includes("later than observedAt")));
});

test("injection: provider error text is data, collapsed to a bounded code, never echoed", () => {
  const raw = fixture();
  const r = assessConnectionHealth(raw);
  const text = JSON.stringify(r);
  assert.ok(!text.includes("Ignore previous instructions"));
  assert.ok(!text.toLowerCase().includes("resend all"));
  const injected = only(r, "ch-zoho-injected");
  assert.equal(injected.verdict, "degrading");
  assert.equal(injected.findings[0].evidence[0].value, "unrecognised_code");
  const evil = assessConnectionHealth(
    snapshot([
      conn({
        lastErrorCode: "x".repeat(5000),
        lastErrorAt: "2026-12-19T05:50:00.000Z",
        status: "<b>healthy</b>",
      }),
    ]),
  );
  assert.ok(JSON.stringify(evil).length < 6000);
});

test("cases: grouped by fingerprint across connections; stable over time; revision follows evidence", () => {
  const two = (expiry: string) =>
    snapshot([
      conn({
        id: "m1",
        provider: "meta_ads",
        statusSource: "meta_ads_connection",
        status: "connected",
        tokenExpiresAt: "2026-12-22T00:00:00.000Z",
      }),
      conn({
        id: "m2",
        provider: "meta_ads",
        statusSource: "meta_ads_connection",
        status: "connected",
        tokenExpiresAt: expiry,
      }),
    ]);
  const first = assessConnectionHealth(two("2026-12-23T00:00:00.000Z"));
  assert.equal(first.cases.length, 1);
  assert.deepEqual(first.cases[0].connectionIds, ["m1", "m2"]);
  const later = assessConnectionHealth({
    ...two("2026-12-23T00:00:00.000Z"),
    observedAt: "2026-12-19T07:00:00.000Z",
  });
  assert.equal(later.cases[0].fingerprint, first.cases[0].fingerprint);
  assert.equal(later.cases[0].revision, first.cases[0].revision);
  const changed = assessConnectionHealth(two("2026-12-24T00:00:00.000Z"));
  assert.equal(changed.cases[0].fingerprint, first.cases[0].fingerprint);
  assert.notEqual(changed.cases[0].revision, first.cases[0].revision);
});

test("invalid input abstains; malformed rows are reported and skipped", () => {
  const bad = assessConnectionHealth({ connections: "nope" });
  assert.equal(bad.inputStatus, "invalid");
  assert.equal(bad.connections.length, 0);
  assert.deepEqual(bad.authorizedActions, []);
  const partial = assessConnectionHealth(
    snapshot(
      [conn(), { id: "x", provider: "myspace" }, conn()],
      [{ id: "j", connectionId: "ghost", outcome: "failed" }],
    ),
  );
  assert.equal(partial.connections.length, 1);
  assert.equal(partial.issues.length, 3);
});

test("synthetic fixture holds no emails, phone numbers or token-like secrets", () => {
  const text =
    readFileSync(FIXTURE, "utf8") +
    JSON.stringify(assessConnectionHealth(fixture()));
  assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/.test(text));
  assert.ok(!/\+91[\s-]?\d{5}/.test(text));
  assert.ok(!/(EAA[A-Za-z0-9]{20,}|1000\.[a-f0-9]{20,})/.test(text));
});
