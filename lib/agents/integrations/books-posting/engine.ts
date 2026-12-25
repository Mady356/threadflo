/**
 * Books Posting engine. Pure: outbox snapshot in, classified failures and human
 * proposals out.
 *
 * Read/propose only. It never posts, resends, resumes, links or edits an
 * outbox entry; `authorizedActions` is always empty. An uncertain financial
 * write is never proposed for resend: the proposal is to read back in the books.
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
  BOOKS_PROVIDERS,
  CLASSIFICATIONS,
  ENTRY_KINDS,
  OUTBOXES_BY_PROVIDER,
  OUTBOX_STATES,
  PIN_STATES,
  TARGET_STATUSES,
  type BooksPostingResult,
  type BooksPostingSnapshot,
  type BooksProvider,
  type EntryAssessment,
  type OutboxEntryInput,
  type OutboxName,
  type PostingClassification,
  type PostingEvidence,
  type PostingGroup,
  type PostingProposal,
  type TargetInput,
} from "./types";

export const BOOKS_POSTING_ENGINE_VERSION = "books-posting/1";

export const BOOKS_SOURCES = {
  tallyFailures: "docs/release/bridge/tally-payment-failures.md",
  bridgeStatus: "docs/bridge/IMPLEMENTATION_STATUS.md",
  zohoDoc: "docs/zoho-books-bridge.md",
  connectSummary: "docs/architecture/connect-infrastructure/00-summary.md",
  bridgeService: "lib/bridge/service.ts",
  tally: "lib/bridge/erp/tally.ts",
  accountingEngine: "lib/integrations/accounting/sync-engine.ts",
  zohoClient: "lib/integrations/accounting/providers/zoho-books/client.ts",
  zohoMigration: "supabase/migrations/081_bridge_zoho_books.sql",
} as const;

/** lib/bridge/service.ts AMBIGUOUS_WRITE_ERRORS, `submission_uncertain`, reconciliation lookups; accounting sync-engine uncertain codes. */
const UNCERTAIN_CODES = new Set([
  "timeout",
  "interrupted",
  "http_error",
  "response_incomplete",
  "response_too_large",
  "submission_uncertain",
  "reconciliation_not_found",
  "reconciliation_lookup_unverified",
  "write_uncertain",
  "network_error",
  "provider_5xx",
]);
/** lib/bridge/service.ts TALLY_HOLD_CODES minus the review codes, plus transport refusal. */
const NOT_RUNNING_CODES = new Set([
  "tally_not_running",
  "tally_no_company",
  "tally_company_closed",
  "connect_refused",
  "bridge_unavailable",
]);
const COMPANY_CODES = new Set([
  "tally_company_mismatch",
  "tally_company_unpinned",
  "cloud_operation_conflict",
  "org_unauthorized",
]);
const MAPPING_CODES = new Set(["review_mappings_first"]);
const AUTH_CODES = new Set([
  "oauth_refresh_failed",
  "oauth_refresh_missing",
  "reconnect_required",
  "auth_failed",
  "not_connected",
  "cloud_lease_or_approval_expired",
]);
const VALIDATION_CODES = new Set([
  "validation_error",
  "tax_mapping_missing",
  "item_unlinked",
  "org_missing",
  "tally_rejected",
  "tally_missing_ledger",
  "tally_missing_item",
  "tally_period_closed",
  "tally_duplicate",
  "tally_master_bootstrap",
  "reconciliation_conflict",
]);

const DONE_STATES = new Set(["linked", "completed", "synced"]);
const IN_FLIGHT_STATES = new Set([
  "pending",
  "checking",
  "queued",
  "running",
  "processing",
]);

