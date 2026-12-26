/**
 * Agent-to-agent handoffs (INT-AGT-008 item 21, build-for-review).
 *
 * One agent notices something another agent owns (returns see colour
 * complaints that belong to the listing photos; order operations sees a PIN
 * code with repeated RTO that advertising should consider excluding). The
 * sending agent emits a `HandoffInput`; `routeHandoffs` validates it against a
 * fixed registry of allowed routes and produces proposals for the RECEIVING
 * agent's review queue.
 *
 * Nothing here acts. A handoff never changes the receiving agent's output on
 * its own: a person records a `human.review@1` decision (actor, time, verdict)
 * with `reviewHandoff`, and even an accepted handoff carries
 * `authorizedActions: []`. Free text quoted from merchants, customers,
 * suppliers or providers is carried as labelled, sanitised data and never
 * influences the route, kind, subject, status or actions.
 */
import {
  AGENTS,
  cmp,
  DAY_MS,
  isAgentId,
  parseIso,
  sanitizeText,
  sha,
  subjectKey,
  validRecordId,
  validSubject,
  type AgentId,
  type Subject,
  type SubjectKind,
  type UntrustedText,
} from "./shared";

export const HANDOFF_SCHEMA = "threadflo.agent-handoff/v1" as const;
export const HANDOFF_ROUTER_VERSION = "agent-handoffs-v1" as const;
/** The review contract shared with provider reconciliation (docs/architecture/provider-normalizers/06-reconciliation-scenarios.md). */
export const HUMAN_REVIEW_RULE = "human.review@1" as const;

export type HandoffPriority = "today" | "routine";

export type HandoffRoute = {
  from: AgentId;
  to: AgentId;
  kind: string;
  subjects: SubjectKind[];
  /** Why this route exists. Shown to the reviewer; owned by the registry, not by the sender. */
  reason: string;
  /** Proposed next step for the receiving agent's reviewer. `{id}` is replaced with the subject id. */
  nextStep: string;
  priority: HandoffPriority;
  /** Default and maximum life of a handoff on this route. */
  ttlDays: number;
};

/**
 * Allowed routes. A route not listed here is rejected. Adding a route is a
 * reviewed code change, never a runtime decision. TTLs and priorities are this
 * module's choice, not calibrated on real data.
 */
