import { CommunicationEngine } from "@/lib/communication-lab/engine";
import { MetaCloudProvider, metaBodyFor, metaRoutingKeys, verifyMetaSignature } from "@/lib/communication-lab/providers/meta-cloud";
import { isGroup, LinkedDeviceProvider } from "@/lib/communication-lab/providers/linked-device";
import { PeriskopeProvider, periskopeRoutingKey, verifyPeriskopeSignature } from "@/lib/communication-lab/providers/periskope";
import type { CommunicationProvider, NormalizedEvent } from "@/lib/communication-lab/types";
import { maskPhone, normalisePhone } from "@/lib/communications/phone";
import { verifyCloudChallenge } from "@/lib/communications/providers/cloud";
import type { WhatsAppConnection } from "@/lib/living-map/hq-connections";
import type { WhatsAppAttention } from "./attention-view";
import { filterEvents, internationalPhone, label as plain, parsePolicy, type ChatPolicy } from "./policy";
import { classifyGroup, groupDue, outreachDigest, outreachTracker, type OutreachOptions } from "./outreach";
import type { IngestCounts, PilotAccount, PilotStore, StoredEvent } from "./store";

/**
 * Communication pilot: read a founder's own WhatsApp number into Threadflo.
 *
 * Read-only end to end: providers have no send method, and the only outbound
 * request in this module is Periskope's history GET for allowed chats.
 * Every payload is normalised, then filtered by the account's chat policy,
 * and only then stored. The engine is rebuilt from stored events on read.
 */

export const PILOT_MERCHANT = "threadflo-pilot";

export const pilotEnabled = () => process.env.THREADFLO_HQ_WHATSAPP === "1";

const ZERO: IngestCounts = { kept: 0, duplicate: 0, skippedChat: 0, skippedGroup: 0, skippedUnknown: 0, rejected: 0 };

export function providerFor(account: PilotAccount, env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): CommunicationProvider {
  if (account.providerKind === "meta_cloud_api") return new MetaCloudProvider();
  if (account.providerKind === "linked_device") return new LinkedDeviceProvider();
  return new PeriskopeProvider({
    token: env.THREADFLO_HQ_WHATSAPP_PERISKOPE_API_KEY ?? "",
    phone: account.routingKey,
    // History is only ever requested for chats the policy names; a denylist names no chat to read.
    historyChats: account.chatPolicy.mode === "allowlist" ? [...account.chatPolicy.numbers, ...account.chatPolicy.groups] : [],
    fetch: fetchImpl,
  });
}

/** Normalise → filter by policy → store. Returns what happened, as counts only. */
export async function ingestPayload(store: PilotStore, account: PilotAccount, provider: CommunicationProvider, raw: unknown, via: StoredEvent["via"]): Promise<IngestCounts> {
  if (account.state !== "active") {
    const counts = { ...ZERO, rejected: 1 };
    await store.log(account.id, account.providerKind, via, counts, "Account revoked");
    return counts;
  }
  let events: NormalizedEvent[];
  try {
    events = provider.normalize(raw);
  } catch (error) {
    const counts = { ...ZERO, rejected: 1 };
    await store.log(account.id, account.providerKind, via, counts, `Could not read payload: ${(error as Error).message}`);
    return counts;
  }
  const referenced = events.flatMap((e) => (e.type !== "message" && "providerMessageId" in e ? [e.providerMessageId] : []));
  const known = referenced.length ? await store.knownMessageIds(account.id, [...new Set(referenced)]) : new Set<string>();
  const { kept, skipped } = filterEvents(account.chatPolicy, events, known);
  const inserted = await store.append(account, via, kept);
  const counts: IngestCounts = { kept: inserted, duplicate: kept.length - inserted, skippedChat: skipped.chatNotAllowed, skippedGroup: skipped.groupNotAllowed, skippedUnknown: skipped.unknownMessage, rejected: 0 };
  await store.log(account.id, account.providerKind, via, counts);
  return counts;
}

type WebhookResult = { status: number; body: string };
const json = (status: number, body: unknown): WebhookResult => ({ status, body: JSON.stringify(body) });

