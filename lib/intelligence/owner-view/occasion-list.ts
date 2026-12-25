/**
 * Occasion list: a call list for staff, with the reason for each customer.
 *
 * Staff-first. Nothing is sent, and no message to a customer is drafted. The
 * engine reads past sales, an input calendar of festivals and wedding seasons,
 * recorded event dates and contact flags, and proposes who staff could call.
 *
 * - Do-not-contact always wins: the customer appears in no list.
 * - A customer is in the call list only with an explicit consent flag. With no
 *   flag they are listed under "ask consent first".
 * - A lapsed regular is measured against their own past rhythm. That is a
 *   cadence, not a forecast (`forecast.demand` is disabled).
 * - Customer ids only. Names and phones are passed through when the caller
 *   supplies them, and never enter the text, a fingerprint or a revision.
 *
 * Pure and deterministic. Each section works from its own input alone.
 */
import {
  addDays,
  cleanText,
  compareText,
  daysBetween,
  formatPaise,
  hash,
  isoDay,
  looksLikeInstruction,
  paise,
  uniqueSorted,
} from "./shared";

export const OCCASION_LIST_VERSION = "occasion-list-v1" as const;

/** This agent's choices. None is calibrated on real data. */
export const OCCASION_LIST_DEFAULTS = {
  /** Most customers staff are asked to call in one day. */
  dailyCap: 15,
  /** A season opens this many days before the occasion window starts. */
  seasonLeadDays: 30,
  /** A recorded event date is listed when it is this many days away or fewer. */
  eventLeadDays: 45,
  /** Sales older than this cannot show who has "not bought yet". */
  salesFreshnessDays: 3,
  /** Earlier seasons a customer must have bought in to be listed. */
  minPastSeasons: 1,
  /** Separate purchase days needed before a cadence is stated. */
  minPurchaseDays: 4,
  /** Lapsed when the silence passes this percent of their usual gap. */
  lapsePercent: 150,
  /** Past this many days of silence a customer is counted, not listed. */
  maxLapseDays: 540,
} as const;

export type OccasionListConfig = {
  -readonly [K in keyof typeof OCCASION_LIST_DEFAULTS]: number;
};

export type SaleRow = {
  customerId: string;
  date: string;
  category?: string | null;
  /** The occasion recorded on the sale, if any. Matched to the calendar. */
  occasionTag?: string | null;
  valuePaise?: number | null;
};

export type Occasion = {
  id: string;
  aliases?: string[];
  /** One window per year or season, as the calendar gives it. Dates move. */
  windows: { start: string; end: string }[];
};

export type EventRow = {
  customerId: string;
  eventDate: string;
  kind?: string | null;
};

export type CustomerFlags = {
  customerId: string;
  /** true = agreed to be contacted; false = refused; absent = never asked. */
  consentToContact?: boolean;
  doNotContact?: boolean;
  /** Passed through to the entry only. Never logged or hashed. */
  name?: string;
  phone?: string;
};

export type OccasionListInput = {
  /** The day the list is for (YYYY-MM-DD). The engine never reads the clock. */
  asOf: string;
  /** An opaque id for the shop or branch. Only its hash leaves the engine. */
  scope: string;
  config?: Partial<OccasionListConfig>;
  sales?: { asOf: string; rows: SaleRow[] };
  calendar?: { occasions: Occasion[] };
  events?: { rows: EventRow[] };
  customers?: CustomerFlags[];
};

export type CallReason =
  | {
      code: "recorded_event_upcoming";
      eventKind: "wedding" | "engagement" | "other";
      eventDate: string;
      inDays: number;
    }
  | {
      code: "bought_for_occasion_before";
      occasionId: string;
      basis: "occasion_tag" | "purchase_in_window" | "both";
      pastSeasons: number;
      lastPurchaseOn: string;
      seasonEnds: string;
      /** Sum of the recorded values. null when no value was recorded. */
      pastValuePaise: number | null;
      valueUnknownCount: number;
      categories: string[];
    }
  | {
      code: "lapsed_against_own_cadence";
      label: "cadence, not a forecast";
      purchaseDays: number;
      usualGapDays: number;
      longestGapDays: number;
      daysSinceLast: number;
      lastPurchaseOn: string;
    };

export type CallEntry = {
  customerId: string;
  fingerprint: string;
  revision: string;
  rank: number;
  reasons: CallReason[];
  contact?: { name?: string; phone?: string };
};

