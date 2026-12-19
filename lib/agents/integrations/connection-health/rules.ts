/**
 * Connection Health rule catalogue: thresholds, code sets, verdicts, sources and
 * fix steps. Each entry names the repository paths it is derived from. Values
 * marked "agent choice" are not in the source code; they are this agent's
 * defaults and are listed as such in docs/agents/connection-health.md.
 */
import { DAY_MS, MINUTE_MS, HOUR_MS, type Actor } from "../shared";
import type {
  ConnectionProvider,
  HealthReasonCode,
  HealthVerdict,
  StatusSource,
} from "./types";

export const SOURCES = {
  sync: "docs/architecture/connect-infrastructure/04-synchronization.md",
  researchStatuses: "lib/research/migrations/001_research_foundation.sql",
  researchEngine: "lib/research/engine.ts",
  meta: "lib/integrations/meta-ads/meta.ts",
  runbook: "docs/integrations/research/16-credential-operations-runbook.md",
  webhooks: "docs/integrations/research/shopify-razorpay/authorization.md",
  tallyFailures: "docs/release/bridge/tally-payment-failures.md",
  bridgeStatus: "docs/bridge/IMPLEMENTATION_STATUS.md",
  bridgeService: "lib/bridge/service.ts",
  bridgeTypes: "lib/bridge/types.ts",
  tally: "lib/bridge/erp/tally.ts",
  accountingTypes: "lib/integrations/accounting/types.ts",
  zohoClient: "lib/integrations/accounting/providers/zoho-books/client.ts",
  zohoSession: "lib/integrations/accounting/providers/zoho-books/session.ts",
  zohoStatus: "lib/bridge/zoho/connection-status.ts",
  zohoDoc: "docs/zoho-books-bridge.md",
  rateLimit:
    "docs/integrations/research/shiprocket-delhivery/evidence/foundation-results.json",
} as const;

export const THRESHOLDS = {
  /** Agent choice. meta.ts stores a ~60-day long-lived token's expiry but has no warning window. */
  metaTokenWarnMs: 7 * DAY_MS,
  /** 04-synchronization.md: "stale after two cadences". */
  staleCadenceMultiplier: 2,
  /** Agent choice, aligned with the 15-minute `bridge_unavailable` deferral in 04-synchronization.md. */
  heartbeatStaleMs: 15 * MINUTE_MS,
  /** Agent choice. */
  heartbeatOfflineMs: 24 * HOUR_MS,
  /** tally-payment-failures.md reports 42 failures in seven days; window from there, minimum is agent choice. */
  tallyBurstWindowMs: 7 * DAY_MS,
  tallyBurstMinFailures: 5,
  /** Agent choice: rate-limit interruptions older than this are history, not health. */
  rateLimitWindowMs: 7 * DAY_MS,
  /** Agent choice: timestamps later than observedAt + this are treated as unknown (clock skew). */
  clockSkewMs: 5 * MINUTE_MS,
} as const;

/** lib/bridge/service.ts TALLY_RESUME_CODES / TALLY_HOLD_CODES. */
export const TALLY_UNAVAILABLE_CODES = new Set([
  "tally_no_company",
  "tally_company_closed",
]);
export const TALLY_NOT_RUNNING_CODES = new Set([
  "tally_not_running",
  "connect_refused",
]);
export const TALLY_REVIEW_CODES = new Set([
  "tally_company_mismatch",
  "tally_company_unpinned",
]);
/** zoho-books/client.ts and session.ts. */
export const ZOHO_AUTH_CODES = new Set([
  "oauth_refresh_failed",
  "oauth_refresh_missing",
  "reconnect_required",
  "auth_failed",
]);
/** research engine `rate_limit_exhausted`; zoho client `rate_limited`. */
export const RATE_LIMIT_CODES = new Set([
  "rate_limit_exhausted",
  "rate_limited",
]);
export const META_EXPIRED_CODES = new Set(["meta_token_expired"]);

/** Codes the agent understands; anything else recent is surfaced as unrecognised. */
export const KNOWN_ERROR_CODES = new Set<string>([
  ...TALLY_UNAVAILABLE_CODES,
  ...TALLY_NOT_RUNNING_CODES,
  ...TALLY_REVIEW_CODES,
  ...ZOHO_AUTH_CODES,
  ...RATE_LIMIT_CODES,
  ...META_EXPIRED_CODES,
  "authorization_required",
  "connection_inactive",
  "bridge_unavailable",
]);

type RuleEntry = { verdict: HealthVerdict; sources: string[] };