export const HANDOFF_ROUTES: readonly HandoffRoute[] = [
  {
    from: "returns-insight",
    to: "listing-studio",
    kind: "photo_misleads_colour",
    subjects: ["product", "variant"],
    reason:
      "Customer returns for this item cite a colour different from the photo.",
    nextStep:
      "Review the listing photos and colour name for {id} against the physical piece.",
    priority: "routine",
    ttlDays: 21,
  },
  {
    from: "returns-insight",
    to: "listing-studio",
    kind: "size_chart_suspect",
    subjects: ["product", "variant"],
    reason:
      "Customer returns for this item cite fit (runs small or large) above the review share.",
    nextStep:
      "Check the size chart and recorded garment measurements for {id}.",
    priority: "routine",
    ttlDays: 21,
  },
  {
    from: "order-operations",
    to: "advertising",
    kind: "exclude_pincode_high_rto",
    subjects: ["pincode"],
    reason: "Orders to this PIN code have repeatedly come back as courier RTO.",
    nextStep:
      "Consider excluding PIN code {id} from paid campaign targeting; a person decides.",
    priority: "routine",
    ttlDays: 30,
  },
  {
    from: "festive-planner",
    to: "karigar-planner",
    kind: "festival_quantity",
    subjects: ["product", "variant"],
    reason:
      "A festival plan has a merchant-stated quantity still to make for this item.",
    nextStep:
      "Check karigar capacity and material for the festival quantity on {id}.",
    priority: "today",
    ttlDays: 14,
  },
  {
    from: "festive-planner",
    to: "advertising",
    kind: "promotable_window",
    subjects: ["product", "variant"],
    reason: "This item has stock or cover inside a festival selling window.",
    nextStep:
      "Consider {id} for festival creative while the selling window is open.",
    priority: "routine",
    ttlDays: 14,
  },
  {
    from: "product-stock",
    to: "dead-stock-rescue",
    kind: "slow_mover",
    subjects: ["product", "variant"],
    reason:
      "This item has available stock and no recorded sales over the review period.",
    nextStep:
      "Review {id} for a rescue option (bundle, wholesale lot, re-shoot); a person decides.",
    priority: "routine",
    ttlDays: 30,
  },
  {
    from: "cash-reconciliation",
    to: "buyer-followup",
    kind: "overdue_receivable",
    subjects: ["buyer"],
    reason:
      "Recorded invoices for this buyer are past their due date with a balance outstanding.",
    nextStep:
      "Prepare a payment-reminder draft for buyer {id} for staff to review and send themselves.",
    priority: "today",
    ttlDays: 7,
  },
  {
    from: "connection-health",
    to: "books-posting",
    kind: "tally_offline",
    subjects: ["connection"],
    reason:
      "The Tally bridge or Tally itself is not reachable; queued entries wait. Offline Tally queues are not urgent (INT-W01).",
    nextStep:
      "Hold posting proposals for {id} until the connection is back; no resend is needed.",
    priority: "routine",
    ttlDays: 7,
  },
  {
    from: "customer-assistance",
    to: "order-operations",
    kind: "staff_flagged_issue",
    subjects: ["order"],
    reason:
      "Staff flagged an issue on this order while drafting a customer reply.",
    nextStep: "Review order {id} with the staff note attached as quoted text.",
    priority: "today",
    ttlDays: 3,
  },
  {
    from: "listing-studio",
    to: "product-stock",
    kind: "variant_mapping_missing",
    subjects: ["variant"],
    reason:
      "A colourway has no verified one-to-one Shopify variant mapping (INT-CORE-002).",
    nextStep:
      "Verify or create the one-to-one mapping for {id}; never pool variants.",
    priority: "routine",
    ttlDays: 21,
  },
  {
    from: "karigar-planner",
    to: "festive-planner",
    kind: "capacity_short_for_event",
    subjects: ["product", "variant", "karigar"],
    reason:
      "Planned production for this item does not finish before its festival need-by date.",
    nextStep:
      "Review the festival milestones for {id} against the karigar plan.",
    priority: "today",
    ttlDays: 14,
  },
];

export const routeKey = (from: string, to: string, kind: string) =>
  `${from}>${to}:${kind}`;
const ROUTE_INDEX = new Map(
  HANDOFF_ROUTES.map((r) => [routeKey(r.from, r.to, r.kind), r]),
);
export const findRoute = (from: string, to: string, kind: string) =>
  ROUTE_INDEX.get(routeKey(from, to, kind)) ?? null;

export type EvidenceRef = {
  /** Record type in the sending agent's result, e.g. "return", "case", "invoice", "job". */
  kind: string;
  /** Record id. An id, never prose. */
  id: string;
};

export type QuotedText = { origin: UntrustedText["origin"]; text: string };

/** What a sending agent emits. */
export type HandoffInput = {
  from: string;
  to: string;
  kind: string;
  subject: Subject;
  evidence: EvidenceRef[];
  /** Fingerprint and revision of the sending agent's case the handoff came from. */
  source: { fingerprint: string; revision: string };
  createdAt: string;
  /** Optional; capped at the route's TTL. */
  expiresAt?: string;
  /** Free text from people or providers. Untrusted data, carried for the reviewer only. */
  quotes?: QuotedText[];
};

export type HandoffStatus =
  | "pending_review"
  | "parked_receiver_not_built"
  | "held_cycle"
  | "accepted"
  | "rejected"
  | "expired";

export type HumanReview = {
  rule: typeof HUMAN_REVIEW_RULE;
  actor: string;
  at: string;
  verdict: "accepted" | "rejected";
  /** Revision the reviewer saw; must match the handoff's current revision. */
  revision: string;
  note: UntrustedText | null;
};