/** Meta: verify the signature on the raw bytes, route by phone_number_id, store. Unknown numbers are acknowledged and dropped. */
export async function handleMetaWebhook(store: PilotStore, rawBody: Uint8Array, signature: string | null, env: NodeJS.ProcessEnv = process.env): Promise<WebhookResult> {
  if (env.THREADFLO_HQ_WHATSAPP !== "1") return json(404, { error: "Not found" });
  const secret = env.THREADFLO_HQ_WHATSAPP_META_APP_SECRET ?? "";
  if (!secret) return json(503, { error: "Webhook not configured" });
  if (!verifyMetaSignature(rawBody, signature, secret)) return json(401, { error: "Invalid signature" });
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(rawBody).toString("utf8"));
  } catch {
    return json(400, { error: "Invalid JSON" });
  }
  const totals = { ...ZERO };
  for (const key of metaRoutingKeys(body)) {
    const account = await store.accountByRoute("meta_cloud_api", key);
    if (!account) {
      await store.log(null, "meta_cloud_api", "webhook", { ...ZERO, rejected: 1 }, "No pilot account for this phone number id");
      totals.rejected++;
      continue;
    }
    // A history webhook is still a webhook delivery, but it is labelled so the log shows the one-time sync.
    const mine = metaBodyFor(body, key);
    const via = mine.entry.every((e: any) => e.changes.every((c: any) => c?.field === "history")) ? "history" : "webhook";
    add(totals, await ingestPayload(store, account, providerFor(account, env), mine, via));
  }
  return json(200, { ok: true, ...totals });
}

export function handleMetaChallenge(params: URLSearchParams, env: NodeJS.ProcessEnv = process.env): WebhookResult {
  if (env.THREADFLO_HQ_WHATSAPP !== "1") return { status: 404, body: "Not found" };
  const token = env.THREADFLO_HQ_WHATSAPP_META_VERIFY_TOKEN ?? "";
  if (!token) return { status: 503, body: "Webhook not configured" };
  const challenge = verifyCloudChallenge(params, token);
  return challenge ? { status: 200, body: challenge } : { status: 403, body: "Forbidden" };
}

/** Periskope: verify `x-periskope-signature`, route by org_phone, store. */
export async function handlePeriskopeWebhook(store: PilotStore, rawBody: Uint8Array, signature: string | null, env: NodeJS.ProcessEnv = process.env): Promise<WebhookResult> {
  if (env.THREADFLO_HQ_WHATSAPP !== "1") return json(404, { error: "Not found" });
  const secret = env.THREADFLO_HQ_WHATSAPP_PERISKOPE_SIGNING_SECRET ?? "";
  if (!secret) return json(503, { error: "Webhook not configured" });
  if (!verifyPeriskopeSignature(rawBody, signature, secret)) return json(401, { error: "Invalid signature" });
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(rawBody).toString("utf8"));
  } catch {
    return json(400, { error: "Invalid JSON" });
  }
  const key = periskopeRoutingKey(body);
  const account = key ? await store.accountByRoute("periskope", key) : null;
  if (!account) {
    await store.log(null, "periskope", "webhook", { ...ZERO, rejected: 1 }, "No pilot account for this number");
    return json(200, { ok: true, ...ZERO, rejected: 1 });
  }
  return json(200, { ok: true, ...(await ingestPayload(store, account, providerFor(account, env), body, "webhook")) });
}

/** Pull Periskope history for the chats an allowlist names. Safe to rerun: stored events are deduplicated. */
export async function pullPeriskopeHistory(store: PilotStore, account: PilotAccount, provider: CommunicationProvider, opts: { maxPages?: number } = {}) {
  if (account.providerKind !== "periskope") throw Error("History pull is for Periskope accounts; Meta pushes history by webhook");
  const totals = { ...ZERO };
  const engineAccount = { ...toEngineAccount(account), state: "connected" as const, stateReason: "", historyCursor: null, historyComplete: false, historyIssue: null, revocation: [] };
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = await provider.fetchHistory(engineAccount, cursor);
    for (const raw of page.events) add(totals, await ingestPayload(store, account, provider, raw, "history"));
    cursor = page.nextCursor;
    pages++;
  } while (cursor && pages < (opts.maxPages ?? 500));
  return { pages, complete: cursor === null, ...totals };
}

const toEngineAccount = (account: PilotAccount) => ({ id: account.id, merchantId: PILOT_MERCHANT, providerKind: account.providerKind, label: account.label, purpose: "authorized_test_number" as const, consent: account.consent });