export const RULES: Record<HealthReasonCode, RuleEntry> = {
  fresh: { verdict: "healthy", sources: [SOURCES.sync] },
  insufficient_evidence: { verdict: "unknown", sources: [SOURCES.sync] },
  never_synced: { verdict: "unknown", sources: [SOURCES.sync] },
  stale_two_cadences: { verdict: "degrading", sources: [SOURCES.sync] },
  status_unrecognised: {
    verdict: "unknown",
    sources: [
      SOURCES.researchStatuses,
      SOURCES.accountingTypes,
      SOURCES.bridgeTypes,
    ],
  },
  disconnected_not_monitored: {
    verdict: "unknown",
    sources: [
      SOURCES.researchStatuses,
      SOURCES.accountingTypes,
      SOURCES.bridgeTypes,
    ],
  },
  reauthorization_required: {
    verdict: "action_required",
    sources: [SOURCES.sync, SOURCES.researchEngine],
  },
  reconnect_required: {
    verdict: "action_required",
    sources: [SOURCES.accountingTypes, SOURCES.zohoSession, SOURCES.zohoStatus],
  },
  meta_token_expired: { verdict: "action_required", sources: [SOURCES.meta] },
  meta_token_expiring_soon: { verdict: "degrading", sources: [SOURCES.meta] },
  credential_rekey_pending: {
    verdict: "degrading",
    sources: [SOURCES.runbook],
  },
  credential_unreadable: {
    verdict: "action_required",
    sources: [SOURCES.runbook],
  },
  bridge_heartbeat_never_seen: {
    verdict: "unknown",
    sources: [SOURCES.tallyFailures, SOURCES.bridgeTypes],
  },
  bridge_heartbeat_stale: {
    verdict: "degrading",
    sources: [SOURCES.sync, SOURCES.tallyFailures],
  },
  bridge_offline: {
    verdict: "action_required",
    sources: [SOURCES.sync, SOURCES.tallyFailures],
  },
  bridge_device_revoked: {
    verdict: "action_required",
    sources: [SOURCES.bridgeTypes, SOURCES.bridgeStatus],
  },
  // Brain 06 INT-W01: a normal offline durable Tally queue is not
  // automatically urgent. Held entries resume when Tally answers.
  tally_not_running: {
    verdict: "degrading",
    sources: [SOURCES.tallyFailures, SOURCES.bridgeService, SOURCES.tally],
  },
  tally_not_running_burst: {
    verdict: "action_required",
    sources: [
      SOURCES.tallyFailures,
      SOURCES.bridgeStatus,
      SOURCES.bridgeService,
    ],
  },
  tally_not_running_intermittent: {
    verdict: "degrading",
    sources: [SOURCES.tallyFailures, SOURCES.bridgeService],
  },
  tally_company_unavailable: {
    verdict: "action_required",
    sources: [SOURCES.tallyFailures, SOURCES.bridgeService],
  },
  tally_company_review: {
    verdict: "action_required",
    sources: [
      SOURCES.tallyFailures,
      SOURCES.bridgeStatus,
      SOURCES.bridgeService,
    ],
  },
  zoho_oauth_refresh_failed: {
    verdict: "action_required",
    sources: [SOURCES.zohoClient, SOURCES.zohoSession, SOURCES.zohoDoc],
  },
  rate_limit_interrupted: {
    verdict: "degrading",
    sources: [SOURCES.rateLimit, SOURCES.researchEngine],
  },
  unrecognised_recent_error: { verdict: "degrading", sources: [SOURCES.sync] },
};

export const VERDICT_RANK: Record<HealthVerdict, number> = {
  healthy: 0,
  unknown: 1,
  degrading: 2,
  action_required: 3,
};

const BRIDGE_SETTINGS =
  "More → Settings → Threadflo Bridge (/more/settings/bridge)";
const RESEARCH_EXPLORER = "Research Explorer (/internal/research)";

export function locationFor(
  provider: ConnectionProvider,
  source: StatusSource,
): string {
  if (provider === "meta_ads")
    return "More → Integrations → Meta Ads (/more/integrations/meta-ads)";
  if (provider === "zoho_books")
    return "More → Settings → Threadflo Bridge → Zoho Books (/more/settings/bridge/zoho)";
  if (provider === "tally")
    return `The shop computer running Threadflo Bridge, then ${BRIDGE_SETTINGS}`;
  if (source === "research_connection") return RESEARCH_EXPLORER;
  return "More → Integrations (/more/integrations)";
}

type FixTemplate = { actor: Actor; step: string; where?: string } | null;

