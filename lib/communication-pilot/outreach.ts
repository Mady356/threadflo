import type { CommunicationEngine } from "@/lib/communication-lab/engine";
import { currentText } from "@/lib/communication-lab/intelligence";
import type { Message } from "@/lib/communication-lab/types";
import type { ChatSummary, GroupSummary } from "./store";

/**
 * Outreach tracker: for every 1:1 chat on a founder's number, who started it,
 * whether the other person has replied, and what is due next. Deterministic
 * and read-only. A status is Threadflo's reading of the chat, not a fact about
 * the relationship, and nothing here sends a message or writes a record.
 */

export const OUTREACH_RULES = "outreach-rules@1";

export type OutreachStatus =
  | "needs_our_reply" // they wrote last and it has waited longer than replyDueHours
  | "reply_soon" // they wrote last, recently
  | "follow_up_due" // we wrote last, no answer for followUpDays or more
  | "waiting_for_reply" // we wrote last, recently
  | "no_response"; // we have written several times and they have never replied, and the last was long ago

export type OutreachRow = {
  conversationId: string;
  accountId: string;
  contactIdentityId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  /** Who sent the earliest message Threadflo has. If history is incomplete this may not be the real first message. */
  startedBy: "us" | "them";
  firstSeenAt: string;
  lastOutboundAt: string | null;
  lastInboundAt: string | null;
  outbound: number;
  inbound: number;
  /** They have written at least once after our first message. */
  replied: boolean;
  status: OutreachStatus;
  /** Whole days since the last message, from `now`. */
  daysSinceLast: number;
  reason: string;
  evidence: { messageId: string; excerpt: string };
  /** False when the account's history is still incomplete, so "first" and "never replied" are provisional. */
  historyComplete: boolean;
};

export type OutreachOptions = { followUpDays?: number; replyDueHours?: number; giveUpAfter?: { messages: number; days: number } };

const DAY = 24 * 60 * 60 * 1000;

export function outreachTracker(engine: CommunicationEngine, merchantId: string, now: Date, opts: OutreachOptions = {}): OutreachRow[] {
  const followUpDays = opts.followUpDays ?? 3;
  const replyDueHours = opts.replyDueHours ?? 24;
  const giveUp = opts.giveUpAfter ?? { messages: 3, days: 14 };
  const view = engine.merchantView(merchantId);
  const rows: OutreachRow[] = [];

  for (const conversation of view.conversations) {
    if (conversation.kind !== "direct") continue;
    // Deleted messages still show that someone wrote, but have no text to cite.
    const messages = engine.conversationMessages(merchantId, conversation.id).sort(byTime);
    if (!messages.length) continue;
    const account = view.accounts.find((a) => a.id === conversation.accountId);
    const contact = view.identities.find((i) => conversation.participantIds.includes(i.id) && !i.isBusiness) ?? null;
    const ours = messages.filter((m) => m.direction === "outbound_observed");
    const theirs = messages.filter((m) => m.direction === "inbound");
    const first = messages[0];
    const last = messages.at(-1)!;
    const firstOurs = ours[0];
    const replied = firstOurs ? theirs.some((m) => m.sentAt > firstOurs.sentAt) : theirs.length > 0;
    const days = Math.max(0, Math.floor((now.getTime() - Date.parse(last.sentAt)) / DAY));
    const lastIsOurs = last.direction === "outbound_observed";

    const unanswered = ours.filter((m) => !theirs.some((t) => t.sentAt > m.sentAt)).length;
    const { status, reason } = classify({ lastAt: last.sentAt, lastIsOurs, ours: ours.length, theirs: theirs.length, unanswered }, now, { followUpDays, replyDueHours, giveUpAfter: giveUp });

    rows.push({
      conversationId: conversation.id,
      accountId: conversation.accountId,
      contactIdentityId: contact?.id ?? null,
      contactName: conversation.title ?? contact?.displayName ?? null,
      contactPhone: contact?.phone ?? conversation.counterpartPhone ?? null,
      startedBy: first.direction === "outbound_observed" ? "us" : "them",
      firstSeenAt: first.sentAt,
      lastOutboundAt: ours.at(-1)?.sentAt ?? null,
      lastInboundAt: theirs.at(-1)?.sentAt ?? null,
      outbound: ours.length,
      inbound: theirs.length,
      replied,
      status,
      daysSinceLast: days,
      reason,
      evidence: { messageId: last.id, excerpt: excerpt(last) },
      historyComplete: Boolean(account?.historyComplete),
    });
  }
  return rows.sort((a, b) => PRIORITY[a.status] - PRIORITY[b.status] || b.daysSinceLast - a.daysSinceLast);
}

/**
 * The status rule, shared by the full tracker and by HQ's Today (which reads only who wrote when).
 * `unanswered` is how many of our messages since their last reply, when known.
 */