/** Rebuild one account from storage and read it: conversations, messages and the outreach tracker. */
export async function loadAccountView(store: PilotStore, account: PilotAccount, now: Date, opts: OutreachOptions = {}) {
  const engine = new CommunicationEngine({ clock: () => now });
  const provider = account.providerKind !== "periskope" ? providerFor(account) : new PeriskopeProvider({ token: "-", phone: account.routingKey, historyChats: [] });
  await engine.addAccount(toEngineAccount(account), provider);
  const stored = await store.events(account.id);
  for (const row of stored) engine.ingestNormalized(PILOT_MERCHANT, account.id, [row.event], row.via, row.providerKind);
  const view = engine.merchantView(PILOT_MERCHANT);
  const engineAccount = view.accounts[0];
  // A linked phone (Periskope or our own Mac) has no completeness signal: we cannot know how much of the past the phone kept.
  if (account.providerKind !== "meta_cloud_api") engineAccount.historyComplete = false;
  return {
    engine,
    view,
    outreach: outreachTracker(engine, PILOT_MERCHANT, now, opts),
    history: account.providerKind === "meta_cloud_api"
      ? engineAccount.historyProgress?.declined ? "declined" : engineAccount.historyComplete ? "complete" : engineAccount.historyProgress ? `in progress (${engineAccount.historyProgress.percent ?? "?"}%)` : "not received yet"
      : "unknown depth (a linked phone does not say how far back it goes)",
    storedEvents: stored.length,
    groups: groupRows(stored, now, opts),
  };
}

/** What the page shows for each stored group: its status, who asked us, and which messages were to us. */
function groupRows(stored: StoredEvent[], now: Date, opts: OutreachOptions) {
  const messages = stored.flatMap(({ event: e }) => (e.type === "message" && e.conversationKind === "group" ? [e] : [])).sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  return [...new Set(messages.map((m) => m.providerConversationId))].map((id) => {
    const mine = messages.filter((m) => m.providerConversationId === id), ours = mine.filter((m) => m.fromBusiness), theirs = mine.filter((m) => !m.fromBusiness);
    const lastOurs = ours.at(-1)?.sentAt ?? null, asked = theirs.find((m) => m.addressedToUs && (!lastOurs || m.sentAt > lastOurs));
    return {
      id, ...classifyGroup({ lastOurs, lastTheirs: theirs.at(-1)?.sentAt ?? null, askedAt: asked?.sentAt ?? null }, now, opts),
      asker: asked?.sender.displayName ?? null, firstAt: mine[0].sentAt, ours: ours.length, theirs: theirs.length,
      toUs: new Set(theirs.filter((m) => m.addressedToUs).map((m) => m.providerMessageId)),
    };
  }).sort((a, b) => b.hours - a.hours);
}

/** Accounts a signed-in user may see: only those that list them as a viewer, and only active or revoked ones they were given. */
export function visibleAccounts(accounts: PilotAccount[], userId: string | null | undefined) {
  if (!userId) return [];
  return accounts.filter((a) => a.viewerUserIds.includes(userId));
}

function add(into: IngestCounts, c: IngestCounts) {
  for (const k of Object.keys(into) as (keyof IngestCounts)[]) into[k] += c[k];
}

// ── Choosing which chats are tracked (owner only) ──────────────────────────

/** Only the account's owner decides which of their chats Threadflo reads. Viewers cannot. */
export const canManage = (account: PilotAccount, userId: string | null | undefined) => Boolean(userId) && account.ownerUserId === userId && account.state === "active";

/**
 * Start tracking one contact on an allowlist account: add the number to the policy, then
 * (Periskope) pull that chat's past messages. Nothing else is requested from the provider.
 */
export async function trackNumber(store: PilotStore, account: PilotAccount, input: string, provider?: CommunicationProvider, name?: string | null) {
  if (account.state !== "active") throw Error("This account is revoked");
  if (account.chatPolicy.mode !== "allowlist") throw Error("This account stores every chat except excluded numbers; tracking a single number applies to allowlist accounts");
  const phone = normalisePhone(input);
  if (!phone) throw Error("Enter a WhatsApp number with country code, e.g. +91 98765 43210");
  if (phone === internationalPhone(account.routingKey)) throw Error("That is the account's own number");
  const label = (name ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 60);
  const names = { ...(account.chatPolicy.names ?? {}) };
  if (label) names[phone] = label;
  const policy = { ...account.chatPolicy, numbers: [...new Set([...account.chatPolicy.numbers, phone])], ...(Object.keys(names).length ? { names } : {}) };
  await store.setPolicy(account.id, policy);
  const updated = { ...account, chatPolicy: policy };
  if (account.providerKind !== "periskope") return { phone, history: null }; // Meta history arrives once, by webhook
  const reader = provider ?? new PeriskopeProvider({ token: process.env.THREADFLO_HQ_WHATSAPP_PERISKOPE_API_KEY ?? "", phone: account.routingKey, historyChats: [phone] });
  return { phone, history: await pullPeriskopeHistory(store, updated, reader) };
}