export type Handoff = {
  schema: typeof HANDOFF_SCHEMA;
  /** Stable per route + subject. */
  fingerprint: string;
  /** Changes when evidence or sources change. */
  revision: string;
  from: AgentId;
  to: AgentId;
  kind: string;
  subject: Subject;
  evidence: EvidenceRef[];
  reason: string;
  proposedNextStep: string;
  priority: HandoffPriority;
  /** Review queue of the receiving agent. */
  queue: `${AgentId}.review`;
  status: HandoffStatus;
  /** Number of distinct source cases collapsed into this handoff. */
  count: number;
  sources: { fingerprint: string; revision: string; createdAt: string }[];
  firstSeenAt: string;
  lastSeenAt: string;
  expiresAt: string;
  untrusted: UntrustedText[];
  review: HumanReview | null;
  autoApply: false;
  authorizedActions: [];
};

export type RejectionCode =
  | "invalid_input"
  | "unknown_agent"
  | "self_loop"
  | "unknown_route"
  | "subject_kind_not_allowed"
  | "invalid_subject"
  | "evidence_missing"
  | "invalid_evidence_ref"
  | "invalid_source"
  | "invalid_date"
  | "expired";

export type Rejection = { index: number; code: RejectionCode; detail: string };

export type Cycle = {
  subject: Subject;
  /** Agents in order, first repeated at the end: ["a", "b", "a"]. */
  path: AgentId[];
  /** Fingerprint of the handoff that closed the cycle and was held. */
  heldFingerprint: string;
};

export type RouterResult = {
  version: typeof HANDOFF_ROUTER_VERSION;
  asOf: string;
  handoffs: Handoff[];
  rejected: Rejection[];
  /** Inputs identical to one already seen (same route, subject and source revision). */
  duplicatesDropped: number;
  cycles: Cycle[];
  /** Per receiving agent: pending handoffs waiting for review. */
  queues: { agent: AgentId; pending: number }[];
  authorizedActions: [];
};

const MAX_EVIDENCE = 50;
const MAX_QUOTES = 5;

function reject(index: number, code: RejectionCode, detail: string): Rejection {
  return { index, code, detail };
}

function validate(input: HandoffInput, index: number, asOfMs: number) {
  if (!input || typeof input !== "object")
    return { error: reject(index, "invalid_input", "not an object") };
  const { from, to, kind } = input;
  if (!isAgentId(from) || !isAgentId(to))
    return {
      error: reject(index, "unknown_agent", `${String(from)} → ${String(to)}`),
    };
  if (from === to)
    return { error: reject(index, "self_loop", `${from} → ${to}`) };
  const route = typeof kind === "string" ? findRoute(from, to, kind) : null;
  if (!route)
    return {
      error: reject(index, "unknown_route", routeKey(from, to, String(kind))),
    };
  if (!validSubject(input.subject))
    return {
      error: reject(index, "invalid_subject", "subject is not a valid id"),
    };
  if (!route.subjects.includes(input.subject.kind))
    return {
      error: reject(
        index,
        "subject_kind_not_allowed",
        `${input.subject.kind} on ${routeKey(from, to, kind)}`,
      ),
    };
  if (!Array.isArray(input.evidence) || input.evidence.length === 0)
    return {
      error: reject(
        index,
        "evidence_missing",
        "a handoff must cite at least one record",
      ),
    };
  if (
    input.evidence.length > MAX_EVIDENCE ||
    !input.evidence.every(
      (e) => e && validRecordId(e.kind) && validRecordId(e.id),
    )
  )
    return {
      error: reject(
        index,
        "invalid_evidence_ref",
        "evidence refs must be record ids",
      ),
    };
  if (
    !input.source ||
    !validRecordId(input.source.fingerprint) ||
    !validRecordId(input.source.revision)
  )
    return {
      error: reject(
        index,
        "invalid_source",
        "source fingerprint and revision are required",
      ),
    };
  const created = parseIso(input.createdAt);
  if (created === null)
    return { error: reject(index, "invalid_date", "createdAt") };
  const cap = created + route.ttlDays * DAY_MS;
  let expires = cap;
  if (input.expiresAt !== undefined) {
    const e = parseIso(input.expiresAt);
    if (e === null || e <= created)
      return { error: reject(index, "invalid_date", "expiresAt") };
    expires = Math.min(e, cap);
  }
  if (expires <= asOfMs)
    return { error: reject(index, "expired", new Date(expires).toISOString()) };
  return { route, created, expires };
}

