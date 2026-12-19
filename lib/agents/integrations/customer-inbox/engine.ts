import { createHash } from "node:crypto";
import { classifyMessage, indexCatalogue } from "./classify";
import { buildDraft, itemLabel } from "./draft";
import { normalise, scrub } from "./text";
import type {
  CatalogueItem,
  InboxChannel,
  InboxMessage,
  InboxResult,
  InboxSnapshot,
  MessageAnalysis,
  Priority,
  ProductReference,
  ThreadSummary,
  UnmetRequest,
} from "./types";

/**
 * Customer Inbox agent (v1, deterministic, offline).
 *
 * Reads a snapshot and returns per-thread summaries, unmet demand and unsent
 * drafts. Inbound messages are claims, not records: a payment message becomes
 * a claim for Cash to verify, instruction-shaped text is flagged and ignored,
 * and nothing is ever sent or written. `authorizedActions` is always empty.
 */

const HOUR = 3600_000;
const GAP_CAVEATS =
  /^(source_missing|source_stale|source_unlisted|catalogue_missing|catalogue_stale|orders_missing|malformed_messages)/;
const PHONE_OR_HANDLE = /\+?\d(?:[\s-]?\d){7,14}|@[A-Za-z0-9._]{2,30}/;

/** Letters-only digest so fingerprints can never look like a phone number. */
function digest(parts: unknown[]): string {
  const hex = createHash("sha256")
    .update(JSON.stringify(parts))
    .digest("hex")
    .slice(0, 16);
  return hex.replace(/[0-9a-f]/g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]);
}

function hoursBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / HOUR;
}

function valid(m: InboxMessage): boolean {
  return (
    !!m &&
    typeof m.id === "string" &&
    !!m.id &&
    typeof m.thread === "string" &&
    !!m.thread &&
    typeof m.text === "string" &&
    typeof m.from === "string" &&
    (m.direction === "inbound" || m.direction === "outbound") &&
    !Number.isNaN(Date.parse(m.at))
  );
}

const RANK: Record<Priority, number> = { low: 0, normal: 1, high: 2 };

/** Deep-scrubs every string in the result except the derived digests. */
function scrubAll<T>(value: T, senders: ReadonlySet<string>): T {
  if (typeof value === "string") return scrub(value, senders) as T;
  if (Array.isArray(value)) return value.map((v) => scrubAll(v, senders)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      out[k] =
        k === "fingerprint" || k === "revision" ? v : scrubAll(v, senders);
    return out as T;
  }
  return value;
}

