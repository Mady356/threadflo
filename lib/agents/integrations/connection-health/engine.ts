/**
 * Connection Health engine. Pure: snapshot in, assessment out.
 *
 * Read/propose only. It never reconnects, refreshes tokens, re-queues jobs or
 * edits a connection; `authorizedActions` is always empty.
 */
import {
  NO_AUTHORIZED_ACTIONS,
  boundedCode,
  boundedId,
  byKey,
  fingerprint,
  isRecord,
  isoOf,
  nonNegativeNumber,
  oneOf,
  parseInstant,
  triBoolean,
  type InputIssue,
} from "../shared";
import {
  KNOWN_ERROR_CODES,
  META_EXPIRED_CODES,
  RATE_LIMIT_CODES,
  RULES,
  SOURCES,
  TALLY_NOT_RUNNING_CODES,
  TALLY_REVIEW_CODES,
  TALLY_UNAVAILABLE_CODES,
  THRESHOLDS,
  VERDICT_RANK,
  ZOHO_AUTH_CODES,
  fixTemplate,
  locationFor,
} from "./rules";
import {
  CONNECTION_PROVIDERS,
  CREDENTIAL_STATES,
  JOB_OUTCOMES,
  STATUS_VOCABULARY,
  type BlindSpot,
  type ConnectionAssessment,
  type ConnectionHealthResult,
  type ConnectionHealthSnapshot,
  type ConnectionInput,
  type Evidence,
  type HealthCase,
  type HealthFinding,
  type HealthReasonCode,
  type HealthVerdict,
  type JobResultInput,
  type StatusSource,
} from "./types";

export const CONNECTION_HEALTH_ENGINE_VERSION = "connection-health/1";

// ---------------------------------------------------------------------------
// Parsing: anything malformed becomes null (unknown) plus an issue, never zero.
// ---------------------------------------------------------------------------

function str(value: unknown, max = 120): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max
    ? value
    : null;
}

function parseConnection(
  raw: unknown,
  index: number,
  issues: InputIssue[],
): ConnectionInput | null {
  const path = `connections[${index}]`;
  if (!isRecord(raw))
    return (issues.push({ path, problem: "not an object" }), null);
  const id = boundedId(raw.id);
  const provider = oneOf(raw.provider, CONNECTION_PROVIDERS);
  const statusSource = oneOf(
    raw.statusSource,
    Object.keys(STATUS_VOCABULARY) as StatusSource[],
  );
  if (!id)
    return (issues.push({ path, problem: "missing or invalid id" }), null);
  if (!provider)
    return (issues.push({ path, problem: "unknown provider" }), null);
  if (!statusSource)
    return (issues.push({ path, problem: "unknown statusSource" }), null);
  const scope = isRecord(raw.accountScope) ? raw.accountScope : {};
  const bridge = isRecord(raw.bridge) ? raw.bridge : null;
  const probe =
    bridge && isRecord(bridge.tallyProbe) ? bridge.tallyProbe : null;
  return {
    id,
    provider,
    statusSource,
    status: boundedCode(raw.status),
    accountScope: { kind: boundedCode(scope.kind), ref: boundedId(scope.ref) },
    tokenExpiresAt: str(raw.tokenExpiresAt, 40),
    lastSuccessfulSyncAt: str(raw.lastSuccessfulSyncAt, 40),
    expectedCadenceMinutes: nonNegativeNumber(raw.expectedCadenceMinutes),
    lastErrorCode: boundedCode(raw.lastErrorCode),
    lastErrorAt: str(raw.lastErrorAt, 40),
    credentialState: oneOf(raw.credentialState, CREDENTIAL_STATES),
    bridge: bridge
      ? {
          deviceId: boundedId(bridge.deviceId),
          lastHeartbeatAt: str(bridge.lastHeartbeatAt, 40),
          revoked: triBoolean(bridge.revoked),
          tallyProbe: probe
            ? {
                ok: triBoolean(probe.ok),
                code: boundedCode(probe.code),
                checkedAt: str(probe.checkedAt, 40),
              }
            : null,
        }
      : null,
    webhooks: Array.isArray(raw.webhooks)
      ? raw.webhooks.filter(isRecord).map((w) => ({
          topic:
            boundedCode(
              typeof w.topic === "string" ? w.topic.replace("/", "_") : w.topic,
            ) ?? "unrecognised_code",
          registered: triBoolean(w.registered),
          lastReceivedAt: str(w.lastReceivedAt, 40),
        }))
      : [],
  };
}