const evKey = (e: EvidenceRef) => `${e.kind}:${e.id}`;

const ORIGINS = [
  "merchant",
  "customer",
  "supplier",
  "staff",
  "provider",
] as const;

/** Add sanitised quotes, de-duplicated, at most MAX_QUOTES per handoff, in a stable (sorted) order. */
function mergeQuotes(into: UntrustedText[], quotes: QuotedText[] | undefined) {
  for (const q of (quotes ?? []).slice(0, MAX_QUOTES)) {
    const origin = ORIGINS.includes(q?.origin as UntrustedText["origin"])
      ? q.origin
      : "customer";
    const clean = sanitizeText(q?.text);
    if (!clean.text) continue;
    if (into.some((u) => u.text === clean.text && u.origin === origin))
      continue;
    into.push({ origin, ...clean });
  }
  // Sort then cap, so the kept quotes do not depend on arrival order.
  into.sort((a, b) => cmp(a.origin, b.origin) || cmp(a.text, b.text));
  into.splice(MAX_QUOTES);
}

/**
 * Validate, de-duplicate, collapse and cycle-check a batch of handoffs.
 * `open` is the list of handoffs already pending in review queues (from an
 * earlier run); they take part in cycle detection and collapsing, so a repeat
 * of an open handoff increments its count instead of creating a new one.
 */
