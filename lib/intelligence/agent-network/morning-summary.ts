/**
 * Morning summary engine (INT-AGT-008 item 23, build-for-review).
 *
 * Builds one short, deterministic digest for the owner from the day's agent
 * proposals, handoffs, abstentions and key numbers. It is an engine only: no
 * screen (the owner deferred the frontend), no sending, no scheduling. The
 * same input always yields the same JSON and text.
 *
 * Section order (fixed):
 *   1. decisions   – needs your decision today
 *   2. money       – cash expected and overdue receivables
 *   3. orders      – orders at risk
 *   4. production  – production and festival deadlines
 *   5. listings    – listings ready for review
 *   6. data_asks   – what is missing (from the abstention explainer)
 *
 * Item order inside a section: severity (blocking, high, medium, low), then
 * due date (earliest first, undated last), then amount (largest first,
 * unknown last), then agent and fingerprint. Data asks keep the explainer's
 * rank. Money lines are ordered cash-expected, total overdue, then buyers by
 * overdue amount.
 */
import {
  aggregateDataAsks,
  type AbstentionInput,
} from "./abstention-explainer";
import type { Handoff } from "./handoffs";
import {
  AGENTS,
  cmp,
  formatPaise,
  isAgentId,
  parseIso,
  sanitizeText,
  subjectKey,
  validRecordId,
  validSubject,
  type Subject,
} from "./shared";

export const MORNING_SUMMARY_SCHEMA = "threadflo.morning-summary/v1" as const;
export const MORNING_SUMMARY_VERSION = "morning-summary-v1" as const;