export function classify(chat: { lastAt: string; lastIsOurs: boolean; ours: number; theirs: number; unanswered?: number | null }, now: Date, opts: OutreachOptions = {}) {
  const followUpDays = opts.followUpDays ?? 3;
  const replyDueHours = opts.replyDueHours ?? 24;
  const giveUp = opts.giveUpAfter ?? { messages: 3, days: 14 };
  const ageMs = now.getTime() - Date.parse(chat.lastAt);
  const days = Math.max(0, Math.floor(ageMs / DAY));
  const hours = Math.max(0, Math.floor(ageMs / (60 * 60 * 1000)));
  let status: OutreachStatus;
  let reason: string;
  if (chat.lastIsOurs) {
    if (!chat.theirs && chat.ours >= giveUp.messages && ageMs >= giveUp.days * DAY) {
      status = "no_response";
      reason = `${chat.ours} messages sent, no reply ever seen, last one ${days} days ago`;
    } else if (ageMs >= followUpDays * DAY) {
      status = "follow_up_due";
      reason = `No reply for ${days} days${chat.unanswered ? ` to ${chat.unanswered === 1 ? "our message" : `our last ${chat.unanswered} messages`}` : ""}`;
    } else {
      status = "waiting_for_reply";
      reason = `We wrote ${hours < 24 ? "in the last day" : days === 1 ? "a day ago" : `${days} days ago`}`;
    }
  } else if (ageMs >= replyDueHours * 60 * 60 * 1000) {
    status = "needs_our_reply";
    reason = `Their message has waited ${hours < 48 ? `${hours} hours` : `${days} days`} for an answer`;
  } else {
    status = "reply_soon";
    reason = "They wrote last, within the reply window";
  }
  return { status, reason, days, hours };
}

export type GroupStatus = "asked_us" | "asked_recently" | "follow_up_due" | "waiting" | "quiet";
export const GROUP_LABEL: Record<GroupStatus, string> = {
  asked_us: "Group · they asked you", asked_recently: "Group · they asked you today", follow_up_due: "Group · follow-up due", waiting: "Group · you wrote last", quiet: "Group",
};
export const groupDue = (s: GroupStatus) => s === "asked_us" || s === "follow_up_due";

/**
 * A group waits for us only when someone mentioned us or replied to us and we have written nothing since, or when we
 * wrote last and nobody has answered. Everyone else's talk in a group is never a reason to chase a founder.
 */
export function classifyGroup(g: Pick<GroupSummary, "lastOurs" | "lastTheirs" | "askedAt">, now: Date, opts: OutreachOptions = {}) {
  const followUpDays = opts.followUpDays ?? 3, replyDueHours = opts.replyDueHours ?? 24;
  const hours = (at: string) => Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 3_600_000));
  const waited = (h: number) => (h < 48 ? `${h} ${h === 1 ? "hour" : "hours"}` : `${Math.floor(h / 24)} days`);
  if (g.askedAt) {
    const h = hours(g.askedAt);
    return { status: (h >= replyDueHours ? "asked_us" : "asked_recently") as GroupStatus, since: g.askedAt, hours: h, waited: waited(h) };
  }
  if (g.lastOurs && (!g.lastTheirs || g.lastOurs >= g.lastTheirs)) {
    const h = hours(g.lastOurs);
    return { status: (h >= followUpDays * 24 ? "follow_up_due" : "waiting") as GroupStatus, since: g.lastOurs, hours: h, waited: waited(h) };
  }
  const since = g.lastTheirs ?? g.lastOurs ?? now.toISOString(), h = hours(since);
  return { status: "quiet" as GroupStatus, since, hours: h, waited: waited(h) };
}

export type DigestRow = {
  accountId: string; conversationKey: string; phone: string | null; name: string | null;
  status: OutreachStatus; reason: string; days: number; hours: number; lastAt: string; replied: boolean;
};

/** Outreach status from per-chat summaries (no message text). Most urgent first. */
export function outreachDigest(chats: ChatSummary[], names: (accountId: string, phone: string | null) => string | null, now: Date, opts: OutreachOptions = {}): DigestRow[] {
  return chats.map((c) => {
    const lastIsOurs = Boolean(c.lastOurs) && (!c.lastTheirs || c.lastOurs! >= c.lastTheirs);
    const lastAt = (lastIsOurs ? c.lastOurs : c.lastTheirs) ?? c.firstAt;
    const verdict = classify({ lastAt, lastIsOurs, ours: c.ours, theirs: c.theirs }, now, opts);
    const replied = c.firstOursAt ? Boolean(c.lastTheirs && c.lastTheirs > c.firstOursAt) : c.theirs > 0;
    return { accountId: c.accountId, conversationKey: c.conversationKey, phone: c.phone, name: names(c.accountId, c.phone), ...verdict, lastAt, replied };
  }).sort((a, b) => PRIORITY[a.status] - PRIORITY[b.status] || b.hours - a.hours);
}

const PRIORITY: Record<OutreachStatus, number> = { needs_our_reply: 0, follow_up_due: 1, reply_soon: 2, waiting_for_reply: 3, no_response: 4 };

const byTime = (a: Message, b: Message) => a.sentAt.localeCompare(b.sentAt) || a.ingestedAt.localeCompare(b.ingestedAt);

function excerpt(m: Message) {
  if (m.state === "deleted") return "(deleted)";
  const text = currentText(m) || (m.body.type === "media" ? "[media]" : m.body.type === "unsupported" ? `[${m.body.providerType}]` : "");
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

export const STATUS_LABEL: Record<OutreachStatus, string> = {
  needs_our_reply: "Needs our reply",
  reply_soon: "They wrote recently",
  follow_up_due: "Follow-up due",
  waiting_for_reply: "Waiting for their reply",
  no_response: "No response so far",
};