export function analyseInbox(
  snapshot: InboxSnapshot,
  options: { drafts?: boolean } = {},
): InboxResult {
  const base = {
    agent: "customer-inbox" as const,
    version: 1 as const,
    businessId: snapshot.businessId,
    asOf: snapshot.asOf,
    authorizedActions: [] as [],
  };
  if (!snapshot.actor?.salesAccess)
    return {
      ...base,
      status: "refused",
      reason: "sales_access_required",
      caveats: ["permission:sales_access_required"],
      threads: [],
      unmetDemand: [],
      untrustedMessages: [],
    };

  const policy = {
    maxSyncAgeHours: 24,
    maxCatalogueAgeHours: 24,
    bulkQuantity: 10,
    waitingHours: 24,
    ...snapshot.policy,
  };
  const caveats = new Set<string>();
  const sources = new Map(snapshot.sources.map((s) => [s.channel, s]));
  for (const s of snapshot.sources) {
    if (s.status !== "connected") caveats.add(`source_missing:${s.channel}`);
    else if (
      !s.lastSyncedAt ||
      hoursBetween(s.lastSyncedAt, snapshot.asOf) > policy.maxSyncAgeHours
    )
      caveats.add(`source_stale:${s.channel}`);
  }

  const catalogueStale =
    !!snapshot.catalogue &&
    hoursBetween(snapshot.catalogue.asOf, snapshot.asOf) >
      policy.maxCatalogueAgeHours;
  if (!snapshot.catalogue) caveats.add("catalogue_missing");
  if (catalogueStale) caveats.add("catalogue_stale");
  const items: CatalogueItem[] = snapshot.catalogue?.items ?? [];
  const catalogue = new Map(items.map((i) => [i.sku, i]));
  const index = indexCatalogue(items, !catalogueStale);
  const knownOrders = snapshot.orders
    ? new Set(snapshot.orders.map((o) => o.reference.toUpperCase()))
    : null;
  if (!knownOrders) caveats.add("orders_missing");
  const facts = snapshot.facts ?? [];

  const messages = (snapshot.messages ?? []).filter(valid);
  if (messages.length !== (snapshot.messages ?? []).length)
    caveats.add(
      `malformed_messages:${(snapshot.messages ?? []).length - messages.length}`,
    );
  for (const m of messages)
    if (!sources.has(m.channel)) caveats.add(`source_unlisted:${m.channel}`);
  const senders = new Set(
    messages
      .map((m) => m.from)
      .filter((s) => s.length >= 6 || PHONE_OR_HANDLE.test(s)),
  );
  const safeId = (m: InboxMessage) =>
    PHONE_OR_HANDLE.test(m.id) || [...senders].some((s) => m.id.includes(s))
      ? `msg_${digest([m.channel, m.id])}`
      : m.id;

  const threads = new Map<string, InboxMessage[]>();
  for (const m of [...messages].sort(
    (a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id),
  )) {
    const key = JSON.stringify([m.channel, m.thread]);
    threads.set(key, [...(threads.get(key) ?? []), m]);
  }

  const untrusted: string[] = [];
  const demand = new Map<string, UnmetRequest>();
  const summaries: ThreadSummary[] = [];

  for (const [key, thread] of threads) {
    const [channel, threadId] = JSON.parse(key) as [InboxChannel, string];
    const questions = new Set<string>();
    const analyses: MessageAnalysis[] = [];
    const firstByKey = new Map<
      string,
      MessageAnalysis & { quantities: Map<string, number> }
    >();
    const inbound = thread.filter((m) => m.direction === "inbound");

    for (const m of inbound) {
      const a: MessageAnalysis = {
        ...classifyMessage({ ...m, id: safeId(m) }, index),
        duplicateOf: null,
      };
      if (!snapshot.catalogue) a.references = [];
      if (a.flags.includes("untrusted_instruction")) {
        untrusted.push(a.citation);
        caveats.add("untrusted_instruction");
        questions.add(
          `Message ${a.messageId} contains instruction-shaped text. Nothing was done; read it yourself before replying.`,
        );
      } else {
        // Same sender, same thread, same request: product items, else order references, else the same text.
        const subject =
          a.category === "product_request" && a.references.length
            ? a.references.map((r) => r.item).sort()
            : a.category !== "product_request" && a.orderRefs.length
              ? [...a.orderRefs].sort()
              : normalise(m.text);
        const dedupe = JSON.stringify([m.from, a.category, subject]);
        const first = firstByKey.get(dedupe);
        if (first) {
          a.flags.push("duplicate");
          a.duplicateOf = first.messageId;
          for (const r of a.references) {
            const q = first.quantities.get(r.item);
            if (r.quantityStated && q !== undefined && q !== r.quantity)
              questions.add(
                `The customer gave different quantities (${q} and ${r.quantity}) for ${catalogue.has(r.item) ? itemLabel(catalogue.get(r.item)!) : r.item}; confirm which is wanted.`,
              );
          }
        } else
          firstByKey.set(dedupe, {
            ...a,
            quantities: new Map(
              a.references
                .filter((r) => r.quantityStated)
                .map((r) => [r.item, r.quantity]),
            ),
          });
      }
      analyses.push(a);
    }
    const usable = analyses.filter((a) => !a.flags.length);

    // Order links: connector references and text references from trusted messages, then the thread mapping.
    const linked = new Map<string, ThreadSummary["linkedOrders"][number]>();
    for (const a of usable) {
      const source = thread.find((m) => safeId(m) === a.messageId);
      for (const ref of a.orderRefs) {
        if (knownOrders && !knownOrders.has(ref)) {
          questions.add(
            `Order ${ref} mentioned in message ${a.messageId} was not found in the snapshot.`,
          );
          continue;
        }
        if (!linked.has(ref))
          linked.set(ref, {
            reference: ref,
            via:
              source?.orderRef?.toUpperCase() === ref
                ? "connector_reference"
                : "text_reference",
          });
      }
    }
    const mapped = (snapshot.orders ?? [])
      .filter((o) => o.channel === channel && o.thread === threadId)
      .map((o) => o.reference.toUpperCase());
    const mentioned = [...linked.keys()];
    for (const ref of mapped)
      if (!linked.has(ref))
        linked.set(ref, { reference: ref, via: "thread_mapping" });
    if (mapped.length && mentioned.some((r) => !mapped.includes(r)))
      questions.add(
        `This thread is mapped to ${mapped.join(", ")} but a message mentions ${mentioned.filter((r) => !mapped.includes(r)).join(", ")}; confirm which order it is about.`,
      );

    // Requests, merged per item within the thread. Duplicates and flagged messages count zero.
    const requests = new Map<string, ProductReference>();
    for (const a of usable.filter((x) => x.category === "product_request")) {
      for (const r of a.references) {
        const prev = requests.get(r.item);
        requests.set(
          r.item,
          prev ? { ...prev, quantity: prev.quantity + r.quantity } : { ...r },
        );
        if (r.status === "ambiguous")
          questions.add(
            `Which of ${r.candidates.join(", ")} does the customer mean?`,
          );
        if (r.status === "availability_unknown")
          questions.add(
            `Availability of ${r.item} is ${catalogueStale ? "stale" : "unknown"} in the snapshot; check stock before promising.`,
          );
        if (r.status === "not_in_catalogue")
          questions.add(
            `The customer asked for ${r.item.replace(/^uncatalogued:/, "").replace(/-/g, " ")}, which is not in the catalogue.`,
          );
        if (
          r.status === "out_of_stock" ||
          r.status === "insufficient_stock" ||
          r.status === "not_in_catalogue"
        ) {
          const d = demand.get(r.item);
          demand.set(r.item, {
            item: r.item,
            reason: r.status,
            quantity: (d?.quantity ?? 0) + r.quantity,
            citations: [...(d?.citations ?? []), a.citation],
          });
        }
      }
      if (!a.references.length)
        questions.add(
          `Message ${a.messageId} asks about a product that could not be matched to the catalogue.`,
        );
    }
    for (const a of usable.filter((x) => x.category === "return_or_complaint"))
      questions.add(
        `Message ${a.messageId} reports a problem or asks for a return${linked.size ? "" : " and no order is linked"}; check the order and the return policy.`,
      );
    for (const a of usable.filter((x) => x.category === "unclear"))
      questions.add(
        `Message ${a.messageId} did not match a known request${a.candidates.length ? ` (could be ${a.candidates.join(" or ")})` : ""}; read it and decide.`,
      );

    const paymentClaims = analyses
      .filter(
        (a) => a.category === "payment_claim" && !a.flags.includes("duplicate"),
      )
      .map((a) => ({
        messageId: a.messageId,
        orderRefs: a.flags.length
          ? []
          : a.orderRefs.filter((r) => linked.has(r)),
        verifyWith: "cash" as const,
        state: "unverified_claim" as const,
      }));
    for (const c of paymentClaims)
      questions.add(
        `Payment claimed in message ${c.messageId}${c.orderRefs.length ? ` for ${c.orderRefs.join(", ")}` : ""}: Cash must verify it against bank or UPI records. It has not been marked paid.`,
      );

    // Awaiting reply: inbound messages after the last outbound message.
    const lastOut = [...thread]
      .reverse()
      .find((m) => m.direction === "outbound");
    const awaiting = inbound.filter((m) => !lastOut || m.at > lastOut.at);
    const awaitingIds = new Set(awaiting.map(safeId));
    const awaitingReplySince = awaiting[0]?.at ?? null;

    // Priority with reasons.
    let priority: Priority = "low";
    const reasons: string[] = [];
    const raise = (p: Priority, reason: string) => {
      if (RANK[p] > RANK[priority]) priority = p;
      reasons.push(reason);
    };
    const cats = new Set(usable.map((a) => a.category));
    if (cats.has("return_or_complaint")) raise("high", "return_or_complaint");
    if (paymentClaims.length)
      raise("high", "payment_claim_needs_cash_verification");
    if (analyses.some((a) => a.flags.includes("untrusted_instruction")))
      raise("high", "instruction_shaped_text");
    if ([...requests.values()].some((r) => r.quantity >= policy.bulkQuantity))
      raise("high", "bulk_request");
    if (cats.has("order_status")) raise("normal", "order_status_question");
    if (cats.has("product_request")) raise("normal", "product_request");
    if (cats.has("unclear")) raise("normal", "unclear_message");
    if (
      reasons.length &&
      awaitingReplySince &&
      hoursBetween(awaitingReplySince, snapshot.asOf) > policy.waitingHours
    )
      raise("normal", `waiting_over_${policy.waitingHours}h`);
    if (!reasons.length)
      reasons.push(
        cats.has("compliment_or_other")
          ? "compliment_only"
          : "no_inbound_request",
      );

    const draftMessages = usable.filter((a) => awaitingIds.has(a.messageId));
    const draft =
      options.drafts === false
        ? null
        : buildDraft({
            messages: draftMessages,
            linkedOrders: [...linked.keys()],
            catalogue,
            facts,
          });
    const needsStaff =
      questions.size > 0 ||
      priority !== "low" ||
      (!!draft && draft.status !== "draft_ready");

    summaries.push({
      fingerprint: digest([snapshot.businessId, channel, threadId]),
      revision: digest([
        thread.map((m) => [
          m.id,
          m.at,
          m.direction,
          m.text,
          m.orderRef ?? null,
        ]),
        snapshot.catalogue?.asOf ?? null,
        mapped,
      ]),
      channel,
      status: needsStaff ? "needs_staff" : "informational",
      messages: analyses,
      requests: [...requests.values()],
      linkedOrders: [...linked.values()],
      paymentClaims,
      openQuestions: [...questions],
      priority,
      priorityReasons: reasons,
      awaitingReplySince,
      draft,
      citations: usable.map((a) => a.citation),
    });
  }

  summaries.sort(
    (a, b) =>
      RANK[b.priority] - RANK[a.priority] ||
      (a.awaitingReplySince ?? "~").localeCompare(
        b.awaitingReplySince ?? "~",
      ) ||
      a.fingerprint.localeCompare(b.fingerprint),
  );
  const list = [...caveats].sort();
  const result: InboxResult = {
    ...base,
    status: list.some((c) => GAP_CAVEATS.test(c))
      ? "answered_with_gaps"
      : "answered",
    reason: null,
    caveats: list,
    threads: summaries,
    unmetDemand: [...demand.values()].sort((a, b) =>
      a.item.localeCompare(b.item),
    ),
    untrustedMessages: untrusted,
  };
  return scrubAll(result, senders);
}