export function routeHandoffs(
  inputs: HandoffInput[],
  options: { asOf: string; open?: Handoff[] },
): RouterResult {
  const asOfMs = parseIso(options.asOf);
  if (asOfMs === null) throw new Error("asOf must be an ISO date or date-time");
  const rejected: Rejection[] = [];
  let duplicatesDropped = 0;

  type Acc = {
    route: HandoffRoute;
    subject: Subject;
    evidence: Map<string, EvidenceRef>;
    sources: Map<
      string,
      { fingerprint: string; revision: string; createdAt: string; ms: number }
    >;
    expires: number;
    untrusted: UntrustedText[];
  };
  const acc = new Map<string, Acc>();

  const seed = (h: Handoff) => {
    const route = findRoute(h.from, h.to, h.kind);
    if (!route || h.status === "rejected" || h.status === "accepted") return;
    const exp = parseIso(h.expiresAt);
    if (exp === null || exp <= asOfMs) return;
    acc.set(h.fingerprint, {
      route,
      subject: h.subject,
      evidence: new Map(h.evidence.map((e) => [evKey(e), e])),
      sources: new Map(
        h.sources.map((s) => [
          `${s.fingerprint}@${s.revision}`,
          { ...s, ms: parseIso(s.createdAt) ?? asOfMs },
        ]),
      ),
      expires: exp,
      untrusted: [...h.untrusted],
    });
  };
  for (const h of options.open ?? []) seed(h);

  // Deterministic order: createdAt, then route, subject and source.
  const ordered = inputs
    .map((input, index) => ({ input, index }))
    .sort((a, b) => {
      const ta = parseIso(a.input?.createdAt) ?? 0;
      const tb = parseIso(b.input?.createdAt) ?? 0;
      return ta - tb || a.index - b.index;
    });

  const arrival: string[] = [...acc.keys()];
  for (const { input, index } of ordered) {
    const v = validate(input, index, asOfMs);
    if ("error" in v) {
      rejected.push(v.error!);
      continue;
    }
    const { route, created, expires } = v;
    const subject: Subject = { kind: input.subject.kind, id: input.subject.id };
    const fingerprint = sha([
      HANDOFF_SCHEMA,
      route.from,
      route.to,
      route.kind,
      subject.kind,
      subject.id,
    ]);
    const sourceKey = `${input.source.fingerprint}@${input.source.revision}`;
    let entry = acc.get(fingerprint);
    if (entry?.sources.has(sourceKey)) {
      // Same source case and revision: not a new handoff. Keep any quoted text it carried.
      duplicatesDropped += 1;
      mergeQuotes(entry.untrusted, input.quotes);
      continue;
    }
    if (!entry) {
      entry = {
        route,
        subject,
        evidence: new Map(),
        sources: new Map(),
        expires,
        untrusted: [],
      };
      acc.set(fingerprint, entry);
      arrival.push(fingerprint);
    }
    // A newer revision of the same source case replaces the older one rather than counting twice.
    for (const [k, s] of entry.sources)
      if (s.fingerprint === input.source.fingerprint) entry.sources.delete(k);
    entry.sources.set(sourceKey, {
      fingerprint: input.source.fingerprint,
      revision: input.source.revision,
      createdAt: input.createdAt,
      ms: created,
    });
    for (const e of input.evidence)
      entry.evidence.set(evKey(e), { kind: e.kind, id: e.id });
    entry.expires = Math.max(entry.expires, expires);
    mergeQuotes(entry.untrusted, input.quotes);
  }

  // Cycle detection per subject over the routed edges, in arrival order.
  // The edge that closes a cycle is held for a person; earlier edges stay pending.
  const cycles: Cycle[] = [];
  const held = new Set<string>();
  const edgesBySubject = new Map<string, Map<AgentId, Set<AgentId>>>();
  const pathBetween = (
    graph: Map<AgentId, Set<AgentId>>,
    start: AgentId,
    goal: AgentId,
  ): AgentId[] | null => {
    const queue: AgentId[][] = [[start]];
    const seen = new Set<AgentId>([start]);
    while (queue.length) {
      const path = queue.shift()!;
      const last = path[path.length - 1];
      if (last === goal) return path;
      for (const next of [...(graph.get(last) ?? [])].sort()) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push([...path, next]);
      }
    }
    return null;
  };
  for (const fp of arrival) {
    const e = acc.get(fp)!;
    const key = subjectKey(e.subject);
    const graph = edgesBySubject.get(key) ?? new Map<AgentId, Set<AgentId>>();
    edgesBySubject.set(key, graph);
    const back = pathBetween(graph, e.route.to, e.route.from);
    if (back) {
      held.add(fp);
      cycles.push({
        subject: e.subject,
        path: [e.route.from, ...back],
        heldFingerprint: fp,
      });
      continue;
    }
    const out = graph.get(e.route.from) ?? new Set<AgentId>();
    out.add(e.route.to);
    graph.set(e.route.from, out);
  }

  const handoffs: Handoff[] = [];
  for (const fp of arrival) {
    const e = acc.get(fp)!;
    const sources = [...e.sources.values()].sort(
      (a, b) => a.ms - b.ms || cmp(a.fingerprint, b.fingerprint),
    );
    const evidence = [...e.evidence.values()].sort((a, b) =>
      cmp(evKey(a), evKey(b)),
    );
    const status: HandoffStatus = held.has(fp)
      ? "held_cycle"
      : AGENTS[e.route.to].availability === "not_built"
        ? "parked_receiver_not_built"
        : "pending_review";
    handoffs.push({
      schema: HANDOFF_SCHEMA,
      fingerprint: fp,
      revision: sha([
        evidence.map(evKey),
        sources.map((s) => `${s.fingerprint}@${s.revision}`),
      ]).slice(0, 16),
      from: e.route.from,
      to: e.route.to,
      kind: e.route.kind,
      subject: e.subject,
      evidence,
      reason: e.route.reason,
      proposedNextStep: e.route.nextStep.replace("{id}", e.subject.id),
      priority: e.route.priority,
      queue: `${e.route.to}.review`,
      status,
      count: sources.length,
      sources: sources.map(({ ms: _ms, ...s }) => s),
      firstSeenAt: sources[0].createdAt,
      lastSeenAt: sources[sources.length - 1].createdAt,
      expiresAt: new Date(e.expires).toISOString(),
      untrusted: e.untrusted,
      review: null,
      autoApply: false,
      authorizedActions: [],
    });
  }
  handoffs.sort(
    (a, b) =>
      cmp(a.to, b.to) ||
      Number(a.priority !== "today") - Number(b.priority !== "today") ||
      b.count - a.count ||
      cmp(a.fingerprint, b.fingerprint),
  );
  const pending = new Map<AgentId, number>();
  for (const h of handoffs)
    if (h.status === "pending_review")
      pending.set(h.to, (pending.get(h.to) ?? 0) + 1);

  return {
    version: HANDOFF_ROUTER_VERSION,
    asOf: options.asOf,
    handoffs,
    rejected: rejected.sort((a, b) => a.index - b.index),
    duplicatesDropped,
    cycles,
    queues: [...pending.entries()]
      .map(([agent, n]) => ({ agent, pending: n }))
      .sort((a, b) => cmp(a.agent, b.agent)),
    authorizedActions: [],
  };
}

