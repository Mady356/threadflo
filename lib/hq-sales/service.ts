import type { Pool } from "pg";
import { pilotStore } from "@/lib/communication-pilot/db";
import { pilotEnabled, visibleAccounts } from "@/lib/communication-pilot/service";
import type { PilotStore } from "@/lib/communication-pilot/store";
import { mailMessages, mailView } from "@/lib/hq-mail/store";
import type { MailHead } from "@/lib/hq-mail/view";
import { gatewayModel, gatewayToken, gatewayUrl } from "@/lib/living-map/hq-slack-notes";
import { cancelReply, mailSend, queueReply } from "./outbox";
import { draftFor, salesKit, salesPeople, salesPerson, salesStored } from "./store";
import { isChannel, mailFor, SalesError, sheet, suggestedReply, suggestRequest, whatsappChat, whatsappContacts, type Channel, type ChatMessage, type ChatView, type Contact, type SalesView } from "./view";

/**
 * What the Sales page reads (docs/architecture/hq-sales.md). The sheet is Sales' own; chats and emails are read from
 * where HQ already keeps them, by a person's phone number or address. A founder sees only the WhatsApp accounts they
 * may already view. Nothing here writes to a chat or a mailbox.
 */

type Founder = { id: string; label: string | null };
type Env = Record<string, string | undefined>;
type Deps = { whatsapp?: () => PilotStore; env?: Env };

async function whatsappAccounts(founder: Founder, deps: Deps) {
  if (!pilotEnabled() && !deps.whatsapp) return null;
  const store = (deps.whatsapp ?? pilotStore)();
  const accounts = visibleAccounts(await store.accounts(), founder.id.toLowerCase());
  return accounts.length ? { store, accounts } : null;
}

async function mailHeads(db: Pool, founder: Founder): Promise<{ state: SalesView["gmail"]; heads: MailHead[] }> {
  try {
    const mail = await mailView(db, founder.id);
    return { state: mail.state !== "ready" ? mail.state : mail.mailboxes.length ? "ready" : "none", heads: mail.conversations };
  } catch { return { state: "unavailable", heads: [] }; }
}

/** Everything the page shows before a conversation is opened. Never throws. */
export async function salesView(db: Pool | null, founder: Founder, founders: string[], oidc: string | null = null, deps: Deps = {}): Promise<SalesView> {
  const env = deps.env ?? process.env;
  const empty = { people: [], kit: [], founders, me: founder.label, whatsapp: "none" as const, gmail: "none" as const, suggest: Boolean(gatewayToken(env, oidc)) };
  if (!db) return { state: "unavailable", ...empty };
  try {
    if (!(await salesStored(db))) return { state: "unstored", ...empty };
    const [people, kit, mail] = await Promise.all([salesPeople(db), salesKit(db), mailHeads(db, founder)]);
    let whatsapp: SalesView["whatsapp"] = "none", contacts = new Map<string, Contact>();
    try {
      const linked = await whatsappAccounts(founder, deps);
      if (linked) { whatsapp = "ready"; contacts = whatsappContacts(await linked.store.chatSummaries(linked.accounts.map(account => account.id))); }
    } catch { whatsapp = "unavailable"; }
    return { ...empty, state: "ready", people: sheet(people, contacts, mail.heads), kit, whatsapp, gmail: mail.state };
  } catch (error) {
    console.error("[hq-sales] view", (error as { code?: unknown })?.code ?? "unknown");
    return { state: "unavailable", ...empty };
  }
}

async function messagesFor(db: Pool, founder: Founder, person: { phone: string | null; email: string | null }, channel: Channel, deps: Deps): Promise<{ messages: ChatMessage[]; thread: string | null }> {
  if (channel === "whatsapp") {
    const linked = person.phone ? await whatsappAccounts(founder, deps) : null;
    if (!linked) return { messages: [], thread: null };
    const chats = await Promise.all(linked.accounts.map(async account => whatsappChat((await linked.store.events(account.id)).map(row => row.event), person.phone!)));
    return { messages: chats.flat().sort((a, b) => a.at.localeCompare(b.at)).slice(-200), thread: null };
  }
  const head = mailFor(person.email, (await mailHeads(db, founder)).heads)[0];
  if (!head) return { messages: [], thread: null };
  const messages = await mailMessages(db, head.threads.slice(0, 10));
  return { thread: head.subject, messages: messages.map(message => ({ id: message.id, at: message.at, ours: message.ours, who: message.from.name || message.from.address, text: message.text, subject: message.subject })) };
}

/** One person's conversation on one channel, with the founder's own unsent draft. */
export async function salesChat(db: Pool, founder: Founder, personId: unknown, channel: unknown, deps: Deps = {}): Promise<ChatView> {
  if (!isChannel(channel)) throw new SalesError("invalid_command");
  const person = await salesPerson(db, personId);
  const [found, draft] = await Promise.all([messagesFor(db, founder, person, channel, deps), draftFor(db, founder.id, person.id, channel)]);
  return { person: person.id, channel, messages: found.messages, draft, thread: found.thread,
    ...(channel === "gmail" && { mail: await mailSend(db, founder, person, (await mailHeads(db, founder)).heads) }) };
}

/** Send: the reply waits for the founder's own Gmail script, which sends it within a minute. */
export async function sendMail(db: Pool, founder: Founder, input: Record<string, unknown>) {
  const person = await salesPerson(db, input.person);
  return queueReply(db, founder, person, input, (await mailHeads(db, founder)).heads);
}
export const unsendMail = (db: Pool, founder: Founder, input: Record<string, unknown>) => cancelReply(db, founder, input.id);

/**
 * A suggested reply, written only when a founder presses the button. The model is given this person's line of the
 * sheet and the newest messages of this one conversation, and nothing else. Nothing is saved, and nothing is sent.
 */
export async function suggestReply(db: Pool, founder: Founder, personId: unknown, channel: unknown, oidc: string | null, deps: Deps & { send?: typeof fetch } = {}) {
  if (!isChannel(channel)) throw new SalesError("invalid_command");
  const env = deps.env ?? process.env, token = gatewayToken(env, oidc);
  if (!token) throw new SalesError("suggest_off", 409);
  const person = await salesPerson(db, personId);
  const { messages } = await messagesFor(db, founder, person, channel, deps);
  if (!messages.some(message => !message.ours)) throw new SalesError("no_chat", 409);
  try {
    const response = await (deps.send ?? fetch)(gatewayUrl, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(25_000),
      headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify(suggestRequest(gatewayModel(env), person, channel, messages, founder.label)) });
    const answer = response.ok ? await response.json().catch(() => null) : null;
    const reply = suggestedReply(answer?.choices?.[0]?.message?.content);
    if (reply) return { reply };
  } catch { /* reported below, by its code only */ }
  throw new SalesError("suggest_unavailable", 503);
}
