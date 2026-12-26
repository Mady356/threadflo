/**
 * Pilot Pulse: how real use of the merchant app shows up, and where it hurts.
 *
 * Pure and deterministic. It reads one snapshot of aggregates (types.ts), and
 * optionally the snapshot before it, and proposes. It never reads a database,
 * never calls the network and never writes to HQ: `authorizedActions` is `[]`
 * and every proposal needs a founder's review.
 *
 * Three rules shape every answer:
 *   - A missing signal is unknown, never zero.
 *   - With tiny numbers it says "too little use to tell" instead of a rate.
 *   - Demo and test organisations never count as adoption.
 */
import {
  outputProposal,
  stableHash,
} from "../../living-map/agents/shared/ledger-records";
import { cleanLabel, fallbackLabel, MAX_NOTE } from "./snapshot";
import {
  SIGNAL_NAMES,
  type AreaPulse,
  type AreaUse,
  type Caveat,
  type Finding,
  type FindingGroup,
  type Funnel,
  type FunnelStep,
  type HqProposal,
  type MilestoneKey,
  type MilestoneState,
  type NotMeasured,
  type OrganisationKind,
  type OrganisationPulse,
  type PastFinding,
  type PulseReport,
  type PulseRow,
  type PulseSnapshot,
  type RateState,
  type Severity,
  type SignalName,
} from "./types";

/** This agent's choice. None of these is calibrated on real data. */
export const PULSE_THRESHOLDS = {
  /** A rate is given only when its denominator is at least this (same floor as lib/living-map/metrics.ts). */
  minRateSample: 20,
  /** An average duration is given only from at least this many timed runs. */
  minTimedSample: 5,
  highDiscardRate: 0.5,
  idleDraftsWatch: 5,
  slowExtractionSeconds: 30,
  extractionFailureRate: 0.2,
  repeatedFailureCount: 3,
  syncFailureRate: 0.1,
  printFailureRate: 0.1,
  searchMissRate: 0.3,
  unfinishedSalesWatch: 5,
  inactiveDays: 7,
  staleSnapshotHours: 48,
} as const;

export type PulseThresholds = { [K in keyof typeof PULSE_THRESHOLDS]: number };

/**
 * Tally is closed or has no company open. Reading pauses and resumes by itself
 * (lib/bridge/service.ts TALLY_RESUME_CODES), and offline Tally queues are not
 * urgent (Brain INT-W01).
 */
export const EXPECTED_SYNC_REASONS = new Set([
  "tally_not_running",
  "tally_no_company",
  "tally_company_closed",
]);

/** Living Map item ids and names, as HQ's map shows them. A test checks them against lib/living-map/graph.ts. */
export const AREAS = {
  "infra:threadflo": "Threadflo",
  "workflow:purchase.invoice-capture": "Capture purchase invoice",
  "step:invoice.upload": "Invoice upload",
  "step:invoice.processing": "Invoice extraction",
  "workflow:purchase.new": "New purchase",
  "workflow:purchase.inward": "Post purchase inward",
  "workflow:purchase.return": "Post purchase return",
  "workflow:sales.sale": "Post sale",
  "workflow:sales.orders": "Sales Orders",
  "workflow:sales.return": "Post sales return",
  "workflow:production.job-issue": "Issue job to karigar",
  "workflow:production.job-receive": "Receive job output",
  "workflow:inventory.godown-transfer": "Godown transfer",
  "workflow:inventory.product-search": "Product search",
  "module:inventory": "Inventory",
  "workflow:bridge.erp-sync": "Bridge ERP sync",
  "workflow:bridge.printing": "Bridge label printing",
  "integration:tally": "Tally",
  "integration:accounting.sync": "Accounting sync",
  "workflow:more.connections": "Connections",
  "workflow:masters.item-catalogue": "Maintain item catalogue",
  "workflow:observability.support-report": "Need help? report",
  "infra:ops-events": "Diagnostic events",
  "infra:supabase-auth": "Supabase auth and tenancy",
} as const;

export type AreaId = keyof typeof AREAS;

/** What is not recorded today, so Pilot Pulse cannot say anything about it. */
export const SIGNALS_TO_ADD: NotMeasured[] = [
  {
    signal: "invoice_field_corrections",
    why: "Which fields staff change after an invoice is read is not stored, so correction effort cannot be counted.",
  },
  {
    signal: "screen_time_to_complete",
    why: "No start event is written for a purchase or a sale, so the time a screen takes is unknown.",
  },
  {
    signal: "abandoned_before_saving",
    why: "A form someone opens and leaves before the first save never reaches the server.",
  },
  {
    signal: "search_and_scan_misses",
    why: "Only the production product search records how many results it found. Other pickers and barcode scans that find nothing are not recorded.",
  },
  {
    signal: "offline_notes",
    why: "Notes written while offline stay on the phone. How many were written, entered later or left behind is not sent anywhere.",
  },
  {
    signal: "sign_in_history",
    why: "Only each person's latest sign-in time exists. There is no per-day count and no count of failed sign-ins per organisation.",
  },
  {
    signal: "screens_opened",
    why: "Opening a screen writes nothing. An area counts as used only when a record is saved in it.",
  },
  {
    signal: "recovery_messages_shown",
    why: "When the app tells someone to retry or that a draft was kept, that message is not counted.",
  },
  {
    signal: "why_a_sale_or_draft_was_dropped",
    why: "A discarded draft or a sale closed without a purchase has no reason code.",
  },
  {
    signal: "one_invoice_followed_through",
    why: "Funnel steps are counted separately per day, not by following each invoice from photo to posted purchase.",
  },
];

const FORM_WORDS: Record<string, { words: string; area: AreaId }> = {
  pe: { words: "purchase", area: "workflow:purchase.new" },
  pr: { words: "purchase return", area: "workflow:purchase.return" },
  si: { words: "sale", area: "workflow:sales.sale" },
  sr: { words: "sales return", area: "workflow:sales.return" },
  ji: { words: "job issue", area: "workflow:production.job-issue" },
  jr: { words: "job receive", area: "workflow:production.job-receive" },
  gt: { words: "godown transfer", area: "workflow:inventory.godown-transfer" },
};

const EVENT_WORDS: Record<string, { words: string; area: AreaId }> = {
  "purchase.failed": {
    words: "Posting a purchase",
    area: "workflow:purchase.inward",
  },
  "sale.failed": { words: "Posting a sale", area: "workflow:sales.sale" },
  "production.job_failed": {
    words: "Issuing a job",
    area: "workflow:production.job-issue",
  },
  "production.receipt_failed": {
    words: "Receiving a job",
    area: "workflow:production.job-receive",
  },
  "inventory.operation_failed": {
    words: "Moving stock",
    area: "workflow:inventory.godown-transfer",
  },
  "invoice.upload_failed": {
    words: "Uploading an invoice",
    area: "step:invoice.upload",
  },
  "invoice.processing_failed": {
    words: "Reading an invoice",
    area: "step:invoice.processing",
  },
  "system.integration_failed": {
    words: "Sending a posted record to the books",
    area: "integration:accounting.sync",
  },
};

const PROVIDER_WORDS: Record<string, string> = {
  tally: "Tally",
  tally_prime: "Tally",
  zoho_books: "Zoho Books",
  shopify: "Shopify",
  razorpay: "Razorpay",
  delhivery: "Delhivery",
  shiprocket: "Shiprocket",
  meta_ads: "Meta Ads",
  whatsapp_cloud: "WhatsApp",
};
const providerWords = (code: string) => PROVIDER_WORDS[code] ?? words(code);

const MILESTONES: { key: MilestoneKey; label: string }[] = [
  { key: "first_invoice_read", label: "first invoice read" },
  { key: "first_purchase_posted", label: "first purchase posted" },
  { key: "first_sale", label: "first sale" },
  { key: "first_job_issued", label: "first job issued" },
  { key: "first_books_sync", label: "first entry sent to the books" },
  { key: "first_label_printed", label: "first label printed" },
];