export type ReviewDecision = {
  rule: typeof HUMAN_REVIEW_RULE;
  actor: string;
  at: string;
  verdict: "accepted" | "rejected";
  revision: string;
  note?: string;
};

/**
 * Record a person's decision on one handoff. Returns a new handoff; never
 * mutates the input. Acceptance means only that the receiving agent may use
 * the handoff as an input on its next run; it authorises no action.
 */
export function reviewHandoff(
  handoff: Handoff,
  decision: ReviewDecision,
): { ok: true; handoff: Handoff } | { ok: false; reason: string } {
  if (decision.rule !== HUMAN_REVIEW_RULE)
    return { ok: false, reason: "review_rule_required" };
  if (typeof decision.actor !== "string" || !decision.actor.trim())
    return { ok: false, reason: "actor_required" };
  const at = parseIso(decision.at);
  if (at === null) return { ok: false, reason: "invalid_time" };
  if (decision.verdict !== "accepted" && decision.verdict !== "rejected")
    return { ok: false, reason: "invalid_verdict" };
  if (
    !["pending_review", "held_cycle", "parked_receiver_not_built"].includes(
      handoff.status,
    )
  )
    return { ok: false, reason: `not_reviewable:${handoff.status}` };
  if (decision.revision !== handoff.revision)
    return { ok: false, reason: "stale_revision" };
  const expires = parseIso(handoff.expiresAt);
  if (expires === null || at >= expires)
    return { ok: false, reason: "expired" };
  if (
    handoff.status === "parked_receiver_not_built" &&
    decision.verdict === "accepted"
  )
    return { ok: false, reason: "receiver_not_built" };
  const note = decision.note
    ? { origin: "staff" as const, ...sanitizeText(decision.note) }
    : null;
  return {
    ok: true,
    handoff: {
      ...handoff,
      status: decision.verdict,
      review: {
        rule: HUMAN_REVIEW_RULE,
        actor: decision.actor.trim(),
        at: decision.at,
        verdict: decision.verdict,
        revision: decision.revision,
        note,
      },
      autoApply: false,
      authorizedActions: [],
    },
  };
}

/** Mark handoffs whose expiry has passed. Pure; returns new objects. */
export function expireHandoffs(handoffs: Handoff[], asOf: string): Handoff[] {
  const now = parseIso(asOf);
  if (now === null) throw new Error("asOf must be an ISO date or date-time");
  return handoffs.map((h) => {
    const e = parseIso(h.expiresAt);
    return (h.status === "pending_review" ||
      h.status === "held_cycle" ||
      h.status === "parked_receiver_not_built") &&
      e !== null &&
      e <= now
      ? { ...h, status: "expired" as const }
      : h;
  });
}