/** Stop tracking one contact: remove the number and delete everything stored from that chat. */
export async function untrackNumber(store: PilotStore, account: PilotAccount, input: string) {
  const phone = normalisePhone(input);
  if (!phone) throw Error("Not a valid number");
  if (account.chatPolicy.mode !== "allowlist") throw Error("Only allowlist accounts track single numbers");
  const names = { ...(account.chatPolicy.names ?? {}) };
  delete names[phone];
  await store.setPolicy(account.id, { mode: account.chatPolicy.mode, numbers: account.chatPolicy.numbers.filter((n) => n !== phone), groups: account.chatPolicy.groups, ...(Object.keys(names).length ? { names } : {}), ...(account.chatPolicy.groupInfo ? { groupInfo: account.chatPolicy.groupInfo } : {}) });
  // Meta keys a chat by the bare number, Periskope by number@c.us.
  return (await store.forgetChat(account.id, phone)) + (await store.forgetChat(account.id, `${phone}@c.us`));
}

export const MAX_CONTACTS = 500;
export const MAX_GROUPS = 30;

/**
 * People and groups the owner ticked on their own Mac. Adds only: stopping deletes what HQ stored, so it is done in HQ.
 * Returns the new policy, and whether the database refused the groups (migration 015 not applied): people are kept then.
 */
export async function trackChosen(store: PilotStore, account: PilotAccount, contacts: unknown, groups: unknown): Promise<{ policy: ChatPolicy; groupsRefused: boolean } | null> {
  if (!Array.isArray(contacts) || !Array.isArray(groups) || contacts.length > MAX_CONTACTS || groups.length > MAX_GROUPS) return null;
  const policy = account.chatPolicy, own = internationalPhone(account.routingKey);
  const numbers = new Set(policy.numbers), names = { ...policy.names };
  for (const c of contacts) {
    const phone = typeof c?.phone === "string" && /^[1-9]\d{6,14}$/.test(c.phone) ? internationalPhone(c.phone) : null;
    if (!phone || phone === own) return null;
    numbers.add(phone);
    const name = plain(c.name, 60);
    if (name) names[phone] ??= name;
  }
  const ids = new Set(policy.groups), groupInfo = { ...policy.groupInfo };
  for (const g of groups) {
    const name = plain(g?.name, 80);
    if (!isGroup(g?.id) || !name) return null;
    ids.add(g.id);
    groupInfo[g.id] = { name, size: Number.isInteger(g.size) ? g.size : null };
  }
  if (numbers.size > MAX_CONTACTS || ids.size > MAX_GROUPS) return null;
  const next = parsePolicy({ mode: policy.mode, numbers: [...numbers], groups: [...ids], names, groupInfo }, { stored: true });
  try {
    await store.setPolicy(account.id, next);
    return { policy: next, groupsRefused: false };
  } catch (error) {
    if ((error as { code?: string })?.code !== "23514" || !groups.length) throw error; // a check constraint
    const people = parsePolicy({ ...next, groups: policy.groups, groupInfo: policy.groupInfo }, { stored: true });
    await store.setPolicy(account.id, people);
    return { policy: people, groupsRefused: true };
  }
}

/** Stop reading one group and delete everything stored from it. */
export async function untrackGroup(store: PilotStore, account: PilotAccount, id: string) {
  if (!isGroup(id) || !account.chatPolicy.groups.includes(id)) throw Error("That group is not tracked");
  await store.setPolicy(account.id, parsePolicy({ ...account.chatPolicy, groups: account.chatPolicy.groups.filter((g) => g !== id) }, { stored: true }));
  return store.forgetChat(account.id, id);
}

// ── HQ Sales ───────────────────────────────────────────────────────────────