export const SEVERITIES = ["blocking", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];
const SEVERITY_RANK: Record<Severity, number> = {
  blocking: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const TOPICS = [
  "decision",
  "money",
  "order_risk",
  "production_deadline",
  "festival_deadline",
  "listing_review",
  "info",
] as const;
export type Topic = (typeof TOPICS)[number];

/** Generic proposal shape any agent result can be adapted to. */
export type DigestProposal = {
  agent: string;
  fingerprint: string;
  revision?: string;
  topic: Topic;
  /** One line of engine text. Treated as untrusted (it may quote a customer or supplier). */
  title: string;
  subject: Subject;
  severity: Severity;
  dueDate?: string | null;
  amountPaise?: number | null;
  /** Policy says this is never urgent (for example an offline Tally queue, INT-W01). */
  notUrgent?: boolean;
};

export type Receivable = {
  buyerId: string;
  overduePaise: number;
  oldestDueDate: string | null;
};

export type MorningInput = {
  businessId: string;
  /** Business date, YYYY-MM-DD. */
  date: string;
  proposals: DigestProposal[];
  handoffs: Handoff[];
  abstentions: AbstentionInput[];
  numbers: {
    /** null or absent = unknown, never zero. */
    cashExpectedTodayPaise?: number | null;
    cashExpectedSource?: string;
    /** null or absent = receivables not readable (permission or source missing). */
    receivables?: Receivable[] | null;
  };
};

export type MorningOptions = {
  language?: "en" | "en+hi";
  /** Items shown per section before "and N more". Default 5, clamped 1–10. */
  maxItemsPerSection?: number;
  /** Item lines across the whole digest. Default 25, clamped 6–60. Headings and "more" lines do not count. */
  maxLines?: number;
  /** Characters per item line. Default 120, clamped 60–200. The reference is never cut. */
  maxLineChars?: number;
};

export type SectionId =
  "decisions" | "money" | "orders" | "production" | "listings" | "data_asks";

export const HEADINGS: Record<SectionId, { en: string; hi: string }> = {
  decisions: { en: "Needs your decision today", hi: "आज आपके निर्णय के लिए" },
  money: {
    en: "Money: cash expected and overdue receivables",
    hi: "पैसा: आने वाली रकम और बकाया",
  },
  orders: { en: "Orders at risk", hi: "जोखिम वाले ऑर्डर" },
  production: {
    en: "Production and festival deadlines",
    hi: "उत्पादन और त्योहार की समय-सीमा",
  },
  listings: {
    en: "Listings ready for review",
    hi: "समीक्षा के लिए तैयार लिस्टिंग",
  },
  data_asks: {
    en: "Data asks: what would let agents answer more",
    hi: "ज़रूरी जानकारी",
  },
};
export const TITLE = { en: "Morning summary", hi: "सुबह का सारांश" };

export type DigestItem = {
  line: string;
  ref: { kind: Subject["kind"] | "ask" | "metric"; id: string };
  severity: Severity;
  agents: string[];
  fingerprint: string;
  dueDate: string | null;
  amountPaise: number | null;
};

export type DigestSection = {
  id: SectionId;
  heading: string;
  headingHi: string | null;
  items: DigestItem[];
  /** Items left out by the per-section or whole-digest limit. */
  more: number;
  note: string | null;
};

export type MorningSummary = {
  schema: typeof MORNING_SUMMARY_SCHEMA;
  version: typeof MORNING_SUMMARY_VERSION;
  businessId: string;
  date: string;
  language: "en" | "en+hi";
  sections: DigestSection[];
  counts: {
    proposalsIn: number;
    proposalsInvalid: number;
    infoDropped: number;
    duplicatesMerged: number;
    handoffsPendingRoutine: number;
    decisionsNotDueToday: number;
  };
  limits: {
    maxItemsPerSection: number;
    maxLines: number;
    maxLineChars: number;
  };
  text: string;
  delivery: "none";
  authorizedActions: [];
};

const clamp = (v: number | undefined, def: number, lo: number, hi: number) =>
  Number.isFinite(v)
    ? Math.min(hi, Math.max(lo, Math.trunc(v as number)))
    : def;

type Draft = Omit<DigestItem, "line"> & {
  title: string;
  section: SectionId;
  order: number;
};

function fit(title: string, suffix: string, max: number): string {
  const room = max - Array.from(suffix).length - 2;
  const chars = Array.from(title);
  const body =
    chars.length > room
      ? `${chars.slice(0, Math.max(1, room - 1)).join("")}…`
      : title;
  return `${body}${suffix}`;
}

const kindLabel = (kind: string) => kind.replace(/_/g, " ");
const agentTitle = (id: string) => (isAgentId(id) ? AGENTS[id].title : id);

export function buildMorningSummary(
  input: MorningInput,
  options: MorningOptions = {},
): MorningSummary {
  const today = parseIso(input.date);
  if (today === null || !/^\d{4}-\d{2}-\d{2}$/.test(input.date))
    throw new Error("date must be YYYY-MM-DD");
  const language = options.language === "en+hi" ? "en+hi" : "en";
  const limits = {
    maxItemsPerSection: clamp(options.maxItemsPerSection, 5, 1, 10),
    maxLines: clamp(options.maxLines, 25, 6, 60),
    maxLineChars: clamp(options.maxLineChars, 120, 60, 200),
  };
  const drafts: Draft[] = [];
  let proposalsInvalid = 0;
  let infoDropped = 0;
  let decisionsNotDueToday = 0;

  for (const p of input.proposals ?? []) {
    const valid =
      p &&
      typeof p.agent === "string" &&
      validRecordId(p.fingerprint) &&
      (TOPICS as readonly string[]).includes(p.topic) &&
      (SEVERITIES as readonly string[]).includes(p.severity) &&
      validSubject(p.subject) &&
      (p.amountPaise === undefined ||
        p.amountPaise === null ||
        Number.isSafeInteger(p.amountPaise)) &&
      (p.dueDate === undefined ||
        p.dueDate === null ||
        parseIso(p.dueDate) !== null);
    if (!valid) {
      proposalsInvalid += 1;
      continue;
    }
    if (p.topic === "info") {
      infoDropped += 1;
      continue;
    }
    const title = sanitizeText(p.title, 200).text || kindLabel(p.topic);
    const severity: Severity = p.notUrgent ? "low" : p.severity;
    const due = p.dueDate ? parseIso(p.dueDate) : null;
    let section: SectionId;
    switch (p.topic) {
      case "decision": {
        const dueToday = due !== null && due <= today;
        const pressing = severity === "blocking" || severity === "high";
        if (p.notUrgent || (!dueToday && !pressing)) {
          decisionsNotDueToday += 1;
          continue;
        }
        section = "decisions";
        break;
      }
      case "money":
        section = "money";
        break;
      case "order_risk":
        section = "orders";
        break;
      case "production_deadline":
      case "festival_deadline":
        section = "production";
        break;
      default:
        section = "listings";
    }
    drafts.push({
      section,
      title,
      ref: { kind: p.subject.kind, id: p.subject.id },
      severity,
      agents: [sanitizeText(p.agent, 40).text],
      fingerprint: p.fingerprint,
      dueDate: p.dueDate ? p.dueDate.slice(0, 10) : null,
      amountPaise: p.amountPaise ?? null,
      order: 0,
    });
  }

  // Handoffs: pending, today-priority handoffs need a person today; routine ones are counted.
  let handoffsPendingRoutine = 0;
  for (const h of input.handoffs ?? []) {
    if (h.status !== "pending_review") continue;
    if (h.priority !== "today") {
      handoffsPendingRoutine += 1;
      continue;
    }
    drafts.push({
      section: "decisions",
      title: `${agentTitle(h.to)} to review: ${kindLabel(h.kind)} (from ${agentTitle(h.from)}${h.count > 1 ? `, ×${h.count}` : ""})`,
      ref: { kind: h.subject.kind, id: h.subject.id },
      severity: "high",
      agents: [h.from, h.to],
      fingerprint: h.fingerprint,
      dueDate: h.expiresAt.slice(0, 10),
      amountPaise: null,
      order: 0,
    });
  }

  // Money lines from key numbers. Unknown stays unknown.
  const moneyFixed: Draft[] = [];
  const cash = input.numbers?.cashExpectedTodayPaise;
  const cashSource = input.numbers?.cashExpectedSource
    ? ` (${sanitizeText(input.numbers.cashExpectedSource, 40).text})`
    : "";
  moneyFixed.push({
    section: "money",
    title: Number.isSafeInteger(cash)
      ? `Cash expected today: ${formatPaise(cash as number)}${cashSource}`
      : "Cash expected today: unknown (no settlement or remittance data for today)",
    ref: { kind: "metric", id: "cash_expected_today" },
    severity: "medium",
    agents: ["cash-reconciliation"],
    fingerprint: "money:cash_expected_today",
    dueDate: input.date,
    amountPaise: Number.isSafeInteger(cash) ? (cash as number) : null,
    order: -2,
  });
  const receivables = input.numbers?.receivables;
  const buyerDrafts: Draft[] = [];
  if (Array.isArray(receivables)) {
    const valid = receivables.filter(
      (r) =>
        r &&
        validRecordId(r.buyerId) &&
        Number.isSafeInteger(r.overduePaise) &&
        r.overduePaise > 0,
    );
    const total = valid.reduce((t, r) => t + r.overduePaise, 0);
    moneyFixed.push({
      section: "money",
      title: valid.length
        ? `Overdue receivables: ${formatPaise(total)} across ${valid.length} buyer${valid.length === 1 ? "" : "s"}`
        : "Overdue receivables: none recorded",
      ref: { kind: "metric", id: "overdue_receivables_total" },
      severity: "medium",
      agents: ["cash-reconciliation"],
      fingerprint: "money:overdue_total",
      dueDate: null,
      amountPaise: total,
      order: -1,
    });
    for (const r of valid)
      buyerDrafts.push({
        section: "money",
        title: `${formatPaise(r.overduePaise)} overdue${r.oldestDueDate && parseIso(r.oldestDueDate) !== null ? ` since ${r.oldestDueDate.slice(0, 10)}` : ""}`,
        ref: { kind: "buyer", id: r.buyerId },
        severity: "medium",
        agents: ["cash-reconciliation"],
        fingerprint: `money:receivable:${r.buyerId}`,
        dueDate:
          r.oldestDueDate && parseIso(r.oldestDueDate) !== null
            ? r.oldestDueDate.slice(0, 10)
            : null,
        amountPaise: r.overduePaise,
        order: 0,
      });
  } else {
    moneyFixed.push({
      section: "money",
      title:
        "Overdue receivables: unknown (receivables not readable; see data asks)",
      ref: { kind: "metric", id: "overdue_receivables_total" },
      severity: "medium",
      agents: ["cash-reconciliation"],
      fingerprint: "money:overdue_total",
      dueDate: null,
      amountPaise: null,
      order: -1,
    });
  }

  // Data asks.
  const asks = aggregateDataAsks(input.abstentions ?? []);
  const askDrafts: Draft[] = asks.asks.map((a) => ({
    section: "data_asks",
    title: `${a.notUrgent ? "(not urgent) " : ""}${a.fix} Blocks ${a.blockedAnswers} answer${a.blockedAnswers === 1 ? "" : "s"}${a.providers.length ? `; ${a.providers.join("/")}` : ""}${a.known ? "" : "; code not in catalogue"}.`,
    ref: { kind: "ask", id: a.key },
    severity: a.notUrgent ? "low" : "medium",
    agents: a.agents,
    fingerprint: `ask:${a.key}`,
    dueDate: null,
    amountPaise: null,
    order: a.rank,
  }));

  // Dedupe: by fingerprint globally, then by subject within a section (agents merged).
  const sortKey = (a: Draft, b: Draft) =>
    a.order - b.order ||
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    cmp(a.dueDate ?? "9999", b.dueDate ?? "9999") ||
    (b.amountPaise ?? -Infinity) - (a.amountPaise ?? -Infinity) ||
    cmp(a.agents.join(","), b.agents.join(",")) ||
    cmp(a.fingerprint, b.fingerprint);
  let duplicatesMerged = 0;
  const seenFp = new Set<string>();
  const bySection = new Map<SectionId, Draft[]>();
  const all = [...moneyFixed, ...drafts, ...buyerDrafts, ...askDrafts].sort(
    sortKey,
  );
  for (const d of all) {
    if (seenFp.has(d.fingerprint)) {
      duplicatesMerged += 1;
      continue;
    }
    seenFp.add(d.fingerprint);
    const list = bySection.get(d.section) ?? [];
    const same =
      d.ref.kind !== "ask" && d.ref.kind !== "metric"
        ? list.find((x) => x.ref.kind === d.ref.kind && x.ref.id === d.ref.id)
        : undefined;
    if (same) {
      duplicatesMerged += 1;
      same.agents = [...new Set([...same.agents, ...d.agents])].sort();
      continue;
    }
    list.push(d);
    bySection.set(d.section, list);
  }

  const order: SectionId[] = [
    "decisions",
    "money",
    "orders",
    "production",
    "listings",
    "data_asks",
  ];
  let budget = limits.maxLines;
  const sections: DigestSection[] = order.map((id) => {
    const list = bySection.get(id) ?? [];
    const take = Math.max(
      0,
      Math.min(list.length, limits.maxItemsPerSection, budget),
    );
    budget -= take;
    const items: DigestItem[] = list.slice(0, take).map((d) => {
      const marker = d.severity === "blocking" ? "BLOCKING: " : "";
      const ref =
        d.ref.kind === "ask" || d.ref.kind === "metric"
          ? ""
          : ` [${subjectKey(d.ref as Subject)}]`;
      return {
        line: fit(`${marker}${d.title}`, ref, limits.maxLineChars),
        ref: d.ref,
        severity: d.severity,
        agents: d.agents,
        fingerprint: d.fingerprint,
        dueDate: d.dueDate,
        amountPaise: d.amountPaise,
      };
    });
    let note: string | null = null;
    if (id === "decisions" && decisionsNotDueToday)
      note = `${decisionsNotDueToday} other decision${decisionsNotDueToday === 1 ? "" : "s"} not due today.`;
    if (id === "data_asks" && asks.unmapped.length)
      note = `${asks.unmapped.length} code${asks.unmapped.length === 1 ? "" : "s"} not yet in the explainer catalogue: ${asks.unmapped
        .map((u) => u.code)
        .slice(0, 5)
        .join(", ")}.`;
    return {
      id,
      heading: HEADINGS[id].en,
      headingHi: language === "en+hi" ? HEADINGS[id].hi : null,
      items,
      more: list.length - items.length,
      note,
    };
  });

  const lines: string[] = [];
  lines.push(
    `${TITLE.en} — ${input.date}${language === "en+hi" ? ` / ${TITLE.hi}` : ""}`,
  );
  for (const s of sections) {
    lines.push("");
    lines.push(s.headingHi ? `${s.heading} / ${s.headingHi}` : s.heading);
    if (!s.items.length && !s.more) lines.push("- Nothing today.");
    for (const it of s.items) lines.push(`- ${it.line}`);
    if (s.more) lines.push(`  … and ${s.more} more`);
    if (s.note) lines.push(`  ${s.note}`);
  }
  if (handoffsPendingRoutine) {
    lines.push("");
    lines.push(
      `${handoffsPendingRoutine} routine agent handoff${handoffsPendingRoutine === 1 ? "" : "s"} waiting in review queues.`,
    );
  }
  lines.push("");
  lines.push("Proposals only. Nothing has been sent, posted or changed.");

  return {
    schema: MORNING_SUMMARY_SCHEMA,
    version: MORNING_SUMMARY_VERSION,
    businessId: sanitizeText(input.businessId, 60).text,
    date: input.date,
    language,
    sections,
    counts: {
      proposalsIn: (input.proposals ?? []).length,
      proposalsInvalid,
      infoDropped,
      duplicatesMerged,
      handoffsPendingRoutine,
      decisionsNotDueToday,
    },
    limits,
    text: lines.join("\n"),
    delivery: "none",
    authorizedActions: [],
  };
}