function parseJob(
  raw: unknown,
  index: number,
  issues: InputIssue[],
): JobResultInput | null {
  const path = `jobResults[${index}]`;
  if (!isRecord(raw))
    return (issues.push({ path, problem: "not an object" }), null);
  const id = boundedId(raw.id);
  const connectionId = boundedId(raw.connectionId);
  if (!id || !connectionId)
    return (issues.push({ path, problem: "missing id or connectionId" }), null);
  return {
    id,
    connectionId,
    operation: boundedCode(raw.operation),
    outcome: oneOf(raw.outcome, JOB_OUTCOMES),
    errorCode: boundedCode(raw.errorCode),
    finishedAt: str(raw.finishedAt, 40),
  };
}

export function parseConnectionHealthSnapshot(raw: unknown): {
  snapshot: ConnectionHealthSnapshot | null;
  issues: InputIssue[];
} {
  const issues: InputIssue[] = [];
  if (!isRecord(raw))
    return {
      snapshot: null,
      issues: [{ path: "$", problem: "snapshot is not an object" }],
    };
  if (raw.schemaVersion !== 1)
    issues.push({ path: "schemaVersion", problem: "expected 1" });
  const businessId = boundedId(raw.businessId);
  if (!businessId)
    issues.push({ path: "businessId", problem: "missing or invalid" });
  if (parseInstant(raw.observedAt) === null)
    issues.push({
      path: "observedAt",
      problem: "missing or not an ISO instant",
    });
  if (!Array.isArray(raw.connections))
    issues.push({ path: "connections", problem: "not an array" });
  if (raw.jobResults !== undefined && !Array.isArray(raw.jobResults))
    issues.push({ path: "jobResults", problem: "not an array" });
  if (issues.length > 0) return { snapshot: null, issues };
  const connections = (raw.connections as unknown[])
    .map((c, i) => parseConnection(c, i, issues))
    .filter((c): c is ConnectionInput => c !== null);
  const seen = new Set<string>();
  const unique = connections.filter((c) => {
    if (seen.has(c.id))
      return (
        issues.push({
          path: `connections.${c.id}`,
          problem: "duplicate id; first kept",
        }),
        false
      );
    seen.add(c.id);
    return true;
  });
  const jobs = ((raw.jobResults as unknown[] | undefined) ?? [])
    .map((j, i) => parseJob(j, i, issues))
    .filter((j): j is JobResultInput => j !== null);
  for (const job of jobs) {
    if (!seen.has(job.connectionId))
      issues.push({
        path: `jobResults.${job.id}`,
        problem: "connectionId not in snapshot; ignored",
      });
  }
  return {
    snapshot: {
      schemaVersion: 1,
      businessId: businessId as string,
      observedAt: isoOf(parseInstant(raw.observedAt) as number),
      connections: unique,
      jobResults: jobs.filter((j) => seen.has(j.connectionId)),
    },
    issues,
  };
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

type Draft = { reason: HealthReasonCode; evidence: Evidence[] };

/** `future` allows instants after observedAt (token expiry); event times after it are clock skew. */
type TimeReader = (
  value: string | null,
  field: string,
  future?: boolean,
) => number | null;

function field(ref: string, name: string, value: Evidence["value"]): Evidence {
  return { kind: "connection_field", ref, field: name, value };
}

function jobEvidence(job: JobResultInput): Evidence {
  return {
    kind: "job_result",
    ref: job.id,
    field: "errorCode",
    value: job.errorCode,
  };
}

function assessOne(
  c: ConnectionInput,
  jobs: JobResultInput[],
  now: number,
): {
  drafts: Draft[];
  caveats: string[];
  blindSpots: BlindSpot[];
  positive: boolean;
} {
  const caveats: string[] = [];
  const drafts: Draft[] = [];
  const add = (reason: HealthReasonCode, evidence: Evidence[]) =>
    drafts.push({ reason, evidence });

  const time: TimeReader = (value, name, future = false) => {
    if (value === null) return null;
    const ms = parseInstant(value);
    if (ms === null)
      return (
        caveats.push(`${name} is not a valid timestamp; treated as unknown`),
        null
      );
    if (!future && ms > now + THRESHOLDS.clockSkewMs)
      return (
        caveats.push(`${name} is later than observedAt; treated as unknown`),
        null
      );
    return ms;
  };

  const lastSync = time(c.lastSuccessfulSyncAt, "lastSuccessfulSyncAt");
  const lastErrorAt = time(c.lastErrorAt, "lastErrorAt");
  const errorIsRecent =
    c.lastErrorCode !== null &&
    (lastErrorAt === null
      ? lastSync === null
      : lastSync === null || lastErrorAt > lastSync);
  const timed = jobs
    .map((job) => ({
      job,
      at: time(job.finishedAt, `jobResults.${job.id}.finishedAt`),
    }))
    .filter((x): x is { job: JobResultInput; at: number } => x.at !== null)
    .sort((a, b) => b.at - a.at || (a.job.id < b.job.id ? -1 : 1));
  const lastCompletedAt =
    timed.find((x) => x.job.outcome === "completed")?.at ?? null;
  const ref = c.id;

  // 1. Status against its own vocabulary.
  const vocabulary = STATUS_VOCABULARY[c.statusSource] as readonly string[];
  if (c.status === null) caveats.push("status unknown");
  else if (!vocabulary.includes(c.status))
    add("status_unrecognised", [
      field(ref, "status", c.status),
      field(ref, "statusSource", c.statusSource),
    ]);
  else if (c.status === "disconnected" || c.status === "revoked") {
    add("disconnected_not_monitored", [field(ref, "status", c.status)]);
    return { drafts, caveats, blindSpots: [], positive: false };
  } else if (c.status === "authorization_required")
    add("reauthorization_required", [field(ref, "status", c.status)]);
  else if (c.status === "reconnect_required" || c.status === "error") {
    const zohoAuth =
      c.lastErrorCode !== null && ZOHO_AUTH_CODES.has(c.lastErrorCode);
    add(
      c.provider === "zoho_books" && zohoAuth
        ? "zoho_oauth_refresh_failed"
        : "reconnect_required",
      [
        field(ref, "status", c.status),
        field(ref, "lastErrorCode", c.lastErrorCode),
      ],
    );
  } else if (c.status === "pending_setup" || c.status === "checking")
    caveats.push(`status ${c.status}: setup or health check not finished`);

  // 2. Meta Ads long-lived token.
  if (c.provider === "meta_ads") {
    const expires = time(c.tokenExpiresAt, "tokenExpiresAt", true);
    if (
      c.lastErrorCode !== null &&
      META_EXPIRED_CODES.has(c.lastErrorCode) &&
      errorIsRecent
    )
      add("meta_token_expired", [field(ref, "lastErrorCode", c.lastErrorCode)]);
    else if (expires === null)
      caveats.push("Meta token expiry unknown (Meta may omit expires_in)");
    else if (expires <= now)
      add("meta_token_expired", [field(ref, "tokenExpiresAt", isoOf(expires))]);
    else if (expires - now <= THRESHOLDS.metaTokenWarnMs)
      add("meta_token_expiring_soon", [
        field(ref, "tokenExpiresAt", isoOf(expires)),
        {
          kind: "derived",
          ref,
          field: "warnWindowDays",
          value: THRESHOLDS.metaTokenWarnMs / 86_400_000,
        },
      ]);
  }

  // 3. Research credential sealing (key rotation).
  if (c.credentialState === "unreadable")
    add("credential_unreadable", [
      field(ref, "credentialState", c.credentialState),
    ]);
  else if (c.credentialState === "sealed_with_retired_key")
    add("credential_rekey_pending", [
      field(ref, "credentialState", c.credentialState),
    ]);

  // 4. Zoho OAuth refresh failures reported by jobs or the last error while the status still says connected.
  if (
    c.provider === "zoho_books" &&
    !drafts.some((d) => d.reason === "zoho_oauth_refresh_failed")
  ) {
    const authJobs = timed.filter(
      (x) =>
        x.job.errorCode !== null &&
        ZOHO_AUTH_CODES.has(x.job.errorCode) &&
        (lastCompletedAt === null || x.at > lastCompletedAt),
    );
    const fieldHit =
      c.lastErrorCode !== null &&
      ZOHO_AUTH_CODES.has(c.lastErrorCode) &&
      errorIsRecent;
    if (authJobs.length > 0 || fieldHit) {
      if (c.status === "connected")
        caveats.push(
          "status says connected but a later OAuth refresh failure was reported",
        );
      add("zoho_oauth_refresh_failed", [
        ...(fieldHit ? [field(ref, "lastErrorCode", c.lastErrorCode)] : []),
        ...authJobs.slice(0, 5).map((x) => jobEvidence(x.job)),
      ]);
    }
  }

  // 5. Tally through Bridge: device heartbeat, Tally reachability, company identity.
  if (c.provider === "tally") {
    const b = c.bridge;
    const heartbeat = b
      ? time(b.lastHeartbeatAt, "bridge.lastHeartbeatAt")
      : null;
    const device = b?.deviceId ?? ref;
    if (b?.revoked === true)
      add("bridge_device_revoked", [
        {
          kind: "bridge_heartbeat",
          ref: device,
          field: "revoked",
          value: true,
        },
      ]);
    else if (heartbeat === null)
      add("bridge_heartbeat_never_seen", [
        {
          kind: "bridge_heartbeat",
          ref: device,
          field: "lastHeartbeatAt",
          value: null,
        },
      ]);
    else if (now - heartbeat > THRESHOLDS.heartbeatOfflineMs)
      add("bridge_offline", [
        {
          kind: "bridge_heartbeat",
          ref: device,
          field: "lastHeartbeatAt",
          value: isoOf(heartbeat),
        },
      ]);
    else if (now - heartbeat > THRESHOLDS.heartbeatStaleMs)
      add("bridge_heartbeat_stale", [
        {
          kind: "bridge_heartbeat",
          ref: device,
          field: "lastHeartbeatAt",
          value: isoOf(heartbeat),
        },
      ]);
    if (heartbeat !== null && b?.tallyProbe == null)
      caveats.push(
        "heartbeat seen but no Tally probe: a heartbeat does not prove Tally is reachable",
      );

    const code = c.status === "needs_attention" ? c.lastErrorCode : null;
    if (code !== null && TALLY_REVIEW_CODES.has(code))
      add("tally_company_review", [
        field(ref, "status", c.status),
        field(ref, "lastErrorCode", code),
      ]);
    if (code !== null && TALLY_UNAVAILABLE_CODES.has(code))
      add("tally_company_unavailable", [
        field(ref, "status", c.status),
        field(ref, "lastErrorCode", code),
      ]);

    const probe = b?.tallyProbe ?? null;
    const probeDown =
      probe?.ok === false &&
      probe.code !== null &&
      TALLY_NOT_RUNNING_CODES.has(probe.code);
    const statusDown = code !== null && TALLY_NOT_RUNNING_CODES.has(code);
    const failures = timed.filter(
      (x) =>
        now - x.at <= THRESHOLDS.tallyBurstWindowMs &&
        x.job.errorCode !== null &&
        TALLY_NOT_RUNNING_CODES.has(x.job.errorCode),
    );
    const evidence: Evidence[] = [
      ...(statusDown ? [field(ref, "lastErrorCode", code)] : []),
      ...(probeDown
        ? [
            {
              kind: "bridge_heartbeat" as const,
              ref: device,
              field: "tallyProbe.code",
              value: probe?.code ?? null,
            },
          ]
        : []),
      ...(failures.length > 0
        ? [
            {
              kind: "derived" as const,
              ref,
              field: "tallyNotRunningFailures7d",
              value: failures.length,
            },
            {
              kind: "derived" as const,
              ref,
              field: "latestFailureAt",
              value: isoOf(failures[0].at),
            },
            ...failures.slice(0, 5).map((x) => jobEvidence(x.job)),
          ]
        : []),
    ];
    if (failures.length >= THRESHOLDS.tallyBurstMinFailures)
      add("tally_not_running_burst", evidence);
    else if (statusDown || probeDown) add("tally_not_running", evidence);
    else if (failures.length > 0)
      add("tally_not_running_intermittent", evidence);
  }

  // 6. Rate-limit interruptions not yet followed by a completed run.
  const limited = timed.filter(
    (x) =>
      x.job.errorCode !== null &&
      RATE_LIMIT_CODES.has(x.job.errorCode) &&
      now - x.at <= THRESHOLDS.rateLimitWindowMs &&
      (lastCompletedAt === null || x.at > lastCompletedAt),
  );
  if (limited.length > 0)
    add(
      "rate_limit_interrupted",
      limited.slice(0, 5).map((x) => jobEvidence(x.job)),
    );

  // 7. A recent error code the agent does not understand (includes injected text, which is collapsed).
  const coveredCodes = new Set(
    drafts.flatMap((d) => d.evidence.map((e) => e.value)),
  );
  if (
    c.lastErrorCode !== null &&
    !KNOWN_ERROR_CODES.has(c.lastErrorCode) &&
    !coveredCodes.has(c.lastErrorCode)
  ) {
    if (errorIsRecent)
      add("unrecognised_recent_error", [
        field(ref, "lastErrorCode", c.lastErrorCode),
        field(
          ref,
          "lastErrorAt",
          lastErrorAt === null ? null : isoOf(lastErrorAt),
        ),
      ]);
    else
      caveats.push(
        "an unrecognised error code is present but is not known to be newer than the last successful sync",
      );
  }

  // 8. Freshness: never / stale after two cadences / fresh.
  let positive = false;
  const cadenceMs =
    c.expectedCadenceMinutes === null
      ? null
      : c.expectedCadenceMinutes * 60_000;
  if (lastSync === null)
    add("never_synced", [field(ref, "lastSuccessfulSyncAt", null)]);
  else if (cadenceMs === null || cadenceMs === 0)
    caveats.push("expected cadence unknown; staleness not judged");
  else if (now - lastSync > THRESHOLDS.staleCadenceMultiplier * cadenceMs)
    add("stale_two_cadences", [
      field(ref, "lastSuccessfulSyncAt", isoOf(lastSync)),
      field(ref, "expectedCadenceMinutes", c.expectedCadenceMinutes),
    ]);
  else positive = true;

  // 9. Known webhook blind spots. Their absence is expected, not an error.
  const blindSpots: BlindSpot[] = [];
  const reported = (topic: string) => {
    const w = c.webhooks.find((x) => x.topic === topic);
    return w
      ? { registered: w.registered, lastReceivedAt: w.lastReceivedAt }
      : null;
  };
  if (c.provider === "shopify")
    blindSpots.push({
      connectionId: ref,
      provider: c.provider,
      topic: "app_uninstalled",
      reported: reported("app_uninstalled"),
      note: "The app/uninstalled webhook is not implemented, so an uninstall is seen only as auth loss on the next sync. Absence of this webhook is not an error.",
      ruleSources: [SOURCES.webhooks, SOURCES.sync],
    });
  if (c.provider === "razorpay")
    blindSpots.push({
      connectionId: ref,
      provider: c.provider,
      topic: "authorization_revoked",
      reported: reported("authorization_revoked"),
      note: "The current code does not receive Razorpay's authorization-revoked webhook, so a revoke is seen only as auth loss on the next sync. Absence of this webhook is not an error.",
      ruleSources: [SOURCES.webhooks, SOURCES.sync],
    });

  return { drafts, caveats, blindSpots, positive };
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

function worst(verdicts: HealthVerdict[]): HealthVerdict {
  return verdicts.reduce<HealthVerdict>(
    (acc, v) => (VERDICT_RANK[v] > VERDICT_RANK[acc] ? v : acc),
    "healthy",
  );
}

function emptyResult(issues: InputIssue[]): ConnectionHealthResult {
  return {
    agent: "connection-health",
    engineVersion: CONNECTION_HEALTH_ENGINE_VERSION,
    inputStatus: "invalid",
    issues,
    businessId: null,
    observedAt: null,
    connections: [],
    cases: [],
    blindSpots: [],
    summary: { healthy: 0, degrading: 0, action_required: 0, unknown: 0 },
    authorizedActions: NO_AUTHORIZED_ACTIONS,
  };
}

export function assessConnectionHealth(raw: unknown): ConnectionHealthResult {
  const { snapshot, issues } = parseConnectionHealthSnapshot(raw);
  if (!snapshot) return emptyResult(issues);
  const now = parseInstant(snapshot.observedAt) as number;
  const assessments: ConnectionAssessment[] = [];
  const blindSpots: BlindSpot[] = [];

  for (const c of [...snapshot.connections].sort(byKey((x) => x.id))) {
    const jobs = snapshot.jobResults.filter((j) => j.connectionId === c.id);
    const out = assessOne(c, jobs, now);
    blindSpots.push(...out.blindSpots);
    const drafts =
      out.drafts.length === 0 && !out.positive
        ? [{ reason: "insufficient_evidence" as const, evidence: [] }]
        : out.drafts;
    const findings: HealthFinding[] = drafts
      .map((d) => {
        const rule = RULES[d.reason];
        const template = fixTemplate(d.reason, c.provider, c.statusSource);
        return {
          fingerprint: fingerprint([snapshot.businessId, c.id, d.reason]),
          connectionId: c.id,
          provider: c.provider,
          reasonCode: d.reason,
          verdict: rule.verdict,
          evidence: d.evidence,
          ruleSources: [...rule.sources],
          fix: template
            ? {
                actor: template.actor,
                where:
                  template.where ?? locationFor(c.provider, c.statusSource),
                step: template.step,
              }
            : null,
        };
      })
      .sort(
        (a, b) =>
          VERDICT_RANK[b.verdict] - VERDICT_RANK[a.verdict] ||
          (a.reasonCode < b.reasonCode ? -1 : 1),
      );
    const verdict =
      findings.length === 0 ? "healthy" : worst(findings.map((f) => f.verdict));
    const primary = findings[0];
    assessments.push({
      connectionId: c.id,
      provider: c.provider,
      accountScope: c.accountScope,
      verdict,
      primaryReason: primary ? primary.reasonCode : "fresh",
      fix: primary?.fix ?? null,
      findings,
      caveats: out.caveats,
    });
  }

  // Cases: same business + provider + reason, across connections.
  const groups = new Map<string, HealthFinding[]>();
  for (const f of assessments.flatMap((a) => a.findings)) {
    const key = fingerprint([snapshot.businessId, f.provider, f.reasonCode]);
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const cases: HealthCase[] = [...groups.entries()]
    .map(([key, members]) => ({
      fingerprint: key,
      revision: fingerprint([
        key,
        ...members.map((m) => `${m.fingerprint}:${JSON.stringify(m.evidence)}`),
      ]),
      provider: members[0].provider,
      reasonCode: members[0].reasonCode,
      verdict: members[0].verdict,
      connectionIds: members.map((m) => m.connectionId),
      findingFingerprints: members.map((m) => m.fingerprint),
    }))
    .sort(
      (a, b) =>
        VERDICT_RANK[b.verdict] - VERDICT_RANK[a.verdict] ||
        (a.fingerprint < b.fingerprint ? -1 : 1),
    );

  const summary: Record<HealthVerdict, number> = {
    healthy: 0,
    degrading: 0,
    action_required: 0,
    unknown: 0,
  };
  for (const a of assessments) summary[a.verdict] += 1;

  return {
    agent: "connection-health",
    engineVersion: CONNECTION_HEALTH_ENGINE_VERSION,
    inputStatus: "ok",
    issues,
    businessId: snapshot.businessId,
    observedAt: snapshot.observedAt,
    connections: assessments,
    cases,
    blindSpots,
    summary,
    authorizedActions: NO_AUTHORIZED_ACTIONS,
  };
}