type SectionStatus = "listed" | "nothing_found" | "abstained";

export type OccasionList = {
  version: typeof OCCASION_LIST_VERSION;
  fingerprint: string;
  revision: string;
  asOf: string | null;
  status: "listed" | "nothing_to_list" | "cannot_list";
  /** Customers with explicit consent, capped at `dailyCap`. */
  callList: CallEntry[];
  /** Consented customers past today's cap, in order, for another day. */
  later: CallEntry[];
  /** No consent flag on record. Staff ask before any call about an occasion. */
  askConsentFirst: CallEntry[];
  /** Counts only. These customers appear in no list. */
  suppressed: { doNotContact: number; consentRefused: number };
  sections: {
    occasions: {
      status: SectionStatus;
      seasons: {
        occasionId: string;
        status: "in_season" | "not_in_season";
        seasonOpens: string | null;
        seasonEnds: string | null;
        pastWindows: number;
        candidates: number;
      }[];
    };
    events: { status: SectionStatus; candidates: number };
    cadence: {
      status: SectionStatus;
      label: "cadence, not a forecast";
      candidates: number;
      insufficientHistory: number;
      longLapsed: number;
    };
  };
  caveats: string[];
  config: OccasionListConfig;
  messagesDrafted: 0;
  text: string;
  authorizedActions: [];
};

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const norm = (value: unknown) =>
  (cleanText(value, 60) ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function configOf(input: Partial<OccasionListConfig> | undefined) {
  const config: OccasionListConfig = { ...OCCASION_LIST_DEFAULTS };
  for (const key of Object.keys(config) as (keyof OccasionListConfig)[]) {
    const value = input?.[key];
    const min =
      key === "lapsePercent"
        ? 101
        : key === "minPurchaseDays"
          ? 3
          : key === "minPastSeasons" || key === "dailyCap"
            ? 1
            : 0;
    if (typeof value === "number" && Number.isInteger(value) && value >= min)
      config[key] = value;
  }
  return config;
}

type Sale = {
  customerId: string;
  date: string;
  category: string | null;
  tag: string;
  value: number | null;
};

const empty = (
  asOf: string | null,
  fingerprint: string,
  config: OccasionListConfig,
  caveats: string[],
  text: string,
): OccasionList => {
  const body = {
    version: OCCASION_LIST_VERSION,
    fingerprint,
    asOf,
    status: "cannot_list" as const,
    callList: [],
    later: [],
    askConsentFirst: [],
    suppressed: { doNotContact: 0, consentRefused: 0 },
    sections: {
      occasions: { status: "abstained" as const, seasons: [] },
      events: { status: "abstained" as const, candidates: 0 },
      cadence: {
        status: "abstained" as const,
        label: "cadence, not a forecast" as const,
        candidates: 0,
        insufficientHistory: 0,
        longLapsed: 0,
      },
    },
    caveats: uniqueSorted(caveats),
    config,
    messagesDrafted: 0 as const,
    authorizedActions: [] as [],
  };
  return { ...body, revision: hash(JSON.stringify(body)).slice(0, 24), text };
};

export function occasionList(input: OccasionListInput): OccasionList {
  const config = configOf(input.config);
  const asOf = isoDay(input.asOf);
  const scope = cleanText(input.scope, 200) ?? "";
  const fingerprint = hash(`occasion-list:${scope}`).slice(0, 24);
  const caveats: string[] = [];
  if (!scope) caveats.push("unverified:scope");
  if (!asOf)
    return empty(
      null,
      fingerprint,
      config,
      [...caveats, "unverified:as_of"],
      "The list date is missing or unreadable, so no list is made.",
    );

  // Contact flags. Anything other than an explicit `false` or absence on
  // do-not-contact suppresses the customer: the safe reading wins.
  const flags = new Map<
    string,
    { consent: boolean | null; blocked: boolean; name?: string; phone?: string }
  >();
  for (const raw of Array.isArray(input.customers) ? input.customers : []) {
    const row = record(raw);
    const id = cleanText(row?.customerId, 64);
    if (!row || !id) {
      caveats.push("unverified:customers|row_without_id");
      continue;
    }
    const blocked = !(
      row.doNotContact === false || row.doNotContact === undefined
    );
    let consent: boolean | null = null;
    if (typeof row.consentToContact === "boolean")
      consent = row.consentToContact;
    else if (row.consentToContact !== undefined)
      caveats.push("unverified:consent_flag_not_boolean");
    const before = flags.get(id);
    if (before && (before.consent !== consent || before.blocked !== blocked))
      caveats.push("source_conflict:customers|flags_disagree");
    flags.set(id, {
      // Two rows for one customer: a refusal or a block on either one stands.
      blocked: blocked || !!before?.blocked,
      consent:
        before && before.consent !== consent
          ? before.consent === false || consent === false
            ? false
            : null
          : consent,
      name: cleanText(row.name, 80) ?? before?.name,
      phone: cleanText(row.phone, 24) ?? before?.phone,
    });
  }

  // Sales.
  const salesShape = record(input.sales);
  const sales: Sale[] = [];
  let salesUsable = false;
  if (!salesShape || !Array.isArray(salesShape.rows)) {
    caveats.push("source_missing:sales");
  } else {
    const salesAsOf = isoDay(salesShape.asOf);
    const age = salesAsOf ? daysBetween(salesAsOf, asOf) : null;
    if (age === null) caveats.push("unverified:sales|as_of");
    else if (age < 0)
      caveats.push("source_conflict:sales|as_of_after_list_date");
    else if (age > config.salesFreshnessDays)
      caveats.push("source_stale:sales");
    else salesUsable = true;
    const issues: string[] = [];
    for (const raw of salesShape.rows) {
      const row = record(raw);
      const id = cleanText(row?.customerId, 64);
      const date = isoDay(row?.date);
      if (!row || !id || !date) {
        issues.push("row_not_readable");
        continue;
      }
      if (date > asOf) {
        issues.push("date_after_list_date");
        continue;
      }
      if (
        looksLikeInstruction(row.occasionTag) ||
        looksLikeInstruction(row.category)
      )
        caveats.push("untrusted_instruction");
      if (/^\+?\d[\d\s-]{8,}$/.test(id))
        caveats.push("identifier_looks_like_phone");
      let value: number | null = null;
      if (row.valuePaise !== null && row.valuePaise !== undefined) {
        value = paise(row.valuePaise);
        if (value === null) issues.push("value_not_integer_paise");
      }
      sales.push({
        customerId: id,
        date,
        category: cleanText(row.category, 40),
        tag: norm(row.occasionTag),
        value,
      });
    }
    for (const issue of uniqueSorted(issues))
      caveats.push(`unverified:sales|${issue}`);
  }
  const byCustomer = new Map<string, Sale[]>();
  for (const sale of sales) {
    const list = byCustomer.get(sale.customerId) ?? [];
    list.push(sale);
    byCustomer.set(sale.customerId, list);
  }

  const reasons = new Map<string, CallReason[]>();
  const add = (customerId: string, reason: CallReason) => {
    const list = reasons.get(customerId) ?? [];
    list.push(reason);
    reasons.set(customerId, list);
  };

  // 1. Recorded event dates that are coming up. Needs only the event rows.
  const eventsShape = record(input.events);
  let eventStatus: SectionStatus = "abstained";
  let eventCandidates = 0;
  if (!eventsShape || !Array.isArray(eventsShape.rows)) {
    caveats.push("source_missing:events");
  } else {
    const soonest = new Map<
      string,
      CallReason & { code: "recorded_event_upcoming" }
    >();
    for (const raw of eventsShape.rows) {
      const row = record(raw);
      const id = cleanText(row?.customerId, 64);
      const eventDate = isoDay(row?.eventDate);
      if (!row || !id || !eventDate) {
        caveats.push("unverified:events|row_not_readable");
        continue;
      }
      if (looksLikeInstruction(row.kind)) caveats.push("untrusted_instruction");
      const inDays = daysBetween(asOf, eventDate);
      if (inDays < 0 || inDays > config.eventLeadDays) continue;
      const kind = norm(row.kind);
      const reason = {
        code: "recorded_event_upcoming" as const,
        eventKind:
          kind === "wedding" || kind === "engagement"
            ? (kind as "wedding" | "engagement")
            : ("other" as const),
        eventDate,
        inDays,
      };
      const before = soonest.get(id);
      if (!before || inDays < before.inDays) soonest.set(id, reason);
    }
    for (const [id, reason] of soonest) add(id, reason);
    eventCandidates = soonest.size;
    eventStatus = soonest.size ? "listed" : "nothing_found";
  }

  // 2. Bought for an occasion in earlier years, not yet this season.
  const calendarShape = record(input.calendar);
  let occasionStatus: SectionStatus = "abstained";
  const seasons: OccasionList["sections"]["occasions"]["seasons"] = [];
  if (!calendarShape || !Array.isArray(calendarShape.occasions)) {
    caveats.push("source_missing:calendar");
  } else if (salesUsable) {
    const seenIds = new Set<string>();
    for (const raw of calendarShape.occasions) {
      const row = record(raw);
      const occasionId = norm(row?.id).replace(/ /g, "_");
      if (!row || !occasionId || seenIds.has(occasionId)) {
        caveats.push("unverified:calendar|occasion_not_readable");
        continue;
      }
      seenIds.add(occasionId);
      const names = new Set(
        [row.id, ...(Array.isArray(row.aliases) ? row.aliases : [])]
          .map(norm)
          .filter(Boolean),
      );
      const windows: { start: string; end: string }[] = [];
      for (const rawWindow of Array.isArray(row.windows) ? row.windows : []) {
        const start = isoDay(record(rawWindow)?.start);
        const end = isoDay(record(rawWindow)?.end);
        if (!start || !end || end < start) {
          caveats.push("unverified:calendar|window_not_readable");
          continue;
        }
        windows.push({ start, end });
      }
      windows.sort((a, b) => compareText(a.start, b.start));
      const opens = (window: { start: string }) =>
        addDays(window.start, -config.seasonLeadDays);
      const current = windows.find(
        (window) => opens(window) <= asOf && asOf <= window.end,
      );
      if (!current) {
        seasons.push({
          occasionId,
          status: "not_in_season",
          seasonOpens: null,
          seasonEnds: null,
          pastWindows: windows.filter((window) => window.end < asOf).length,
          candidates: 0,
        });
        continue;
      }
      const seasonOpens = opens(current);
      const past = windows.filter((window) => window.end < seasonOpens);
      let candidates = 0;
      for (const [customerId, rows] of byCustomer) {
        if (rows.some((sale) => sale.date >= seasonOpens)) continue; // bought this season
        const pastSeasons = new Set<string>();
        const evidence: Sale[] = [];
        let tagged = false;
        let inWindow = false;
        for (const sale of rows) {
          const window = past.find(
            (candidate) =>
              opens(candidate) <= sale.date && sale.date <= candidate.end,
          );
          const hasTag = !!sale.tag && names.has(sale.tag);
          if (!window && !hasTag) continue;
          if (window) inWindow = true;
          if (hasTag) tagged = true;
          // A tagged sale outside every listed window still counts, by its year.
          pastSeasons.add(
            window ? window.start : `tag:${sale.date.slice(0, 4)}`,
          );
          evidence.push(sale);
        }
        if (pastSeasons.size < config.minPastSeasons) continue;
        const values = evidence.flatMap((sale) =>
          sale.value === null ? [] : [sale.value],
        );
        add(customerId, {
          code: "bought_for_occasion_before",
          occasionId,
          basis:
            tagged && inWindow
              ? "both"
              : tagged
                ? "occasion_tag"
                : "purchase_in_window",
          pastSeasons: pastSeasons.size,
          lastPurchaseOn: evidence
            .map((sale) => sale.date)
            .sort(compareText)
            .at(-1)!,
          seasonEnds: current.end,
          pastValuePaise: values.length
            ? values.reduce((sum, value) => sum + value, 0)
            : null,
          valueUnknownCount: evidence.length - values.length,
          categories: uniqueSorted(
            evidence.flatMap((sale) => (sale.category ? [sale.category] : [])),
          ).slice(0, 3),
        });
        candidates += 1;
      }
      seasons.push({
        occasionId,
        status: "in_season",
        seasonOpens,
        seasonEnds: current.end,
        pastWindows: past.length,
        candidates,
      });
    }
    occasionStatus = seasons.some((season) => season.candidates)
      ? "listed"
      : "nothing_found";
  }

  // 3. Lapsed regulars, each against their own past rhythm.
  let cadenceStatus: SectionStatus = "abstained";
  let cadenceCandidates = 0;
  let insufficientHistory = 0;
  let longLapsed = 0;
  if (salesUsable) {
    for (const [customerId, rows] of byCustomer) {
      const days = uniqueSorted(rows.map((sale) => sale.date));
      if (days.length < config.minPurchaseDays) {
        insufficientHistory += 1;
        continue;
      }
      const gaps = days
        .slice(1)
        .map((day, index) => daysBetween(days[index], day));
      const sorted = [...gaps].sort((a, b) => a - b);
      const usualGapDays = sorted[Math.ceil(sorted.length / 2) - 1];
      const longestGapDays = sorted.at(-1)!;
      const daysSinceLast = daysBetween(days.at(-1)!, asOf);
      const threshold = Math.max(
        longestGapDays,
        Math.ceil((usualGapDays * config.lapsePercent) / 100),
      );
      if (daysSinceLast <= threshold) continue;
      if (daysSinceLast > config.maxLapseDays) {
        longLapsed += 1;
        continue;
      }
      add(customerId, {
        code: "lapsed_against_own_cadence",
        label: "cadence, not a forecast",
        purchaseDays: days.length,
        usualGapDays,
        longestGapDays,
        daysSinceLast,
        lastPurchaseOn: days.at(-1)!,
      });
      cadenceCandidates += 1;
    }
    if (insufficientHistory) caveats.push("insufficient_history");
    cadenceStatus = cadenceCandidates ? "listed" : "nothing_found";
  }

  // Order: nearest recorded event, then a season closing soonest, then the
  // longest silence past the customer's own threshold. Ties break on the id.
  const key = (list: CallReason[]): [number, number, number] => {
    let best: [number, number, number] = [9, 0, 0];
    for (const reason of list) {
      const next: [number, number, number] =
        reason.code === "recorded_event_upcoming"
          ? [0, reason.inDays, 0]
          : reason.code === "bought_for_occasion_before"
            ? [1, daysBetween(asOf, reason.seasonEnds), -reason.pastSeasons]
            : [2, -reason.daysSinceLast, 0];
      if (
        next[0] < best[0] ||
        (next[0] === best[0] &&
          (next[1] < best[1] || (next[1] === best[1] && next[2] < best[2])))
      )
        best = next;
    }
    return best;
  };
  const reasonOrder = {
    recorded_event_upcoming: 0,
    bought_for_occasion_before: 1,
    lapsed_against_own_cadence: 2,
  };
  const ordered = [...reasons.entries()]
    .map(([customerId, list]) => ({
      customerId,
      reasons: [...list].sort(
        (a, b) =>
          reasonOrder[a.code] - reasonOrder[b.code] ||
          compareText(JSON.stringify(a), JSON.stringify(b)),
      ),
      key: key(list),
    }))
    .sort(
      (a, b) =>
        a.key[0] - b.key[0] ||
        a.key[1] - b.key[1] ||
        a.key[2] - b.key[2] ||
        compareText(a.customerId, b.customerId),
    );

  const suppressed = { doNotContact: 0, consentRefused: 0 };
  const consented: CallEntry[] = [];
  const askConsentFirst: CallEntry[] = [];
  for (const candidate of ordered) {
    const flag = flags.get(candidate.customerId);
    if (flag?.blocked) {
      suppressed.doNotContact += 1;
      continue;
    }
    if (flag?.consent === false) {
      suppressed.consentRefused += 1;
      continue;
    }
    const target = flag?.consent === true ? consented : askConsentFirst;
    const contact =
      flag?.name || flag?.phone
        ? {
            ...(flag.name ? { name: flag.name } : {}),
            ...(flag.phone ? { phone: flag.phone } : {}),
          }
        : undefined;
    target.push({
      customerId: candidate.customerId,
      // Hashed from the scope, the id and the reasons. Never from a name or phone.
      fingerprint: hash(`occasion-list:${scope}:${candidate.customerId}`).slice(
        0,
        24,
      ),
      revision: hash(JSON.stringify([asOf, candidate.reasons])).slice(0, 24),
      rank: target.length + 1,
      reasons: candidate.reasons,
      ...(contact ? { contact } : {}),
    });
  }
  const callList = consented.slice(0, config.dailyCap);
  const later = consented.slice(config.dailyCap);

  const anything = callList.length + askConsentFirst.length > 0;
  const allAbstained =
    eventStatus === "abstained" &&
    occasionStatus === "abstained" &&
    cadenceStatus === "abstained";
  const body = {
    version: OCCASION_LIST_VERSION,
    fingerprint,
    asOf,
    status: (allAbstained
      ? "cannot_list"
      : anything
        ? "listed"
        : "nothing_to_list") as OccasionList["status"],
    suppressed,
    sections: {
      occasions: { status: occasionStatus, seasons },
      events: { status: eventStatus, candidates: eventCandidates },
      cadence: {
        status: cadenceStatus,
        label: "cadence, not a forecast" as const,
        candidates: cadenceCandidates,
        insufficientHistory,
        longLapsed,
      },
    },
    caveats: uniqueSorted(caveats),
    config,
    messagesDrafted: 0 as const,
    authorizedActions: [] as [],
  };
  const strip = (entries: CallEntry[]) =>
    entries.map(({ contact: _contact, ...rest }) => rest);
  const result: Omit<OccasionList, "text"> = {
    ...body,
    // The revision is taken before any name or phone is attached.
    revision: hash(
      JSON.stringify([
        body,
        strip(callList),
        strip(later),
        strip(askConsentFirst),
      ]),
    ).slice(0, 24),
    callList,
    later,
    askConsentFirst,
  };
  return { ...result, text: render(result) };
}

function reasonText(reason: CallReason): string {
  if (reason.code === "recorded_event_upcoming")
    return `recorded ${reason.eventKind === "other" ? "event" : reason.eventKind} date ${reason.eventDate}, in ${reason.inDays} days`;
  if (reason.code === "bought_for_occasion_before")
    return `bought in ${reason.pastSeasons} earlier ${reason.occasionId.replace(/_/g, " ")} season${reason.pastSeasons === 1 ? "" : "s"} (${reason.basis === "both" ? "occasion tag and purchase in window" : reason.basis.replace(/_/g, " ")}), last on ${reason.lastPurchaseOn}${reason.pastValuePaise !== null ? `, recorded value ${formatPaise(reason.pastValuePaise)}` : ""}; nothing recorded this season, which ends ${reason.seasonEnds}`;
  return `usually buys about every ${reason.usualGapDays} days (longest gap ${reason.longestGapDays}), last bought ${reason.daysSinceLast} days ago on ${reason.lastPurchaseOn}; a cadence from ${reason.purchaseDays} purchase days, not a forecast`;
}

/** Plain text with customer ids only. It is safe to log. */
function render(list: Omit<OccasionList, "text">): string {
  const lines = [
    `Occasion call list for ${list.asOf}`,
    "For staff. Nothing has been sent and no message has been written.",
  ];
  const block = (title: string, entries: CallEntry[]) => {
    if (!entries.length) return;
    lines.push("", title);
    for (const entry of entries)
      lines.push(
        `${entry.rank}. ${entry.customerId}: ${entry.reasons.map(reasonText).join(" | ")}`,
      );
  };
  block(
    `Call today (${list.callList.length}, cap ${list.config.dailyCap})`,
    list.callList,
  );
  if (list.later.length)
    lines.push(
      "",
      `${list.later.length} more with consent are held for another day (over today's cap).`,
    );
  block(
    `Ask consent first (${list.askConsentFirst.length}): no consent to be contacted is on record`,
    list.askConsentFirst,
  );
  const hidden = list.suppressed.doNotContact + list.suppressed.consentRefused;
  if (hidden)
    lines.push(
      "",
      `${hidden} customer${hidden === 1 ? " is" : "s are"} left out: marked do-not-contact or refused contact.`,
    );
  if (!list.callList.length && !list.askConsentFirst.length)
    lines.push(
      "",
      list.status === "cannot_list"
        ? "No list could be made from what was supplied."
        : "No one to list today.",
    );
  const notes: string[] = [];
  if (list.sections.occasions.status === "abstained")
    notes.push(
      "Past-occasion buyers not checked (needs a calendar and sales current to the list date).",
    );
  if (list.sections.events.status === "abstained")
    notes.push("Recorded event dates not checked (none supplied).");
  if (list.sections.cadence.status === "abstained")
    notes.push(
      "Lapsed regulars not checked (needs sales current to the list date).",
    );
  else if (list.sections.cadence.insufficientHistory)
    notes.push(
      `${list.sections.cadence.insufficientHistory} customers have fewer than ${list.config.minPurchaseDays} purchase days, so no cadence is stated for them.`,
    );
  if (notes.length) lines.push("", ...notes);
  return lines.join("\n");
}

/** A copy with every name and phone removed, for anything that is stored or logged. */
export function withoutContacts(list: OccasionList): OccasionList {
  const strip = (entries: CallEntry[]) =>
    entries.map(({ contact: _contact, ...rest }) => rest);
  return {
    ...list,
    callList: strip(list.callList),
    later: strip(list.later),
    askConsentFirst: strip(list.askConsentFirst),
  };
}