const RULE_SOURCES: Record<PostingClassification, string[]> = {
  uncertain_outcome_needs_readback: [
    BOOKS_SOURCES.tallyFailures,
    BOOKS_SOURCES.bridgeStatus,
    BOOKS_SOURCES.zohoDoc,
    BOOKS_SOURCES.bridgeService,
    BOOKS_SOURCES.accountingEngine,
  ],
  company_mismatch_or_unpinned: [
    BOOKS_SOURCES.tallyFailures,
    BOOKS_SOURCES.bridgeStatus,
    BOOKS_SOURCES.zohoMigration,
  ],
  mapping_changed_review: [BOOKS_SOURCES.zohoDoc, BOOKS_SOURCES.zohoMigration],
  auth_expired: [BOOKS_SOURCES.zohoClient, BOOKS_SOURCES.zohoDoc],
  target_not_running: [
    BOOKS_SOURCES.tallyFailures,
    BOOKS_SOURCES.bridgeService,
  ],
  validation_rejected: [
    BOOKS_SOURCES.tally,
    BOOKS_SOURCES.zohoClient,
    BOOKS_SOURCES.accountingEngine,
  ],
  unknown: [BOOKS_SOURCES.connectSummary],
};

const WHERE = {
  tally: "More → Settings → Threadflo Bridge (/more/settings/bridge)",
  zoho_books:
    "More → Settings → Threadflo Bridge → Zoho Books (/more/settings/bridge/zoho)",
} as const;
const BOOKS_NAME: Record<BooksProvider, string> = {
  tally: "TallyPrime",
  zoho_books: "Zoho Books",
};