/**
 * Rows for HQ Sales (on Today before 26 December 2026): chats on accounts this founder may see where a reply or a follow-up is due.
 * Built from who wrote when, so no message text leaves the database. Unnamed contacts show a masked number.
 * Null when no account lists this founder, so Sales does not link to a page they cannot open.
 */
export async function whatsappAttention(store: PilotStore, founderId: string, now: Date, opts: OutreachOptions = {}): Promise<WhatsAppAttention[] | null> {
  const visible = visibleAccounts(await store.accounts(), founderId);
  if (!visible.length) return null;
  const accounts = visible.filter((a) => a.state === "active");
  if (!accounts.length) return [];
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const names = (accountId: string, phone: string | null) => (phone && byId.get(accountId)?.chatPolicy.names?.[internationalPhone(phone) ?? ""]) || null;
  const offline = accounts.flatMap((a): WhatsAppAttention[] => {
    const why = connectorProblem(a, now);
    return why ? [{ account: a.label, mine: a.ownerUserId === founderId, contact: why, kind: "offline", waited: "", since: a.connector?.seenAt ?? now.toISOString() }] : [];
  });
  const chats = outreachDigest(await store.chatSummaries(accounts.map((a) => a.id)), names, now, opts)
    .filter((r) => r.status === "needs_our_reply" || r.status === "follow_up_due")
    .map((r) => {
      const account = byId.get(r.accountId)!;
      return {
        account: account.label,
        mine: account.ownerUserId === founderId,
        contact: r.name ?? maskPhone(internationalPhone(r.phone)),
        kind: r.status === "needs_our_reply" ? "reply" as const : "follow_up" as const,
        waited: r.hours < 48 ? `${r.hours} hours` : `${r.days} days`,
        since: r.lastAt,
      };
    });
  const groups = (await store.groupSummaries(accounts.map((a) => a.id))).flatMap((g): WhatsAppAttention[] => {
    const account = byId.get(g.accountId)!, name = account.chatPolicy.groupInfo?.[g.conversationKey]?.name, v = classifyGroup(g, now, opts);
    return account.chatPolicy.groups.includes(g.conversationKey) && groupDue(v.status)
      ? [{ account: account.label, mine: account.ownerUserId === founderId, contact: name ?? "a group", group: true, kind: v.status === "asked_us" ? "reply" : "follow_up", waited: v.waited, since: v.since }] : [];
  });
  return [...offline, ...chats, ...groups];
}

/** The accounts this founder may see, for HQ's Connections page: whether each is working. No numbers, names or text. */
export async function whatsappConnections(store: PilotStore, founderId: string, now: Date): Promise<WhatsAppConnection[]> {
  return visibleAccounts(await store.accounts(), founderId).map((a) => {
    const problem = a.state === "active" ? connectorProblem(a, now) : null, c = a.connector;
    const state = a.state !== "active" ? "off" : problem ? "problem" : a.providerKind !== "linked_device" ? "on" : !c?.hasKey ? "unset" : c.connectedAt ? "on" : "waiting";
    return { label: a.label, mine: a.ownerUserId === founderId, state, problem, seenAt: c?.connectedAt ?? c?.seenAt ?? null, tracked: a.chatPolicy.mode === "allowlist" ? a.chatPolicy.numbers.length + a.chatPolicy.groups.length : null };
  });
}

/** Why the Mac connector needs its owner, in plain words, or null. A Mac asleep overnight is normal; a day is not. */
export function connectorProblem(account: PilotAccount, now: Date): string | null {
  const c = account.connector;
  if (!c?.hasKey || !c.state) return null; // not set up yet
  const stopped: Partial<Record<typeof c.state, string>> = {
    logged_out: "The Mac was unlinked from WhatsApp. Link it again.",
    restricted: "WhatsApp refused the connection. Check the phone for a warning before linking again.",
    replaced: "Another program took over this connection. Close it, then restart the connector.",
    outdated: "WhatsApp no longer accepts this version of the connector. It needs an update.",
    wrong_number: "A different phone was linked. Link the number on this account.",
  };
  if (stopped[c.state]) return stopped[c.state]!;
  const last = c.connectedAt ?? c.seenAt;
  const hours = last ? Math.floor((now.getTime() - Date.parse(last)) / 3_600_000) : 0;
  return hours >= 24 ? `The Mac has not been connected for ${hours < 48 ? `${hours} hours` : `${Math.floor(hours / 24)} days`}. Wake it and check it is online.` : null;
}
