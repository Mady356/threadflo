import { normalisePhone } from "@/lib/communications/phone";
import type { NormalizedEvent } from "@/lib/communication-lab/types";

/**
 * Which chats an account may store. Both providers share every chat on the
 * number, so this filter runs before anything is written: a chat the policy
 * does not allow leaves no message, no id and no number behind.
 *
 * - `allowlist`: only 1:1 chats with the listed numbers.
 * - `denylist`: every 1:1 chat except the listed numbers.
 * Groups are stored only when their chat id is listed in `groups`, in either mode.
 */
export type ChatPolicy = {
  mode: "allowlist" | "denylist"; numbers: string[]; groups: string[];
  /** What the owner calls a tracked contact ("Anita"), by number. Shown in HQ instead of the number. */
  names?: Record<string, string>;
  /** Groups the owner picked: what WhatsApp calls them and how many people were in them then, by group id. */
  groupInfo?: Record<string, { name: string; size: number | null }>;
};

export type FilterResult = {
  kept: NormalizedEvent[];
  skipped: { chatNotAllowed: number; groupNotAllowed: number; unknownMessage: number };
};

/** Digits a provider or our own storage gives are already international; a bare 10-digit one is not an Indian mobile. */
export const internationalPhone = (digits: string | null | undefined) => (digits ? normalisePhone(`+${String(digits).replace(/\D/g, "")}`) : null);

/** One line of plain text, safe to show. */
export const label = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, max) : "");

/** `stored`: read back from the database, where numbers are already international digits. */
export function parsePolicy(raw: unknown, { stored = false } = {}): ChatPolicy {
  const parse = stored ? internationalPhone : normalisePhone;
  const p = raw as Partial<ChatPolicy> | null;
  if (!p || (p.mode !== "allowlist" && p.mode !== "denylist")) throw Error("Chat policy needs mode 'allowlist' or 'denylist'");
  const numbers = (Array.isArray(p.numbers) ? p.numbers : []).map((n) => parse(String(n))).filter((n): n is string => Boolean(n));
  const groups = (Array.isArray(p.groups) ? p.groups : []).map(String).filter(Boolean);
  const names: Record<string, string> = {};
  for (const [k, v] of Object.entries(p.names && typeof p.names === "object" ? p.names : {})) {
    const phone = parse(k);
    const name = label(v, 60);
    if (phone && name) names[phone] = name;
  }
  const listed = new Set(groups);
  const groupInfo: NonNullable<ChatPolicy["groupInfo"]> = {};
  for (const [id, v] of Object.entries(p.groupInfo && typeof p.groupInfo === "object" ? p.groupInfo : {})) {
    const name = label(v?.name, 80);
    if (listed.has(id) && name) groupInfo[id] = { name, size: Number.isInteger(v.size) && v.size! > 0 && v.size! < 100_000 ? v.size! : null };
  }
  return { mode: p.mode, numbers: [...new Set(numbers)], groups: [...new Set(groups)], ...(Object.keys(names).length ? { names } : {}), ...(Object.keys(groupInfo).length ? { groupInfo } : {}) };
}

export function chatAllowed(policy: ChatPolicy, event: Extract<NormalizedEvent, { type: "message" }>) {
  if (event.conversationKind === "group") return policy.groups.includes(event.providerConversationId);
  const phone = internationalPhone(event.counterpartPhone);
  if (!phone) return false; // a direct chat we cannot identify is never stored
  const listed = policy.numbers.includes(phone);
  return policy.mode === "allowlist" ? listed : !listed;
}

/**
 * Keep messages from allowed chats, and updates (edit, delete, status, reaction) only for
 * messages already kept, now or earlier (`knownMessageIds`). Account-level events carry no chat
 * content and are kept. An update that arrives before its message is dropped: the provider's
 * full message (Periskope) or history (Meta) brings the current state later.
 */
export function filterEvents(policy: ChatPolicy, events: NormalizedEvent[], knownMessageIds: ReadonlySet<string>): FilterResult {
  const known = new Set(knownMessageIds);
  const result: FilterResult = { kept: [], skipped: { chatNotAllowed: 0, groupNotAllowed: 0, unknownMessage: 0 } };
  for (const event of events) {
    if (event.type === "message") {
      if (chatAllowed(policy, event)) {
        known.add(event.providerMessageId);
        result.kept.push(event);
      } else if (event.conversationKind === "group") result.skipped.groupNotAllowed++;
      else result.skipped.chatNotAllowed++;
    } else if ("providerMessageId" in event) {
      if (known.has(event.providerMessageId)) result.kept.push(event);
      else result.skipped.unknownMessage++;
    } else result.kept.push(event);
  }
  return result;
}

export function describePolicy(policy: ChatPolicy) {
  const chats = policy.mode === "allowlist" ? `only ${policy.numbers.length} listed 1:1 chat(s)` : `all 1:1 chats except ${policy.numbers.length} excluded number(s)`;
  return `${chats}; ${policy.groups.length ? `${policy.groups.length} listed group(s)` : "no groups"}`;
}