/** Plain-language fix steps. They describe what a human does; the agent does none of it. */
export function fixTemplate(
  reason: HealthReasonCode,
  provider: ConnectionProvider,
  source: StatusSource,
): FixTemplate {
  switch (reason) {
    case "fresh":
    case "insufficient_evidence":
      return null;
    case "never_synced":
      return {
        actor: "founder",
        step: "Confirm a first complete sync was scheduled for this connection. Freshness stays 'never' until one completes.",
      };
    case "stale_two_cadences":
      return provider === "tally"
        ? {
            actor: "merchant",
            step: "Keep the shop computer on with Threadflo Bridge and TallyPrime open so the scheduled reads can run.",
          }
        : {
            actor: "founder",
            step: "Check the sync worker is running and read the latest job error for this connection before re-running it.",
          };
    case "status_unrecognised":
      return {
        actor: "founder",
        step: "The status is not in the known vocabulary for its source. Check the snapshot exporter before trusting this connection's health.",
        where: "Snapshot exporter (offline)",
      };
    case "disconnected_not_monitored":
      return {
        actor: "merchant",
        step: "Reconnect only if this connection is still wanted. Nothing syncs while it is disconnected.",
      };
    case "reauthorization_required":
      return source === "research_connection"
        ? {
            actor: "founder",
            step: "Start re-authorisation for this connection; the merchant then completes the provider's consent screen. The scheduler skips it until then.",
          }
        : {
            actor: "merchant",
            step: "Reconnect this account. Syncing has stopped until it is re-authorised.",
          };
    case "reconnect_required":
    case "zoho_oauth_refresh_failed":
      return {
        actor: "merchant",
        step: "An owner or admin reconnects Zoho Books and selects the same organisation. Posting stays paused until then.",
      };
    case "meta_token_expired":
      return {
        actor: "merchant",
        step: "Reconnect Meta Ads (sign in with Facebook again). Ad data has stopped updating.",
      };
    case "meta_token_expiring_soon":
      return {
        actor: "merchant",
        step: "Reconnect Meta Ads before the token expires to get a new long-lived (about 60-day) token.",
      };
    case "credential_rekey_pending":
      return {
        actor: "founder",
        step: "On the worker host, run `npm run research:admin -- rekey` until `rekeyed` is 0 and `unreadable` is 0, before retiring the old key.",
        where: "Research worker host (operator only)",
      };
    case "credential_unreadable":
      return {
        actor: "founder",
        step: "The stored credential cannot be opened. Start re-authorisation (the merchant consents again). Never edit the connection status directly.",
        where: RESEARCH_EXPLORER,
      };
    case "bridge_heartbeat_never_seen":
      return {
        actor: "merchant",
        step: "Install Threadflo Bridge on the shop computer and pair it. No heartbeat has ever been recorded, so health cannot be judged.",
      };
    case "bridge_heartbeat_stale":
      return {
        actor: "merchant",
        step: "Check the shop computer is on and Threadflo Bridge is running (tray icon).",
      };
    case "bridge_offline":
      return {
        actor: "merchant",
        step: "Turn on the shop computer and start Threadflo Bridge. Tally reads and postings wait until it is back.",
      };
    case "bridge_device_revoked":
      return {
        actor: "merchant",
        step: "An owner or admin pairs the shop computer again in Threadflo Bridge (print.threadflo.in).",
        where: "Threadflo Bridge (print.threadflo.in)",
      };
    case "tally_not_running":
    case "tally_not_running_burst":
    case "tally_not_running_intermittent":
      return {
        actor: "merchant",
        step: "Keep TallyPrime open with the company loaded on the Bridge computer during business hours. Automatic enqueue is held while Tally is down and paused reads resume once Tally answers.",
      };
    case "tally_company_unavailable":
      return {
        actor: "merchant",
        step: "Open the pinned company in TallyPrime on the Bridge computer.",
      };
    case "tally_company_review":
      return {
        actor: "merchant",
        step: "An owner or admin reviews the Tally company and GUID. This stays in review and is never resumed automatically.",
        where: BRIDGE_SETTINGS,
      };
    case "rate_limit_interrupted":
      return {
        actor: "founder",
        step: "After the provider's limit window, retry the interrupted run manually; it resumes from its checkpoint.",
        where: source === "research_connection" ? RESEARCH_EXPLORER : undefined,
      };
    case "unrecognised_recent_error":
      return {
        actor: "founder",
        step: "Read this job's error in the connector logs. The agent does not interpret this code.",
      };
  }
}