const SEVERITY_ORDER: Severity[] = ["urgent", "watch", "info", "expected"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const words = (code: string) => code.replace(/[_.:-]+/g, " ").trim();
const plural = (count: number, one: string, many = one + "s") =>
  `${count} ${count === 1 ? one : many}`;
const percent = (rate: number) => `${Math.round(rate * 100)}%`;

function prettyDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[month - 1] ?? "?"} ${year}`;
}

/** India-time calendar day of a UTC instant. India has no daylight saving, so a fixed +5:30 is exact. */
function indiaDay(instant: string): string {
  return new Date(Date.parse(instant) + 330 * 60_000)
    .toISOString()
    .slice(0, 10);
}

function daysBetween(earlier: string, later: string): number {
  const a = Date.parse(earlier + "T00:00:00Z");
  const b = Date.parse(later + "T00:00:00Z");
  return Math.round((b - a) / 86_400_000);
}

type Where = (row: PulseRow) => boolean;

class Reader {
  constructor(readonly snapshot: PulseSnapshot) {}

  has(name: SignalName): boolean {
    const signal = this.snapshot.signals[name];
    return Boolean(signal) && signal!.status !== "missing";
  }

  rows(name: SignalName, org: string | null, where?: Where): PulseRow[] {
    if (!this.has(name)) return [];
    return this.snapshot.signals[name]!.rows.filter(
      (row) => row.org === org && (!where || where(row)),
    );
  }

  /** Sum of one number over matching rows. null when the signal is missing. */
  sum(
    name: SignalName,
    org: string | null,
    measure: string,
    where?: Where,
  ): number | null {
    if (!this.has(name)) return null;
    let total = 0;
    for (const row of this.rows(name, org, where)) total += row.n[measure] ?? 0;
    return total;
  }

  /** Sums grouped by one code. */
  by(
    name: SignalName,
    org: string | null,
    dim: string,
    measure: string,
    where?: Where,
  ): Map<string, number> {
    const out = new Map<string, number>();
    for (const row of this.rows(name, org, where)) {
      const key = row.dims[dim] ?? "none";
      out.set(key, (out.get(key) ?? 0) + (row.n[measure] ?? 0));
    }
    return out;
  }
}

function rateOf(
  part: number | null,
  whole: number | null,
  minimum: number,
): RateState {
  if (part === null || whole === null) return { state: "unknown", rate: null };
  if (whole < minimum || whole <= 0)
    return { state: "too_little_use", rate: null };
  return { state: "ok", rate: Math.min(1, part / whole) };
}

function addNullable(...values: (number | null)[]): number | null {
  let total: number | null = null;
  for (const value of values) if (value !== null) total = (total ?? 0) + value;
  return total;
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

type OrgRef = { id: string; label: string; kind: OrganisationKind };

type Draft = {
  group: FindingGroup;
  kind: string;
  org: OrgRef | null;
  area: AreaId;
  severity: Severity;
  sentence: string;
  numbers: Record<string, number | null>;
  reason?: string | null;
  rate?: RateState | null;
  signals: SignalName[];
  caveats?: Caveat[];
};

const KIND_PREFIX: Record<OrganisationKind, string> = {
  real: "",
  demo: "Demo data: ",
  test: "Test use: ",
  unknown: "Not confirmed as a real shop: ",
};

/** Use by a demo or test organisation is not a shop's pain, so it is never louder than a note. */
const RECONCILE_KINDS = new Set([
  "posted_purchase_without_stock",
  "sale_without_invoice",
  "sale_overpaid",
  "sale_over_returned",
  "payment_without_sale",
  "negative_stock",
  "duplicate_purchase_bills",
]);

function capSeverity(
  severity: Severity,
  group: FindingGroup,
  kind: OrganisationKind | "none",
  findingKind: string,
): Severity {
  if (severity === "expected" || kind === "real" || kind === "unknown")
    return severity;
  if (kind === "none") return severity;
  // A record that does not reconcile is a fault whoever made it, but still not urgent in test data.
  if (group === "data_health" && RECONCILE_KINDS.has(findingKind))
    return severity === "urgent" ? "watch" : severity;
  return "info";
}

function makeFinding(draft: Draft, generatedAt: string): Finding {
  const orgKind = draft.org?.kind ?? "none";
  const reason = draft.reason ?? null;
  const fingerprint = stableHash({
    agent: "pilot-pulse",
    kind: draft.kind,
    org: draft.org?.id ?? null,
    area: draft.area,
    reason,
  }).slice(0, 16);
  const severity = capSeverity(
    draft.severity,
    draft.group,
    orgKind,
    draft.kind,
  );
  const caveats = [...(draft.caveats ?? [])];
  if (orgKind === "unknown")
    caveats.push({
      code: "organisation_unclassified",
      detail:
        "Nobody has said whether this organisation is a real shop, a demo or a test.",
    });
  if (severity !== draft.severity)
    caveats.push({
      code: "not_real_use",
      detail: `Lowered from ${draft.severity}: this is a ${orgKind} organisation.`,
    });
  const prefix = draft.org ? KIND_PREFIX[draft.org.kind] : "";
  const where = draft.org ? `${draft.org.label}: ` : "";
  return {
    id: `pulse-${fingerprint}`,
    group: draft.group,
    kind: draft.kind,
    org: draft.org?.id ?? null,
    orgLabel: draft.org?.label ?? "All organisations",
    orgKind,
    area: draft.area,
    areaName: AREAS[draft.area],
    severity,
    sentence: `${prefix}${where}${draft.sentence}`,
    numbers: draft.numbers,
    reason,
    rate: draft.rate ?? null,
    signals: draft.signals,
    fingerprint,
    revision: stableHash({ numbers: draft.numbers, severity }).slice(0, 12),
    status: "first_snapshot",
    firstSeen: generatedAt,
    caveats,
  };
}

function frictionFor(
  read: Reader,
  org: OrgRef,
  t: PulseThresholds,
  out: Draft[],
): void {
  const id = org.id;
  const push = (draft: Omit<Draft, "org">) => out.push({ ...draft, org });

  // Purchase drafts discarded rather than posted.
  const discards = read.sum("purchase_discards", id, "discards");
  const posted = read.sum(
    "purchase_receipts",
    id,
    "purchases",
    (row) => row.dims.step === "posted",
  );
  if (discards !== null && posted !== null && discards > 0) {
    const ended = discards + posted;
    const rate = rateOf(discards, ended, t.minRateSample);
    const numbers = { discarded: discards, posted, ended };
    if (rate.state === "ok" && rate.rate >= t.highDiscardRate)
      push({
        group: "friction",
        kind: "high_discard_rate",
        area: "workflow:purchase.new",
        severity: "watch",
        sentence: `${discards} of ${ended} purchase drafts that ended in this window were discarded instead of posted (${percent(rate.rate)}).`,
        numbers,
        rate,
        signals: ["purchase_discards", "purchase_receipts"],
      });
    else if (rate.state === "too_little_use")
      push({
        group: "friction",
        kind: "high_discard_rate",
        area: "workflow:purchase.new",
        severity: "info",
        sentence: `${plural(discards, "purchase draft")} discarded and ${posted} posted. Too little use to tell a rate.`,
        numbers,
        rate,
        signals: ["purchase_discards", "purchase_receipts"],
      });
  }

  // Drafts that sit untouched and were never posted.
  const idleByForm = read.by("open_drafts", id, "form", "idle_over_7d");
  const idle30ByForm = read.by("open_drafts", id, "form", "idle_over_30d");
  for (const [form, idle] of [...idleByForm].sort()) {
    if (idle <= 0) continue;
    const known = FORM_WORDS[form];
    const month = idle30ByForm.get(form) ?? 0;
    push({
      group: "friction",
      kind: "drafts_never_posted",
      area: known?.area ?? "infra:threadflo",
      severity: idle >= t.idleDraftsWatch ? "watch" : "info",
      sentence: `${plural(idle, `${known?.words ?? "other"} draft`)} ${idle === 1 ? "has" : "have"} not been touched for over 7 days and ${idle === 1 ? "was" : "were"} never posted${month ? ` (${month} for over 30 days)` : ""}.`,
      numbers: { idle_over_7d: idle, idle_over_30d: month },
      reason: form,
      signals: ["open_drafts"],
    });
  }

  // Slow or failing invoice reading.
  const timedRows = read.rows(
    "invoice_extractions",
    id,
    (row) => (row.n.timed ?? 0) > 0 && row.n.seconds_avg !== null,
  );
  const timed = timedRows.reduce((sum, row) => sum + (row.n.timed ?? 0), 0);
  if (timed > 0) {
    const mean =
      timedRows.reduce(
        (sum, row) => sum + (row.n.seconds_avg ?? 0) * (row.n.timed ?? 0),
        0,
      ) / timed;
    if (mean > t.slowExtractionSeconds) {
      const enough = timed >= t.minTimedSample;
      push({
        group: "friction",
        kind: "slow_extraction",
        area: "step:invoice.processing",
        severity: enough ? "watch" : "info",
        sentence: enough
          ? `Reading an invoice took about ${Math.round(mean)} seconds on average over ${plural(timed, "reading")}.`
          : `${plural(timed, "invoice reading")} took about ${Math.round(mean)} seconds on average. Too little use to tell whether reading is slow.`,
        numbers: { readings_timed: timed, seconds_avg: Math.round(mean) },
        signals: ["invoice_extractions"],
      });
    }
  }
  const readByStatus = read.by(
    "invoice_extractions",
    id,
    "status",
    "extractions",
  );
  const readFailed = readByStatus.get("failed") ?? 0;
  const readDone =
    readFailed +
    (readByStatus.get("ready") ?? 0) +
    (readByStatus.get("needs_review") ?? 0);
  if (readFailed > 0) {
    const rate = rateOf(readFailed, readDone, t.minRateSample);
    const loud = rate.state === "ok" && rate.rate >= t.extractionFailureRate;
    push({
      group: "friction",
      kind: "extraction_failures",
      area: "step:invoice.processing",
      severity: loud ? "watch" : "info",
      sentence:
        rate.state === "ok"
          ? `${readFailed} of ${readDone} invoice readings failed (${percent(rate.rate)}).`
          : `${plural(readFailed, "invoice reading")} failed out of ${readDone}. Too little use to tell a rate.`,
      numbers: { failed: readFailed, finished: readDone },
      rate,
      signals: ["invoice_extractions"],
    });
  }

  // The same failure again and again.
  for (const [klass, count] of [
    ...read.by("ops_errors", id, "class", "errors"),
  ].sort())
    if (count >= t.repeatedFailureCount)
      push({
        group: "friction",
        kind: "repeated_error",
        area: "infra:ops-events",
        severity: "watch",
        sentence: `The same kind of error (${words(klass)}) was logged ${count} times.`,
        numbers: { errors: count },
        reason: klass,
        signals: ["ops_errors"],
      });
  for (const [event, count] of [
    ...read.by(
      "ops_events",
      id,
      "event",
      "events",
      (row) => row.dims.status === "failure",
    ),
  ].sort()) {
    if (count < t.repeatedFailureCount) continue;
    const known = EVENT_WORDS[event];
    push({
      group: "friction",
      kind: "repeated_failure",
      area: known?.area ?? "infra:ops-events",
      severity: "watch",
      sentence: `${known?.words ?? `The step "${words(event)}"`} failed ${count} times.`,
      numbers: { failures: count },
      reason: event,
      signals: ["ops_events"],
    });
  }
  for (const [reason, count] of [
    ...read.by(
      "capture_runs",
      id,
      "reason",
      "runs",
      (row) =>
        row.dims.status === "failed" && row.dims.reason !== "cancelled_by_user",
    ),
  ].sort())
    if (count >= t.repeatedFailureCount)
      push({
        group: "friction",
        kind: "repeated_capture_failure",
        area: "workflow:purchase.invoice-capture",
        severity: "watch",
        sentence: `Photo capture failed ${count} times for the same reason (${words(reason)}).`,
        numbers: { failures: count },
        reason,
        signals: ["capture_runs"],
      });

  // Sync failures, one finding per reason.
  const syncTotal = read.sum("sync_jobs", id, "jobs");
  const syncFailed = new Map<string, number>();
  for (const row of read.rows(
    "sync_jobs",
    id,
    (item) => item.dims.status === "failed",
  )) {
    const key = `${row.dims.provider ?? "none"}|${row.dims.reason ?? "none"}`;
    syncFailed.set(key, (syncFailed.get(key) ?? 0) + (row.n.jobs ?? 0));
  }
  for (const [key, count] of [...syncFailed].sort()) {
    if (count <= 0) continue;
    const [provider, reason] = key.split("|");
    const area: AreaId = provider.startsWith("tally")
      ? "integration:tally"
      : "workflow:bridge.erp-sync";
    const numbers = { failed: count, jobs: syncTotal };
    if (EXPECTED_SYNC_REASONS.has(reason)) {
      push({
        group: "friction",
        kind: "sync_failures",
        area,
        severity: "expected",
        sentence: `${plural(count, "sync job")} of ${syncTotal} failed because Tally was closed or had no company open (${words(reason)}). This is expected: reading pauses and resumes by itself when Tally is opened. Not urgent (decision INT-W01).`,
        numbers,
        reason: key,
        signals: ["sync_jobs"],
        caveats: [
          {
            code: "expected_self_resumes",
            detail:
              "Sending entries to Tally is never resumed without a person, on purpose.",
          },
        ],
      });
      continue;
    }
    const rate = rateOf(count, syncTotal, t.minRateSample);
    const loud =
      count >= t.repeatedFailureCount ||
      (rate.state === "ok" && rate.rate >= t.syncFailureRate);
    push({
      group: "friction",
      kind: "sync_failures",
      area,
      severity: loud ? "watch" : "info",
      sentence: `${plural(count, "sync job")} of ${syncTotal} to ${provider === "none" ? "the books" : providerWords(provider)} failed (${reason === "none" ? "no reason recorded" : words(reason)}).`,
      numbers,
      reason: key,
      rate,
      signals: ["sync_jobs"],
    });
  }
  const cloud = read.by("accounting_events", id, "status", "events");
  const cloudBad =
    (cloud.get("failed") ?? 0) + (cloud.get("requires_review") ?? 0);
  if (cloudBad > 0)
    push({
      group: "friction",
      kind: "cloud_sync_failures",
      area: "integration:accounting.sync",
      severity: cloudBad >= t.repeatedFailureCount ? "watch" : "info",
      sentence: `${plural(cloudBad, "cloud accounting entry", "cloud accounting entries")} failed or ${cloudBad === 1 ? "needs" : "need"} a person to review ${cloudBad === 1 ? "it" : "them"}.`,
      numbers: {
        failed: cloud.get("failed") ?? 0,
        requires_review: cloud.get("requires_review") ?? 0,
      },
      signals: ["accounting_events"],
    });

  // Printing.
  const print = read.by("print_jobs", id, "status", "jobs");
  const printFailed = print.get("failed") ?? 0;
  const printDone = print.get("completed") ?? 0;
  if (printFailed > 0) {
    const rate = rateOf(printFailed, printFailed + printDone, t.minRateSample);
    const loud = rate.state === "ok" && rate.rate >= t.printFailureRate;
    push({
      group: "friction",
      kind: "print_failures",
      area: "workflow:bridge.printing",
      severity: loud ? "watch" : "info",
      sentence:
        rate.state === "ok"
          ? `${printFailed} of ${printFailed + printDone} print jobs failed (${percent(rate.rate)}).`
          : `${plural(printFailed, "print job")} failed and ${printDone} printed. Too little use to tell a rate.`,
      numbers: { failed: printFailed, printed: printDone },
      rate,
      signals: ["print_jobs"],
    });
  }
  const notOut = read.sum(
    "print_jobs",
    id,
    "jobs",
    (row) => row.dims.outcome === "missing",
  );
  if (notOut)
    push({
      group: "friction",
      kind: "print_did_not_come_out",
      area: "workflow:bridge.printing",
      severity: "watch",
      sentence: `Staff said ${plural(notOut, "print job")} did not come out of the printer.`,
      numbers: { missing: notOut },
      signals: ["print_jobs"],
    });

  // Queues that did not drain.
  const waiting = read.by("sync_outboxes", id, "status", "waiting_over_1d");
  const queued =
    (waiting.get("pending") ?? 0) +
    (waiting.get("checking") ?? 0) +
    (waiting.get("queued") ?? 0) +
    (waiting.get("processing") ?? 0);
  if (queued > 0)
    push({
      group: "friction",
      kind: "queue_not_drained",
      area: "workflow:bridge.erp-sync",
      severity: "info",
      sentence: `${plural(queued, "entry", "entries")} ${queued === 1 ? "has" : "have"} waited over a day to reach the books. A queue that waits for Tally is not urgent (decision INT-W01), but it should empty once the computer is on.`,
      numbers: { waiting_over_1d: queued },
      signals: ["sync_outboxes"],
    });
  const blocked =
    (waiting.get("blocked") ?? 0) + (waiting.get("uncertain") ?? 0);
  if (blocked > 0)
    push({
      group: "friction",
      kind: "queue_blocked",
      area: "workflow:bridge.erp-sync",
      severity: "watch",
      sentence: `${plural(blocked, "entry", "entries")} for the books ${blocked === 1 ? "is" : "are"} blocked and will not move until a person looks.`,
      numbers: { blocked },
      signals: ["sync_outboxes"],
    });
  const stuck = new Map<string, { count: number; expected: number }>();
  for (const row of read.rows("stuck_work", id)) {
    const work = row.dims.work ?? "other";
    const entry = stuck.get(work) ?? { count: 0, expected: 0 };
    const items = row.n.items ?? 0;
    entry.count += items;
    if (
      work === "sync_job" &&
      (row.dims.status === "paused" ||
        EXPECTED_SYNC_REASONS.has(row.dims.reason ?? ""))
    )
      entry.expected += items;
    stuck.set(work, entry);
  }
  const STUCK_WORDS: Record<string, { words: string; area: AreaId }> = {
    invoice_upload: { words: "invoice upload", area: "step:invoice.upload" },
    invoice_reading: {
      words: "invoice reading",
      area: "step:invoice.processing",
    },
    capture_run: {
      words: "photo capture",
      area: "workflow:purchase.invoice-capture",
    },
    print_job: { words: "print job", area: "workflow:bridge.printing" },
    sync_job: { words: "sync job", area: "workflow:bridge.erp-sync" },
    photo_cleanup: {
      words: "draft photo clean-up",
      area: "workflow:purchase.new",
    },
  };
  for (const [work, entry] of [...stuck].sort()) {
    if (entry.count <= 0) continue;
    const known = STUCK_WORDS[work];
    const allExpected = entry.expected === entry.count;
    push({
      group: "friction",
      kind: "started_not_finished",
      area: known?.area ?? "infra:threadflo",
      severity: allExpected ? "expected" : "watch",
      sentence: allExpected
        ? `${plural(entry.count, "sync job")} ${entry.count === 1 ? "is" : "are"} paused, waiting for Tally. Expected, not urgent (decision INT-W01).`
        : `${plural(entry.count, known?.words ?? "piece of work", known ? undefined : "pieces of work")} started and never finished.`,
      numbers: { waiting: entry.count, waiting_for_tally: entry.expected },
      reason: work,
      signals: ["stuck_work"],
    });
  }

  // Flows started but not finished.
  const openSales = read.sum(
    "sales_visits",
    id,
    "visits",
    (row) => row.dims.status === "active",
  );
  if (openSales)
    push({
      group: "friction",
      kind: "sales_left_open",
      area: "workflow:sales.sale",
      severity: openSales >= t.unfinishedSalesWatch ? "watch" : "info",
      sentence: `${plural(openSales, "sale")} ${openSales === 1 ? "was" : "were"} started and neither finished nor closed.`,
      numbers: { open: openSales },
      signals: ["sales_visits"],
    });
  const importsOpen = read.sum(
    "master_imports",
    id,
    "imports",
    (row) => row.dims.state === "open",
  );
  if (importsOpen)
    push({
      group: "friction",
      kind: "imports_not_confirmed",
      area: "workflow:masters.item-catalogue",
      severity: "info",
      sentence: `${plural(importsOpen, "file import")} ${importsOpen === 1 ? "was" : "were"} started and not confirmed.`,
      numbers: { open: importsOpen },
      signals: ["master_imports"],
    });
  const rowsToFix = read.sum(
    "master_import_rows",
    id,
    "import_rows",
    (row) => row.dims.state === "correction",
  );
  if (rowsToFix)
    push({
      group: "friction",
      kind: "import_rows_need_correction",
      area: "workflow:masters.item-catalogue",
      severity: "info",
      sentence: `${plural(rowsToFix, "imported row")} still ${rowsToFix === 1 ? "needs" : "need"} a correction before ${rowsToFix === 1 ? "it" : "they"} can be created.`,
      numbers: { rows: rowsToFix },
      signals: ["master_import_rows"],
    });
  const invitesWaiting = read.sum(
    "staff_invitations",
    id,
    "invitations",
    (row) => row.dims.status === "pending" || row.dims.status === "expired",
  );
  if (invitesWaiting)
    push({
      group: "friction",
      kind: "invitations_not_accepted",
      area: "infra:supabase-auth",
      severity: "info",
      sentence: `${plural(invitesWaiting, "staff invitation")} ${invitesWaiting === 1 ? "was" : "were"} never accepted.`,
      numbers: { waiting: invitesWaiting },
      signals: ["staff_invitations"],
    });

  // Searches that find nothing.
  const searches = read.sum("search_results", id, "searches");
  const misses = read.sum("search_results", id, "zero_results");
  if (searches !== null && misses !== null && misses > 0) {
    const rate = rateOf(misses, searches, t.minRateSample);
    if (rate.state === "ok" && rate.rate >= t.searchMissRate)
      push({
        group: "friction",
        kind: "search_misses",
        area: "workflow:inventory.product-search",
        severity: "watch",
        sentence: `${misses} of ${searches} product searches found nothing (${percent(rate.rate)}).`,
        numbers: { searches, zero_results: misses },
        rate,
        signals: ["search_results"],
      });
  }

  // People asking for help.
  const openReports = read.rows(
    "support_reports",
    id,
    (row) => row.dims.status === "open" || row.dims.status === "investigating",
  );
  const reportCount = openReports.reduce(
    (sum, row) => sum + (row.n.reports ?? 0),
    0,
  );
  if (reportCount > 0) {
    const high = openReports.some(
      (row) => row.dims.severity === "high" && (row.n.reports ?? 0) > 0,
    );
    const modules = [
      ...new Set(openReports.map((row) => words(row.dims.module ?? "other"))),
    ].sort();
    push({
      group: "friction",
      kind: "help_reports_open",
      area: "workflow:observability.support-report",
      severity: high ? "urgent" : "watch",
      sentence: `${plural(reportCount, "Need help? report")} ${reportCount === 1 ? "is" : "are"} still open (${modules.join(", ")}).`,
      numbers: { open: reportCount },
      signals: ["support_reports"],
    });
  }

  // Members who never signed in.
  const never = read.sum("sign_ins", id, "never_signed_in");
  const members = read.sum("sign_ins", id, "members");
  if (never && members)
    push({
      group: "friction",
      kind: "members_never_signed_in",
      area: "infra:supabase-auth",
      severity: "info",
      sentence: `${never} of ${plural(members, "member")} ${never === 1 ? "has" : "have"} never signed in.`,
      numbers: { never_signed_in: never, members },
      signals: ["sign_ins"],
    });
}

function healthFor(read: Reader, org: OrgRef, out: Draft[]): void {
  const id = org.id;
  const push = (draft: Omit<Draft, "org" | "group">) =>
    out.push({ ...draft, group: "data_health", org });

  const noStock = read.sum(
    "health_purchase_stock",
    id,
    "without_stock_movement",
  );
  if (noStock)
    push({
      kind: "posted_purchase_without_stock",
      area: "workflow:purchase.inward",
      severity: "watch",
      sentence: `${plural(noStock, "posted purchase")} ${noStock === 1 ? "has" : "have"} no stock coming in against ${noStock === 1 ? "it" : "them"}.`,
      numbers: {
        without_stock_movement: noStock,
        posted: read.sum("health_purchase_stock", id, "posted"),
      },
      signals: ["health_purchase_stock"],
      caveats: [
        {
          code: "unverified",
          detail:
            "A purchase with no stock lines would also show here. A person should open the records.",
        },
      ],
    });

  const money: [string, string, Severity, (n: number) => string][] = [
    [
      "confirmed_without_invoice",
      "sale_without_invoice",
      "watch",
      (n) =>
        `${plural(n, "confirmed sale")} ${n === 1 ? "has" : "have"} no invoice record behind ${n === 1 ? "it" : "them"}.`,
    ],
    [
      "paid_more_than_total",
      "sale_overpaid",
      "watch",
      (n) =>
        `${plural(n, "sale")} ${n === 1 ? "shows" : "show"} more money received than the bill total.`,
    ],
    [
      "returned_more_than_total",
      "sale_over_returned",
      "watch",
      (n) =>
        `${plural(n, "sale")} ${n === 1 ? "shows" : "show"} more returned than was billed.`,
    ],
    [
      "payment_without_sale",
      "payment_without_sale",
      "urgent",
      (n) =>
        `${plural(n, "payment")} ${n === 1 ? "sits" : "sit"} on a sale that was closed without a purchase.`,
    ],
  ];
  for (const [measure, kind, severity, sentence] of money) {
    const count = read.sum("health_sales_money", id, measure);
    if (count)
      push({
        kind,
        area: "workflow:sales.sale",
        severity,
        sentence: sentence(count),
        numbers: {
          [measure]: count,
          sales: read.sum("health_sales_money", id, "visits"),
        },
        signals: ["health_sales_money"],
      });
  }

  const below = read.sum("health_negative_stock", id, "below_zero");
  if (below)
    push({
      kind: "negative_stock",
      area: "module:inventory",
      severity: "urgent",
      sentence: `${plural(below, "stock record")} ${below === 1 ? "shows" : "show"} a quantity below zero.`,
      numbers: {
        below_zero: below,
        stock_records: read.sum("health_negative_stock", id, "stock_records"),
      },
      signals: ["health_negative_stock"],
    });

  const duplicates = read.sum(
    "health_duplicate_purchases",
    id,
    "duplicate_sets",
  );
  if (duplicates)
    push({
      kind: "duplicate_purchase_bills",
      area: "workflow:purchase.inward",
      severity: "watch",
      sentence: `${plural(duplicates, "supplier bill number")} ${duplicates === 1 ? "appears" : "appear"} on more than one purchase from the same supplier.`,
      numbers: {
        duplicate_sets: duplicates,
        extra_records: read.sum(
          "health_duplicate_purchases",
          id,
          "extra_records",
        ),
      },
      signals: ["health_duplicate_purchases"],
      caveats: [
        {
          code: "unverified",
          detail:
            "A supplier may reuse a bill number across years. A person should compare the records.",
        },
      ],
    });

  // Connections that stopped working.
  const bad = new Map<string, number>();
  const quiet = new Map<string, number>();
  for (const row of read.rows("connections", id)) {
    const name = `${row.dims.source ?? "other"}|${row.dims.provider ?? "none"}`;
    const status = row.dims.status ?? "none";
    const count = row.n.connections ?? 0;
    if (
      ["needs_attention", "error", "reconnect_required"].includes(status) &&
      count > 0
    )
      bad.set(name, (bad.get(name) ?? 0) + count);
    else if (
      ["connected", "paired", "active"].includes(status) &&
      (row.n.quiet_over_7d ?? 0) > 0
    )
      quiet.set(name, (quiet.get(name) ?? 0) + (row.n.quiet_over_7d ?? 0));
  }
  const connectionWords = (name: string) => {
    const [source, provider] = name.split("|");
    return source === "bridge_device"
      ? `Bridge computer (${words(provider)})`
      : provider === "none"
        ? words(source)
        : providerWords(provider);
  };
  for (const [name, count] of [...bad].sort())
    push({
      kind: "connection_needs_attention",
      area: "workflow:more.connections",
      severity: "watch",
      sentence: `The ${connectionWords(name)} connection reports a fault and needs someone to reconnect or check it.`,
      numbers: { connections: count },
      reason: name,
      signals: ["connections"],
    });
  for (const [name, count] of [...quiet].sort())
    push({
      kind: "connection_stale",
      area: "workflow:more.connections",
      severity: "watch",
      sentence: `The ${connectionWords(name)} connection says it is connected but has not worked for over 7 days.`,
      numbers: { quiet_over_7d: count },
      reason: name,
      signals: ["connections"],
    });
}

// ---------------------------------------------------------------------------
// Adoption and funnels
// ---------------------------------------------------------------------------

const AREA_SIGNALS: {
  area: AreaId;
  uses: [SignalName, string, Where?][];
}[] = [
  {
    area: "workflow:purchase.invoice-capture",
    uses: [
      ["invoice_uploads", "uploads"],
      ["invoice_extractions", "extractions"],
      ["capture_runs", "runs", (row) => row.dims.mode === "invoice"],
    ],
  },
  {
    area: "workflow:purchase.new",
    uses: [
      ["saved_drafts", "drafts", (row) => row.dims.form === "pe"],
      ["purchase_discards", "discards"],
    ],
  },
  {
    area: "workflow:purchase.inward",
    uses: [["purchase_receipts", "purchases"]],
  },
  { area: "workflow:sales.sale", uses: [["sales_visits", "visits"]] },
  { area: "workflow:sales.orders", uses: [["sales_orders", "orders"]] },
  { area: "workflow:sales.return", uses: [["sales_returns", "documents"]] },
  {
    area: "workflow:production.job-issue",
    uses: [
      [
        "job_work",
        "records",
        (row) =>
          row.dims.step !== "received" && row.dims.step !== "job_completed",
      ],
      ["saved_drafts", "drafts", (row) => row.dims.form === "ji"],
    ],
  },
  {
    area: "workflow:production.job-receive",
    uses: [
      ["job_work", "records", (row) => row.dims.step === "received"],
      ["saved_drafts", "drafts", (row) => row.dims.form === "jr"],
    ],
  },
  {
    area: "workflow:inventory.godown-transfer",
    uses: [
      ["stock_movements", "movements", (row) => row.dims.type === "transfer"],
      ["saved_drafts", "drafts", (row) => row.dims.form === "gt"],
    ],
  },
  {
    area: "workflow:inventory.product-search",
    uses: [["search_results", "searches"]],
  },
  {
    area: "workflow:bridge.erp-sync",
    uses: [
      ["sync_jobs", "jobs"],
      ["accounting_events", "events"],
    ],
  },
  { area: "workflow:bridge.printing", uses: [["print_jobs", "jobs"]] },
  {
    area: "workflow:more.connections",
    uses: [["connections", "created_in_window"]],
  },
  {
    area: "workflow:masters.item-catalogue",
    uses: [["master_imports", "imports"]],
  },
  {
    area: "workflow:observability.support-report",
    uses: [["support_reports", "reports"]],
  },
];

/** Signals whose rows are things people did on a given day. */
const ACTIVITY_SIGNALS: SignalName[] = [
  "ops_events",
  "saved_drafts",
  "purchase_discards",
  "purchase_receipts",
  "invoice_uploads",
  "sales_visits",
  "sales_receipts",
  "sales_orders",
  "sales_returns",
  "job_work",
  "stock_movements",
  "print_jobs",
  "master_imports",
  "support_reports",
];

function adoptionFor(
  read: Reader,
  org: OrgRef,
  windowEndDay: string,
): OrganisationPulse {
  const id = org.id;
  const caveats: Caveat[] = [];

  let activeDays: number | null = null;
  let peopleActive: number | null = null;
  let lastActiveDay: string | null = null;
  if (read.has("people_active")) {
    const row = read.rows(
      "people_active",
      id,
      (item) => item.dims.span === "window",
    )[0];
    activeDays = row?.n.active_days ?? 0;
    peopleActive = row?.n.people ?? 0;
    lastActiveDay = row?.day ?? null;
  } else {
    const days = new Set<string>();
    let any = false;
    for (const name of ACTIVITY_SIGNALS) {
      if (!read.has(name)) continue;
      any = true;
      for (const row of read.rows(name, id))
        if (row.day && Object.values(row.n).some((value) => (value ?? 0) > 0))
          days.add(row.day);
    }
    if (any) {
      activeDays = days.size;
      lastActiveDay = [...days].sort().pop() ?? null;
      caveats.push({
        code: "active_days_from_records",
        detail:
          "Active days are counted from the records in this snapshot, so they are a lower bound. People active is unknown.",
      });
    } else
      caveats.push({
        code: "source_missing",
        detail: "No activity signal is in this snapshot.",
      });
  }

  const areas: AreaUse[] = AREA_SIGNALS.map(({ area, uses }) => {
    let activity: number | null = null;
    for (const [signal, measure, where] of uses)
      activity = addNullable(activity, read.sum(signal, id, measure, where));
    return {
      area,
      name: AREAS[area],
      used: activity === null ? null : activity > 0,
      activity,
    };
  });

  const milestoneRows = read.rows("milestones", id);
  const milestones: MilestoneState[] = MILESTONES.map(({ key, label }) => {
    if (!read.has("milestones"))
      return { key, label, reached: null, day: null, inWindow: false };
    const row = milestoneRows.find((item) => item.dims.milestone === key);
    return {
      key,
      label,
      reached: Boolean(row),
      day: row?.day ?? null,
      inWindow: row?.n.reached_in_window === 1,
    };
  });

  const timedRows = read.rows(
    "invoice_extractions",
    id,
    (row) => (row.n.timed ?? 0) > 0 && row.n.seconds_avg !== null,
  );
  const timed = timedRows.reduce((sum, row) => sum + (row.n.timed ?? 0), 0);
  const numbers: Record<string, number | null> = {
    purchase_drafts_saved: read.sum(
      "saved_drafts",
      id,
      "drafts",
      (row) => row.dims.form === "pe",
    ),
    purchase_drafts_discarded: read.sum("purchase_discards", id, "discards"),
    purchases_posted: read.sum(
      "purchase_receipts",
      id,
      "purchases",
      (row) => row.dims.step === "posted",
    ),
    invoices_read: read.sum(
      "invoice_extractions",
      id,
      "extractions",
      (row) =>
        row.dims.status === "ready" || row.dims.status === "needs_review",
    ),
    invoice_read_seconds_avg: timed
      ? Math.round(
          timedRows.reduce(
            (sum, row) => sum + (row.n.seconds_avg ?? 0) * (row.n.timed ?? 0),
            0,
          ) / timed,
        )
      : null,
    sales_started: read.sum("sales_visits", id, "visits"),
    sales_confirmed: read.sum(
      "sales_visits",
      id,
      "visits",
      (row) => row.dims.status === "confirmed",
    ),
    job_drafts_saved: read.sum(
      "saved_drafts",
      id,
      "drafts",
      (row) => row.dims.form === "ji" || row.dims.form === "jr",
    ),
    jobs_issued: read.sum(
      "job_work",
      id,
      "records",
      (row) => row.dims.step === "issued",
    ),
    jobs_received: read.sum(
      "job_work",
      id,
      "records",
      (row) => row.dims.step === "received",
    ),
    sync_jobs: read.sum("sync_jobs", id, "jobs"),
    sync_jobs_failed: read.sum(
      "sync_jobs",
      id,
      "jobs",
      (row) => row.dims.status === "failed",
    ),
    print_jobs_printed: read.sum(
      "print_jobs",
      id,
      "jobs",
      (row) => row.dims.status === "completed",
    ),
    print_jobs_failed: read.sum(
      "print_jobs",
      id,
      "jobs",
      (row) => row.dims.status === "failed",
    ),
    searches: read.sum("search_results", id, "searches"),
    help_reports: read.sum("support_reports", id, "reports"),
    errors_logged: read.sum("ops_errors", id, "errors"),
  };

  if (org.kind === "unknown")
    caveats.push({
      code: "organisation_unclassified",
      detail:
        "Nobody has said whether this is a real shop. It is not counted as adoption until someone does.",
    });

  return {
    org: id,
    label: org.label,
    kind: org.kind,
    countsAsAdoption: org.kind === "real",
    activeDays,
    peopleActive,
    members:
      read.sum("sign_ins", id, "members") ??
      read.sum("organisations", id, "members"),
    membersSignedIn: read.sum("sign_ins", id, "signed_in"),
    lastActiveDay,
    daysSinceLastActivity: lastActiveDay
      ? Math.max(0, daysBetween(lastActiveDay, windowEndDay))
      : null,
    areas,
    milestones,
    numbers,
    caveats,
  };
}

function buildSteps(
  counts: [string, string, number | null][],
  minimum: number,
): FunnelStep[] {
  return counts.map(([key, label, count], index) => {
    if (index === 0) return { key, label, count, dropFromPrevious: null };
    const previous = counts[index - 1][2];
    let drop: RateState;
    if (count === null || previous === null)
      drop = { state: "unknown", rate: null };
    else if (previous < minimum || count > previous)
      // More at this step than the one before means the steps are not one group of records.
      drop =
        count > previous
          ? { state: "unknown", rate: null }
          : { state: "too_little_use", rate: null };
    else drop = { state: "ok", rate: 1 - count / previous };
    return { key, label, count, dropFromPrevious: drop };
  });
}

const COHORT_CAVEAT: Caveat = {
  code: "not_one_cohort",
  detail:
    "Each step is counted on its own inside the window. The same records are not followed from step to step.",
};

function funnelsFor(read: Reader, org: OrgRef, t: PulseThresholds): Funnel[] {
  const id = org.id;
  const make = (
    key: Funnel["key"],
    label: string,
    area: AreaId,
    counts: [string, string, number | null][],
    side: [string, string, number | null][],
  ): Funnel | null => {
    const all = [...counts, ...side].map((item) => item[2]);
    if (!all.some((count) => (count ?? 0) > 0)) return null;
    const steps = buildSteps(counts, t.minRateSample);
    const show = (count: number | null) => (count === null ? "unknown" : count);
    const main = steps
      .map((step) => `${step.label.toLowerCase()} ${show(step.count)}`)
      .join(", then ");
    const beside = side
      .filter((item) => item[2] !== null && item[2] > 0)
      .map((item) => `${item[1].toLowerCase()} ${item[2]}`)
      .join(", ");
    const tiny = steps.some(
      (step) => step.dropFromPrevious?.state === "too_little_use",
    );
    return {
      key,
      label,
      org: id,
      orgLabel: org.label,
      kind: org.kind,
      area,
      steps,
      side: side.map(([sideKey, sideLabel, count]) => ({
        key: sideKey,
        label: sideLabel,
        count,
      })),
      sentence:
        `${KIND_PREFIX[org.kind]}${org.label}: ${main}.` +
        (beside ? ` Beside it: ${beside}.` : "") +
        (tiny ? " Too little use to tell a drop-off rate." : ""),
      caveats: [COHORT_CAVEAT],
    };
  };
  const visits = (status?: string) =>
    read.sum(
      "sales_visits",
      id,
      "visits",
      status ? (row) => row.dims.status === status : undefined,
    );
  const job = (step: string) =>
    read.sum("job_work", id, "records", (row) => row.dims.step === step);
  const importRows = (state: string) =>
    read.sum(
      "master_import_rows",
      id,
      "import_rows",
      (row) => row.dims.state === state,
    );
  const invites = (status?: string) =>
    read.sum(
      "staff_invitations",
      id,
      "invitations",
      status ? (row) => row.dims.status === status : undefined,
    );
  return [
    make(
      "invoice_to_purchase",
      "Invoice to posted purchase",
      "workflow:purchase.invoice-capture",
      [
        [
          "captured",
          "Invoices uploaded",
          read.sum("invoice_uploads", id, "uploads"),
        ],
        [
          "extracted",
          "Invoices read",
          read.sum(
            "invoice_extractions",
            id,
            "extractions",
            (row) =>
              row.dims.status === "ready" || row.dims.status === "needs_review",
          ),
        ],
        [
          "draft_saved",
          "Purchase drafts saved",
          read.sum(
            "saved_drafts",
            id,
            "drafts",
            (row) => row.dims.form === "pe",
          ),
        ],
        [
          "posted",
          "Purchases posted",
          read.sum(
            "purchase_receipts",
            id,
            "purchases",
            (row) => row.dims.step === "posted",
          ),
        ],
      ],
      [
        [
          "discarded",
          "Drafts discarded",
          read.sum("purchase_discards", id, "discards"),
        ],
        [
          "reading_failed",
          "Readings failed",
          read.sum(
            "invoice_extractions",
            id,
            "extractions",
            (row) => row.dims.status === "failed",
          ),
        ],
      ],
    ),
    make(
      "sale",
      "Sale started to paid",
      "workflow:sales.sale",
      [
        ["started", "Sales started", visits()],
        ["confirmed", "Sales confirmed", visits("confirmed")],
        [
          "paid",
          "Paid in full",
          read.sum(
            "sales_visits",
            id,
            "paid_in_full",
            (row) => row.dims.status === "confirmed",
          ),
        ],
      ],
      [
        ["no_purchase", "Closed without a purchase", visits("no_purchase")],
        ["discarded", "Discarded", visits("discarded")],
        ["left_open", "Left open", visits("active")],
      ],
    ),
    make(
      "job_work",
      "Job drafted to received",
      "workflow:production.job-issue",
      [
        [
          "drafted",
          "Job drafts saved",
          read.sum(
            "saved_drafts",
            id,
            "drafts",
            (row) => row.dims.form === "ji",
          ),
        ],
        ["issued", "Jobs issued", job("issued")],
        ["received", "Jobs received back", job("received")],
      ],
      [["orders", "Production orders created", job("order_created")]],
    ),
    make(
      "onboarding",
      "Getting started: imports and staff",
      "workflow:masters.item-catalogue",
      [
        [
          "import_started",
          "File imports started",
          read.sum("master_imports", id, "imports"),
        ],
        [
          "import_confirmed",
          "File imports confirmed",
          read.sum(
            "master_imports",
            id,
            "imports",
            (row) => row.dims.state === "confirmed",
          ),
        ],
      ],
      [
        ["rows_created", "Rows created", importRows("created")],
        ["rows_existing", "Rows already there", importRows("exists")],
        [
          "rows_to_correct",
          "Rows needing correction",
          importRows("correction"),
        ],
        ["invited", "Staff invited", invites()],
        ["joined", "Staff joined", invites("accepted")],
      ],
    ),
  ].filter((funnel): funnel is Funnel => funnel !== null);
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

export type PulseOptions = {
  /** The snapshot before this one. Findings are compared with it. */
  previous?: PulseSnapshot | null;
  /** First-seen times from an earlier report, keyed by fingerprint, so they survive more than one step back. */
  firstSeen?: Record<string, string>;
  thresholds?: Partial<PulseThresholds>;
  /** The time of reading. Given only to flag an old snapshot; the engine never reads a clock. */
  now?: string;
};

function collectFindings(
  snapshot: PulseSnapshot,
  t: PulseThresholds,
): {
  findings: Finding[];
  organisations: OrganisationPulse[];
  funnels: Funnel[];
} {
  const read = new Reader(snapshot);
  const windowEndDay = indiaDay(
    new Date(Date.parse(snapshot.window.to) - 1).toISOString(),
  );
  const orgs: OrgRef[] = snapshot.organisations.map((org) => ({
    id: org.id,
    label: cleanLabel(org.label, fallbackLabel(org.id)),
    kind: org.kind,
  }));

  const drafts: Draft[] = [];
  const organisations: OrganisationPulse[] = [];
  const funnels: Funnel[] = [];
  for (const org of orgs) {
    organisations.push(adoptionFor(read, org, windowEndDay));
    funnels.push(...funnelsFor(read, org, t));
    frictionFor(read, org, t, drafts);
    healthFor(read, org, drafts);
  }

  // Records that belong to no organisation.
  for (const row of read.rows("health_unattributed", null)) {
    const count = row.n.records ?? 0;
    if (count <= 0) continue;
    const record = row.dims.record ?? "other";
    drafts.push({
      group: "data_health",
      kind: "records_without_organisation",
      org: null,
      area: "infra:threadflo",
      severity: "watch",
      sentence:
        record === "job_receipt_without_job"
          ? `${plural(count, "job receipt")} created in this window ${count === 1 ? "is" : "are"} linked to no job.`
          : `${plural(count, `${words(record)} record`)} created in this window ${count === 1 ? "belongs" : "belong"} to no organisation.`,
      numbers: { records: count },
      reason: record,
      signals: ["health_unattributed"],
    });
  }

  // Adoption.
  const real = organisations.filter((org) => org.countsAsAdoption);
  if (organisations.length > 0 && real.length === 0) {
    const unknown = organisations.filter(
      (org) => org.kind === "unknown",
    ).length;
    drafts.push({
      group: "adoption",
      kind: "no_real_use",
      org: null,
      area: "infra:threadflo",
      severity: "watch",
      sentence: `No real shop used the app in this window. All ${plural(organisations.length, "organisation")} ${organisations.length === 1 ? "is" : "are"} demo, test or not yet confirmed${unknown ? ` (${unknown} not confirmed)` : ""}.`,
      numbers: { organisations: organisations.length, real: 0, unknown },
      signals: ["organisations"],
    });
  }
  for (const org of real) {
    const ref = orgs.find((item) => item.id === org.org)!;
    if (org.activeDays === 0)
      drafts.push({
        group: "adoption",
        kind: "shop_inactive",
        org: ref,
        area: "infra:threadflo",
        severity: "watch",
        sentence: "Nobody recorded anything in this window.",
        numbers: { active_days: 0 },
        signals: ["people_active"],
      });
    else if (
      org.daysSinceLastActivity !== null &&
      org.daysSinceLastActivity >= t.inactiveDays
    )
      drafts.push({
        group: "adoption",
        kind: "shop_inactive",
        org: ref,
        area: "infra:threadflo",
        severity: "watch",
        sentence: `Nothing has been recorded for ${plural(org.daysSinceLastActivity, "day")} (last on ${prettyDay(org.lastActiveDay!)}).`,
        numbers: { days_since_last_activity: org.daysSinceLastActivity },
        signals: ["people_active"],
      });
  }
  if (real.length > 0)
    for (const { area } of AREA_SIGNALS) {
      const states = real.map(
        (org) => org.areas.find((item) => item.area === area)!.used,
      );
      // Unknown for any real shop means we cannot say the area was never used.
      if (states.some((state) => state === null || state === true)) continue;
      drafts.push({
        group: "adoption",
        kind: "area_never_used",
        org: null,
        area,
        severity: "info",
        sentence: `No real shop saved anything in ${AREAS[area]} in this window.`,
        numbers: { real_organisations: real.length, using: 0 },
        signals: AREA_SIGNALS.find((item) => item.area === area)!.uses.map(
          (use) => use[0],
        ),
        caveats: [
          {
            code: "opening_is_not_recorded",
            detail:
              "Opening a screen writes nothing, so this means no record was saved, not that nobody looked.",
          },
        ],
      });
    }

  const findings = drafts.map((draft) =>
    makeFinding(draft, snapshot.generatedAt),
  );
  // Two drafts can share a fingerprint only by a coding slip; keep the first so ids stay unique.
  const unique = new Map<string, Finding>();
  for (const finding of findings)
    if (!unique.has(finding.fingerprint))
      unique.set(finding.fingerprint, finding);
  return { findings: [...unique.values()], organisations, funnels };
}

function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
      Number(b.orgKind === "real") - Number(a.orgKind === "real") ||
      Number(b.rate?.state === "ok") - Number(a.rate?.state === "ok") ||
      a.kind.localeCompare(b.kind) ||
      a.fingerprint.localeCompare(b.fingerprint),
  );
}

function snapshotCaveats(
  snapshot: PulseSnapshot,
  options: PulseOptions,
): Caveat[] {
  const caveats: Caveat[] = [];
  const missing: string[] = [];
  const truncated: string[] = [];
  const read = new Reader(snapshot);
  for (const name of SIGNAL_NAMES) {
    if (!read.has(name)) missing.push(name);
    else if (snapshot.signals[name]?.status === "truncated")
      truncated.push(name);
  }
  if (missing.length)
    caveats.push({
      code: "source_missing",
      detail: `${missing.length} signal(s) are not in this snapshot, so what they would show is unknown, not zero: ${missing.join(", ")}.`,
    });
  if (truncated.length)
    caveats.push({
      code: "source_truncated",
      detail: `${truncated.length} signal(s) hit their row limit, so their totals are a lower bound: ${truncated.join(", ")}.`,
    });
  if (snapshot.synthetic)
    caveats.push({
      code: "synthetic",
      detail: "These numbers are invented for testing. They describe no shop.",
    });
  if (!options.previous)
    caveats.push({
      code: "insufficient_history",
      detail:
        "There is no earlier snapshot, so nothing can be called new or resolved.",
    });
  if (options.now) {
    const age =
      (Date.parse(options.now) - Date.parse(snapshot.generatedAt)) / 3_600_000;
    const limit =
      options.thresholds?.staleSnapshotHours ??
      PULSE_THRESHOLDS.staleSnapshotHours;
    if (Number.isFinite(age) && age > limit)
      caveats.push({
        code: "source_stale",
        detail: `This snapshot was taken ${Math.round(age)} hours before it was read.`,
      });
  }
  const unknown = snapshot.organisations.filter(
    (org) => org.kind === "unknown",
  ).length;
  if (unknown)
    caveats.push({
      code: "organisation_unclassified",
      detail: `${plural(unknown, "organisation")} ${unknown === 1 ? "has" : "have"} no kind (real, demo or test) and ${unknown === 1 ? "is" : "are"} not counted as adoption.`,
    });
  if (
    snapshot.signals.organisations?.status === "ok" &&
    snapshot.organisations.length === 0
  )
    caveats.push({
      code: "no_organisations",
      detail: "The snapshot lists no organisation.",
    });
  return caveats;
}

function buildDigest(
  report: Omit<PulseReport, "digest">,
  note?: string,
): string {
  const lines: string[] = [];
  const from = prettyDay(indiaDay(report.window.from));
  const to = prettyDay(
    indiaDay(new Date(Date.parse(report.window.to) - 1).toISOString()),
  );
  lines.push(`Pilot Pulse: ${from} to ${to} (India time)`);
  if (report.synthetic)
    lines.push(`SYNTHETIC DATA, not a real shop.${note ? ` ${note}` : ""}`);
  const count = (kind: OrganisationKind) =>
    report.organisations.filter((org) => org.kind === kind).length;
  lines.push(
    `Organisations: ${report.organisations.length} (${count("real")} real, ${count("demo")} demo, ${count("test")} test, ${count("unknown")} not confirmed)`,
  );
  lines.push("");
  lines.push("Use");
  if (!report.organisations.length) lines.push("- No organisation is listed.");
  for (const org of report.organisations) {
    const used = org.areas.filter((area) => area.used).map((area) => area.name);
    const reached = org.milestones
      .filter((item) => item.reached)
      .map((item) => item.label);
    const days =
      org.activeDays === null
        ? "active days unknown"
        : `active on ${plural(org.activeDays, "day")}`;
    const people =
      org.peopleActive === null
        ? "people unknown"
        : plural(org.peopleActive, "person", "people");
    const last =
      org.lastActiveDay === null
        ? org.activeDays === 0
          ? "nothing recorded in this window"
          : "last activity unknown"
        : `last on ${prettyDay(org.lastActiveDay)}`;
    lines.push(
      `- ${org.label} (${org.kind === "unknown" ? "not confirmed" : org.kind}${org.countsAsAdoption ? "" : ", not counted as adoption"}): ${days}, ${people}, ${last}.`,
    );
    const notUsed = org.areas
      .filter((area) => area.used === false)
      .map((area) => area.name);
    const usedText =
      used.length === 0
        ? "nothing"
        : used.length <= 5
          ? used.join(", ")
          : `${used.length} of ${org.areas.length} areas` +
            (notUsed.length ? ` (not ${notUsed.join(", ")})` : "");
    lines.push(
      `  Used: ${usedText}. Reached: ${reached.length ? reached.join(", ") : org.milestones.some((item) => item.reached === null) ? "unknown" : "no milestone yet"}.`,
    );
  }
  if (report.funnels.length) {
    lines.push("");
    lines.push(
      "Funnels (steps counted separately, not the same records followed)",
    );
    const realFunnels = report.funnels.filter(
      (funnel) => funnel.kind === "real",
    );
    const shownFunnels = (
      realFunnels.length ? realFunnels : report.funnels
    ).slice(0, 8);
    for (const funnel of shownFunnels)
      lines.push(`- ${funnel.label}. ${funnel.sentence}`);
    if (report.funnels.length > shownFunnels.length)
      lines.push(
        `- and ${report.funnels.length - shownFunnels.length} more in the full report.`,
      );
  }
  const loud = report.findings.filter(
    (finding) => finding.severity === "urgent" || finding.severity === "watch",
  );
  const info = report.findings.filter(
    (finding) =>
      finding.severity === "info" && finding.kind !== "area_never_used",
  );
  const expected = report.findings.filter(
    (finding) => finding.severity === "expected",
  );
  const unused = report.findings.filter(
    (finding) => finding.kind === "area_never_used",
  );
  const mark = (finding: Finding) =>
    finding.status === "new"
      ? " (new)"
      : finding.status === "still_present"
        ? " (still there)"
        : "";
  const show = (title: string, list: Finding[], limit: number) => {
    if (!list.length) return;
    lines.push("");
    lines.push(`${title} (${list.length})`);
    for (const finding of list.slice(0, limit))
      lines.push(
        `- ${finding.severity === "urgent" ? "URGENT. " : ""}${finding.sentence} [${finding.areaName}]${mark(finding)}`,
      );
    if (list.length > limit) lines.push(`- and ${list.length - limit} more.`);
  };
  show("Needs a look", loud, 8);
  show("Worth knowing", info, 6);
  show("Expected, not urgent", expected, 5);
  if (unused.length) {
    lines.push("");
    lines.push(
      `No real shop saved anything in: ${unused.map((finding) => finding.areaName).join(", ")}.`,
    );
  }
  if (!report.findings.length) {
    lines.push("");
    lines.push("Nothing to flag from the signals in this snapshot.");
  }
  if (report.comparedWith) {
    const of = (status: string) =>
      report.findings.filter((finding) => finding.status === status).length;
    const resolved = report.past.filter((item) => item.outcome === "resolved");
    const unsure = report.past.filter((item) => item.outcome === "cannot_tell");
    lines.push("");
    lines.push(
      `Since the snapshot of ${prettyDay(indiaDay(report.comparedWith))}: ${of("new")} new, ${of("still_present")} still there, ${resolved.length} resolved${unsure.length ? `, ${unsure.length} cannot be told (their signal is missing now)` : ""}.`,
    );
    for (const item of resolved.slice(0, 5))
      lines.push(`- Resolved: ${item.sentence}`);
  }
  lines.push("");
  lines.push(
    `Not recorded by the app today (${report.notMeasured.length}): ${report.notMeasured.map((item) => words(item.signal)).join("; ")}.`,
  );
  const shown = report.caveats.filter((caveat) => caveat.code !== "synthetic");
  if (shown.length) {
    lines.push("");
    lines.push("Read with care");
    for (const caveat of shown)
      lines.push(
        // The full list of signal names is in the structured report.
        `- ${caveat.code === "source_missing" || caveat.code === "source_truncated" ? caveat.detail.split(": ")[0] + "." : caveat.detail}`,
      );
  }
  lines.push("");
  lines.push(
    "This is a proposal for the founders. Nothing was changed in HQ or in the app.",
  );
  return lines.join("\n");
}

export function runPilotPulse(
  snapshot: PulseSnapshot,
  options: PulseOptions = {},
): PulseReport {
  const t: PulseThresholds = { ...PULSE_THRESHOLDS, ...options.thresholds };
  const current = collectFindings(snapshot, t);
  const read = new Reader(snapshot);

  const past: PastFinding[] = [];
  let comparedWith: string | null = null;
  if (options.previous) {
    comparedWith = options.previous.generatedAt;
    const before = collectFindings(options.previous, t).findings;
    const beforeBy = new Map(before.map((item) => [item.fingerprint, item]));
    const nowBy = new Set(current.findings.map((item) => item.fingerprint));
    for (const finding of current.findings) {
      const earlier = beforeBy.get(finding.fingerprint);
      finding.status = earlier ? "still_present" : "new";
      finding.firstSeen =
        options.firstSeen?.[finding.fingerprint] ??
        (earlier ? options.previous.generatedAt : snapshot.generatedAt);
    }
    for (const earlier of before) {
      if (nowBy.has(earlier.fingerprint)) continue;
      // Gone is "resolved" only when every signal behind it was read in full again.
      const readable = earlier.signals.every(
        (name) => snapshot.signals[name]?.status === "ok",
      );
      const orgStillListed =
        earlier.org === null ||
        snapshot.organisations.some((org) => org.id === earlier.org);
      past.push({
        fingerprint: earlier.fingerprint,
        kind: earlier.kind,
        org: earlier.org,
        orgLabel: earlier.orgLabel,
        area: earlier.area,
        sentence: earlier.sentence,
        firstSeen:
          options.firstSeen?.[earlier.fingerprint] ??
          options.previous.generatedAt,
        outcome: readable && orgStillListed ? "resolved" : "cannot_tell",
      });
    }
  } else if (options.firstSeen)
    for (const finding of current.findings)
      finding.firstSeen =
        options.firstSeen[finding.fingerprint] ?? finding.firstSeen;

  const findings = sortFindings(current.findings);

  const areas: AreaPulse[] = (Object.keys(AREAS) as AreaId[])
    .map((area) => {
      const mine = findings.filter((finding) => finding.area === area);
      const using = (real: boolean) =>
        current.organisations.filter(
          (org) =>
            org.countsAsAdoption === real &&
            org.areas.some((item) => item.area === area && item.used),
        ).length;
      return {
        area,
        name: AREAS[area],
        realOrganisationsUsing: using(true),
        otherOrganisationsUsing: using(false),
        findings: mine.map((finding) => finding.id),
        worst: mine.length ? mine[0].severity : null,
      };
    })
    .filter(
      (area) =>
        area.findings.length ||
        area.realOrganisationsUsing ||
        area.otherOrganisationsUsing,
    );

  const proposals: HqProposal[] = findings
    .filter(
      (finding) =>
        finding.severity === "urgent" || finding.severity === "watch",
    )
    .map((finding) =>
      outputProposal({
        namespace: "pilot-pulse",
        caseKey: finding.fingerprint,
        revision: finding.revision,
        component: finding.area,
        title: `Pilot Pulse: ${finding.kind.replace(/_/g, " ")}`,
        summary:
          `${finding.sentence} Numbers: ` +
          Object.entries(finding.numbers)
            .map(([key, value]) => `${words(key)} ${value ?? "unknown"}`)
            .join(", ") +
          `. Window ${indiaDay(snapshot.window.from)} to ${indiaDay(snapshot.window.to)}.` +
          (snapshot.synthetic ? " SYNTHETIC DATA." : ""),
        source: null,
      }),
    );

  const caveats = snapshotCaveats(snapshot, options);
  if (!read.has("organisations") && snapshot.organisations.length)
    caveats.push({
      code: "organisations_from_caller",
      detail:
        "The list of organisations was not read; it comes from the rows present and the labels supplied.",
    });

  const body: Omit<PulseReport, "digest"> = {
    agent: "pilot-pulse",
    version: 1,
    synthetic: snapshot.synthetic,
    generatedAt: snapshot.generatedAt,
    window: snapshot.window,
    comparedWith,
    caveats,
    organisations: current.organisations,
    funnels: current.funnels,
    findings,
    past,
    areas,
    notMeasured: SIGNALS_TO_ADD,
    proposals,
    authorizedActions: [],
  };
  return {
    ...body,
    digest: buildDigest(
      body,
      snapshot.note ? cleanLabel(snapshot.note, "", MAX_NOTE) : undefined,
    ),
  };
}