function proposalFor(
  c: PostingClassification,
  provider: BooksProvider,
  outcomeKnownNotWritten: boolean,
): PostingProposal {
  const books = BOOKS_NAME[provider];
  switch (c) {
    case "uncertain_outcome_needs_readback":
      return {
        actor: "merchant",
        where: `${books}, then ${WHERE[provider]}`,
        step: `Read back in ${books} first: look for this document by its Threadflo reference, date and amount. If it is there, link the existing record; if it is not, leave the entry blocked and ask the founder. Do not resend.`,
        resend: "never",
      };
    case "company_mismatch_or_unpinned":
      return {
        actor: "merchant",
        where: WHERE[provider],
        step: `An owner or admin reviews which ${provider === "tally" ? "Tally company (GUID)" : "Zoho organisation"} this business posts to. Entries stay in review and are never resumed automatically.`,
        resend: "never",
      };
    case "mapping_changed_review":
      return {
        actor: "merchant",
        where: WHERE[provider],
        step: "An owner or admin reviews the changed ledger, tax and party mappings and approves posting again. Posting stays paused until then.",
        resend: "never",
      };
    case "auth_expired":
      return {
        actor: "merchant",
        where: WHERE[provider],
        step: `An owner or admin reconnects ${books} and selects the same organisation. Queued entries continue after that; nothing needs resending.`,
        resend: "not_needed",
      };
    case "target_not_running":
      return {
        actor: "merchant",
        where: "The shop computer running Threadflo Bridge",
        step: "Open TallyPrime with the pinned company on the Bridge computer. Held entries continue once Tally answers; nothing needs resending.",
        resend: "not_needed",
      };
    case "validation_rejected":
      return outcomeKnownNotWritten
        ? {
            actor: "merchant",
            where: WHERE[provider],
            step: `${books} rejected this entry. An owner fixes the ledger, item, tax or period problem named by the error code, then may retry it from Bridge.`,
            resend: "after_fix_by_owner",
          }
        : {
            actor: "merchant",
            where: `${books}, then ${WHERE[provider]}`,
            step: `${books} reported a rejection, but whether anything was written is not confirmed. Check ${books} for this document first, then fix the ledger, item, tax or period problem. Do not resend until that check is done.`,
            resend: "never",
          };
    case "unknown":
      return {
        actor: "founder",
        where: WHERE[provider],
        step: "The agent cannot classify this entry. Inspect the entry and its connector log before anyone retries it; treat any write as possibly applied.",
        resend: "never",
      };
  }
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function parseTarget(
  raw: unknown,
  i: number,
  issues: InputIssue[],
): TargetInput | null {
  const path = `targets[${i}]`;
  if (!isRecord(raw))
    return (issues.push({ path, problem: "not an object" }), null);
  const connectionId = boundedId(raw.connectionId);
  const provider = oneOf(raw.provider, BOOKS_PROVIDERS);
  if (!connectionId || !provider)
    return (
      issues.push({
        path,
        problem: "missing connectionId or unknown provider",
      }),
      null
    );
  const status = boundedCode(raw.connectionStatus);
  if (
    status !== null &&
    !(TARGET_STATUSES[provider] as readonly string[]).includes(status)
  )
    issues.push({
      path: `${path}.connectionStatus`,
      problem: "not in the provider's status vocabulary; treated as unknown",
    });
  return {
    connectionId,
    provider,
    connectionStatus:
      status !== null &&
      (TARGET_STATUSES[provider] as readonly string[]).includes(status)
        ? status
        : null,
    lastErrorCode: boundedCode(raw.lastErrorCode),
    companyPin: oneOf(raw.companyPin, PIN_STATES),
    currentMappingVersion: boundedId(raw.currentMappingVersion),
    mappingsReviewed: triBoolean(raw.mappingsReviewed),
    postingEnabled: triBoolean(raw.postingEnabled),
  };
}

function parseEntry(
  raw: unknown,
  i: number,
  issues: InputIssue[],
): OutboxEntryInput | null {
  const path = `entries[${i}]`;
  if (!isRecord(raw))
    return (issues.push({ path, problem: "not an object" }), null);
  const id = boundedId(raw.id);
  const connectionId = boundedId(raw.connectionId);
  const outbox = oneOf(raw.outbox, Object.keys(OUTBOX_STATES) as OutboxName[]);
  const kind = oneOf(raw.kind, ENTRY_KINDS);
  if (!id || !connectionId || !outbox || !kind)
    return (
      issues.push({
        path,
        problem: "missing id/connectionId or unknown outbox/kind",
      }),
      null
    );
  return {
    id,
    connectionId,
    outbox,
    kind,
    state: boundedCode(raw.state),
    attempts: nonNegativeNumber(raw.attempts),
    lastErrorCode: boundedCode(raw.lastErrorCode),
    outcomeUncertain: triBoolean(raw.outcomeUncertain),
    isIdempotent: triBoolean(raw.isIdempotent),
    companyPin: oneOf(raw.companyPin, PIN_STATES),
    mappingVersion: boundedId(raw.mappingVersion),
  };
}

export function parseBooksPostingSnapshot(raw: unknown): {
  snapshot: BooksPostingSnapshot | null;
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
  const observed = parseInstant(raw.observedAt);
  if (observed === null)
    issues.push({
      path: "observedAt",
      problem: "missing or not an ISO instant",
    });
  if (!Array.isArray(raw.targets))
    issues.push({ path: "targets", problem: "not an array" });
  if (!Array.isArray(raw.entries))
    issues.push({ path: "entries", problem: "not an array" });
  if (issues.length > 0) return { snapshot: null, issues };
  const targets: TargetInput[] = [];
  (raw.targets as unknown[]).forEach((t, i) => {
    const parsed = parseTarget(t, i, issues);
    if (parsed && targets.some((x) => x.connectionId === parsed.connectionId))
      issues.push({
        path: `targets[${i}]`,
        problem: "duplicate connectionId; first kept",
      });
    else if (parsed) targets.push(parsed);
  });
  const entries: OutboxEntryInput[] = [];
  (raw.entries as unknown[]).forEach((e, i) => {
    const parsed = parseEntry(e, i, issues);
    if (!parsed) return;
    const target = targets.find((t) => t.connectionId === parsed.connectionId);
    if (!target)
      return void issues.push({
        path: `entries[${i}]`,
        problem: "connectionId has no target; ignored",
      });
    if (!OUTBOXES_BY_PROVIDER[target.provider].includes(parsed.outbox))
      return void issues.push({
        path: `entries[${i}]`,
        problem: `outbox ${parsed.outbox} does not belong to ${target.provider}; ignored`,
      });
    if (entries.some((x) => x.id === parsed.id && x.outbox === parsed.outbox))
      return void issues.push({
        path: `entries[${i}]`,
        problem: "duplicate entry; first kept",
      });
    entries.push(parsed);
  });
  return {
    snapshot: {
      schemaVersion: 1,
      businessId: businessId as string,
      observedAt: isoOf(observed as number),
      targets,
      entries,
    },
    issues,
  };
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

type Classified = {
  causes: PostingClassification[];
  evidence: PostingEvidence[];
  caveats: string[];
};

function classify(e: OutboxEntryInput, t: TargetInput): Classified {
  const causes = new Set<PostingClassification>();
  const evidence: PostingEvidence[] = [];
  const caveats: string[] = [];
  const ev = (ref: string, field: string, value: PostingEvidence["value"]) =>
    evidence.push({ ref, field, value });
  const code = e.lastErrorCode;
  const targetCode = t.lastErrorCode;
  ev(e.id, "state", e.state);
  if (code !== null) ev(e.id, "lastErrorCode", code);
  if (e.attempts !== null) ev(e.id, "attempts", e.attempts);

  // Uncertain outcome: explicit flag, the Zoho `uncertain` state, or an ambiguous write code on a non-idempotent job.
  const ambiguous =
    code !== null && UNCERTAIN_CODES.has(code) && e.isIdempotent !== true;
  if (e.outcomeUncertain === true || e.state === "uncertain" || ambiguous) {
    causes.add("uncertain_outcome_needs_readback");
    ev(e.id, "outcomeUncertain", e.outcomeUncertain);
  }

  const pins = [e.companyPin, t.companyPin];
  if (
    pins.includes("unpinned") ||
    pins.includes("mismatch") ||
    (code !== null && COMPANY_CODES.has(code)) ||
    (targetCode !== null && COMPANY_CODES.has(targetCode))
  ) {
    causes.add("company_mismatch_or_unpinned");
    ev(e.id, "companyPin", e.companyPin);
    ev(t.connectionId, "target.companyPin", t.companyPin);
  }
  if (e.companyPin === null && t.companyPin === null)
    caveats.push("company/organisation pin status unknown");

  const versionChanged =
    e.mappingVersion !== null &&
    t.currentMappingVersion !== null &&
    e.mappingVersion !== t.currentMappingVersion;
  if (
    versionChanged ||
    t.mappingsReviewed === false ||
    (code !== null && MAPPING_CODES.has(code))
  ) {
    causes.add("mapping_changed_review");
    ev(e.id, "mappingVersion", e.mappingVersion);
    ev(t.connectionId, "target.currentMappingVersion", t.currentMappingVersion);
    if (t.mappingsReviewed !== null)
      ev(t.connectionId, "target.mappingsReviewed", t.mappingsReviewed);
  }
  if (e.mappingVersion === null || t.currentMappingVersion === null)
    caveats.push(
      "mapping version unknown; a mapping change cannot be ruled out",
    );

  const targetAuth =
    t.connectionStatus === "reconnect_required" ||
    (t.connectionStatus === "error" &&
      targetCode !== null &&
      AUTH_CODES.has(targetCode));
  if (
    (code !== null && AUTH_CODES.has(code)) ||
    targetAuth ||
    e.state === "awaiting_connection"
  ) {
    causes.add("auth_expired");
    ev(t.connectionId, "target.connectionStatus", t.connectionStatus);
  }

  const targetDown =
    t.connectionStatus === "needs_attention" &&
    targetCode !== null &&
    NOT_RUNNING_CODES.has(targetCode);
  if ((code !== null && NOT_RUNNING_CODES.has(code)) || targetDown) {
    causes.add("target_not_running");
    if (targetDown) ev(t.connectionId, "target.lastErrorCode", targetCode);
  }
  if (
    t.connectionStatus === "needs_attention" &&
    targetCode !== null &&
    COMPANY_CODES.has(targetCode)
  )
    ev(t.connectionId, "target.lastErrorCode", targetCode);

  if (code !== null && VALIDATION_CODES.has(code))
    causes.add("validation_rejected");
  if (t.postingEnabled === false)
    caveats.push("posting is switched off for this target");

  return {
    causes: CLASSIFICATIONS.filter((c) => causes.has(c)),
    evidence,
    caveats,
  };
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

const zeroClassified = (): Record<PostingClassification, number> =>
  Object.fromEntries(CLASSIFICATIONS.map((c) => [c, 0])) as Record<
    PostingClassification,
    number
  >;

export function assessBooksPosting(raw: unknown): BooksPostingResult {
  const { snapshot, issues } = parseBooksPostingSnapshot(raw);
  const summary = {
    done: 0,
    inFlight: 0,
    cancelled: 0,
    classified: zeroClassified(),
  };
  if (!snapshot)
    return {
      agent: "books-posting",
      engineVersion: BOOKS_POSTING_ENGINE_VERSION,
      inputStatus: "invalid",
      issues,
      businessId: null,
      observedAt: null,
      entries: [],
      groups: [],
      summary,
      authorizedActions: NO_AUTHORIZED_ACTIONS,
    };

  const assessed: EntryAssessment[] = [];
  for (const e of [...snapshot.entries].sort(
    byKey((x) => `${x.connectionId}|${x.outbox}|${x.id}`),
  )) {
    const t = snapshot.targets.find(
      (x) => x.connectionId === e.connectionId,
    ) as TargetInput;
    const states = OUTBOX_STATES[e.outbox] as readonly string[];
    const stateKnown = e.state !== null && states.includes(e.state);
    if (
      stateKnown &&
      DONE_STATES.has(e.state as string) &&
      e.outcomeUncertain !== true
    ) {
      summary.done += 1;
      continue;
    }
    if (stateKnown && e.state === "cancelled" && e.outcomeUncertain !== true) {
      summary.cancelled += 1;
      continue;
    }
    const { causes, evidence, caveats } = classify(e, t);
    if (!stateKnown)
      caveats.push(
        `state is not in the ${e.outbox} state machine; treated as unknown`,
      );
    // In-flight with nothing holding it is normal queue work, not a failure.
    if (
      stateKnown &&
      IN_FLIGHT_STATES.has(e.state as string) &&
      causes.length === 0
    ) {
      summary.inFlight += 1;
      continue;
    }
    const classification: PostingClassification = causes[0] ?? "unknown";
    if (classification === "unknown" && e.outcomeUncertain === null)
      caveats.push("outcome certainty unknown: treat as possibly written");
    const proposal = proposalFor(
      classification,
      t.provider,
      e.outcomeUncertain === false,
    );
    summary.classified[classification] += 1;
    assessed.push({
      entryId: e.id,
      connectionId: e.connectionId,
      provider: t.provider,
      outbox: e.outbox,
      kind: e.kind,
      state: e.state,
      classification,
      alsoObserved: causes.slice(1),
      evidence,
      ruleSources: RULE_SOURCES[classification],
      proposal,
      caveats,
    });
  }

  const groupsByKey = new Map<string, EntryAssessment[]>();
  for (const a of assessed) {
    const key = fingerprint([
      snapshot.businessId,
      a.connectionId,
      a.classification,
      a.proposal.resend,
    ]);
    groupsByKey.set(key, [...(groupsByKey.get(key) ?? []), a]);
  }
  const order = (c: PostingClassification) => CLASSIFICATIONS.indexOf(c);
  const groups: PostingGroup[] = [...groupsByKey.entries()]
    .map(([key, members]) => ({
      fingerprint: key,
      revision: fingerprint([
        key,
        ...members.map(
          (m) =>
            `${m.entryId}:${JSON.stringify(m.evidence)}:${m.alsoObserved.join(",")}`,
        ),
      ]),
      connectionId: members[0].connectionId,
      provider: members[0].provider,
      classification: members[0].classification,
      entryIds: members.map((m) => m.entryId),
      proposal: members[0].proposal,
    }))
    .sort(
      (a, b) =>
        order(a.classification) - order(b.classification) ||
        (a.fingerprint < b.fingerprint ? -1 : 1),
    );

  return {
    agent: "books-posting",
    engineVersion: BOOKS_POSTING_ENGINE_VERSION,
    inputStatus: "ok",
    issues,
    businessId: snapshot.businessId,
    observedAt: snapshot.observedAt,
    entries: assessed,
    groups,
    summary,
    authorizedActions: NO_AUTHORIZED_ACTIONS,
  };
}
