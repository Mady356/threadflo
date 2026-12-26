import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { currentText } from "@/lib/communication-lab/intelligence";
import { pilotStore } from "@/lib/communication-pilot/db";
import { GROUP_LABEL, groupDue, STATUS_LABEL, type GroupStatus, type OutreachRow } from "@/lib/communication-pilot/outreach";
import { internationalPhone } from "@/lib/communication-pilot/policy";
import { createConnectorKey, pickerLink } from "@/lib/communication-pilot/connector";
import { canManage, connectorProblem, loadAccountView, pilotEnabled, trackNumber, untrackGroup, untrackNumber, visibleAccounts } from "@/lib/communication-pilot/service";
import type { PilotAccount } from "@/lib/communication-pilot/store";
import { formatPhone, maskPhone } from "@/lib/communications/phone";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import work from "../control-room/map/hq-work.module.css";
import { Glyph } from "../control-room/map/journey-icon";
import { salesUrl } from "../control-room/map/journey-model";
import hq from "../control-room/map/today.module.css";
import { ConnectorKey } from "./connector-key";
import { Contacts, type Outcome } from "./contacts";
import { HqFrame } from "./frame";
import styles from "./outreach.module.css";
import { When } from "./when";

export const dynamic = "force-dynamic";
// The hosted HQ database is in the US; keep HQ functions next to it.
export const preferredRegion = "iad1";
export const metadata: Metadata = { title: "WhatsApp outreach | Threadflo", robots: { index: false, follow: false } };

/**
 * WhatsApp outreach (Figma page 13, frames 97 connected, 98 set up, 99 stopped; the page on the Mac is 103 and 104): a founder's own number, read-only.
 * Hidden (404) unless THREADFLO_HQ_WHATSAPP=1 and the signed-in founder is a viewer of at least one account; each
 * viewer sees only the accounts that list them. Only the account's owner sees full numbers and can change anything.
 */
async function founder() {
  if (!pilotEnabled() || !hostedHqConfig()) notFound();
  return requireEngineeringFounder();
}

/** The account, if the signed-in founder owns it. Every action re-checks this on the server. */
async function ownedAccount(id: string) {
  const user = await founder();
  const account = (await pilotStore().accounts()).find((a) => a.id === String(id));
  if (!user || !account || !canManage(account, user.id)) notFound();
  return account;
}

async function track(id: string, number: string, name: string): Promise<Outcome> {
  "use server";
  const account = await ownedAccount(id);
  try {
    const r = await trackNumber(pilotStore(), account, String(number), undefined, String(name));
    return { ok: true, text: `Now tracking ${formatPhone(r.phone)}.${r.history ? ` ${r.history.kept} past messages read${r.history.complete ? "" : "; more remain, try again later"}.` : ""}` };
  } catch (error) { return { ok: false, text: (error as Error).message }; }
}

async function untrack(id: string, number: string): Promise<Outcome> {
  "use server";
  const account = await ownedAccount(id);
  try {
    const removed = String(number).endsWith("@g.us") ? await untrackGroup(pilotStore(), account, String(number)) : await untrackNumber(pilotStore(), account, String(number));
    return { ok: true, text: `Stopped tracking. ${removed === 1 ? "1 stored item" : `${removed} stored items`} from that chat deleted.` };
  } catch (error) { return { ok: false, text: (error as Error).message }; }
}

async function createKey(id: string) {
  "use server";
  return createConnectorKey(pilotStore(), await ownedAccount(id));
}

type Loaded = Awaited<ReturnType<typeof loadAccountView>>;
type Log = Awaited<ReturnType<ReturnType<typeof pilotStore>["recentLog"]>>;
type Tone = "warn" | "accent" | "ok" | "neutral";

export default async function Page() {
  const user = await founder();
  const store = pilotStore();
  const accounts = visibleAccounts(await store.accounts(), user?.id);
  if (!user || !accounts.length) notFound();
  const now = new Date();
  const loaded = await Promise.all(accounts.map(async (account) => ({ account, data: await loadAccountView(store, account, now), log: await store.recentLog(account.id, 10),
    pick: canManage(account, user.id) ? await pickerLink(store, account, now) : null })));
  const one = accounts.length === 1 ? accounts[0] : null;
  const mine = accounts.every((a) => a.ownerUserId === user.id);

  return <HqFrame>
    <div className={`${hq.surface} ${work.hq} ${styles.page}`}>
      <nav className={`${work.crumbs} ${styles.crumbs}`} aria-label="Path"><Link href={salesUrl + "#whatsapp"} prefetch={false}>Sales</Link><Glyph name="chevron-right" /><strong aria-current="page">WhatsApp outreach</strong></nav>
      <header className={hq.head}><div><h1>WhatsApp outreach</h1>
        <p>{one ? `${one.label}. ` : ""}Who is waiting for a reply, read from the chats {mine ? "you track" : "the number’s owner tracks"}. HQ only reads: it never sends a message.</p></div></header>
      {loaded.map(({ account, data, log, pick }) => <div key={account.id}>
        {!one && <h2 className={styles.accountName}>{account.label}</h2>}
        <Account account={account} data={data} log={log} pick={pick} owner={account.ownerUserId === user.id} manage={canManage(account, user.id)} now={now} />
      </div>)}
    </div>
  </HqFrame>;
}

function Account({ account, data, log, pick, owner, manage, now }: { account: PilotAccount; data: Loaded; log: Log; pick: string | null; owner: boolean; manage: boolean; now: Date }) {
  const phone = (digits: string | null) => (owner ? formatPhone(digits) || "Number hidden" : maskPhone(digits));
  /** The owner's own name for a contact comes first; WhatsApp's profile name is only a fallback. */
  const named = (digits: string | null) => (digits && account.chatPolicy.names?.[internationalPhone(digits) ?? ""]) || null;
  const connector = account.connector;
  const problem = connector ? connectorProblem(account, now) : null;
  const linking = Boolean(connector && !connector.state);
  const due = data.outreach.filter((r) => r.status === "needs_our_reply" || r.status === "follow_up_due");
  const rest = data.outreach.filter((r) => !due.includes(r));
  const groups = data.groups.flatMap((g) => {
    const chat = data.view.conversations.find((c) => c.kind === "group" && c.providerConversationId === g.id);
    return chat ? [{ ...g, chat: chat.id, info: account.chatPolicy.groupInfo?.[g.id], title: account.chatPolicy.groupInfo?.[g.id]?.name ?? chat.title ?? "Group chat" }] : [];
  });
  const groupsDue = groups.filter((g) => groupDue(g.status)), groupsRest = groups.filter((g) => !groupDue(g.status));
  const waiting = due.length + groupsDue.length, others = rest.length + groupsRest.length;
  const allowlist = account.chatPolicy.mode === "allowlist";
  const thread = (id: string, toUs?: Set<string>) => <Thread data={data} id={id} named={named} toUs={toUs} />;
  const chat = (r: OutreachRow) => <Chat key={r.conversationId} status={r.status} eyebrow={STATUS_LABEL[r.status]} title={named(r.contactPhone) || r.contactName || "Contact"}
    detail={<>{r.reason} · <span className={styles.phone}>{phone(r.contactPhone)}</span></>}>
    <p>Started by {r.startedBy === "us" ? "us" : "them"} on <When at={r.firstSeenAt} style="day" /> · {r.outbound} from us, {r.inbound} from them{r.historyComplete ? "" : " · earlier messages may be missing"}</p>
    {thread(r.conversationId)}
  </Chat>;
  const asked = (g: (typeof groups)[number]) => `${g.asker ?? "Someone"} asked you ${g.waited} ago`;
  const said: Record<GroupStatus, (g: (typeof groups)[number]) => string> = {
    asked_us: (g) => `${asked(g)}, and ${owner ? "you have" : "nobody on this number has"} not written since`, asked_recently: asked,
    follow_up_due: (g) => `Nobody has answered for ${g.waited}`, waiting: (g) => `${owner ? "You" : "This number"} wrote ${g.waited} ago`, quiet: () => `Others are talking. Nobody has asked ${owner ? "you" : "this number"} anything`,
  };
  const group = (g: (typeof groups)[number]) => <Chat key={g.id} status={g.status} eyebrow={GROUP_LABEL[g.status]} title={g.title} detail={said[g.status](g)}>
    <p>{g.info?.size ? `${g.info.size} people · ` : ""}since <When at={g.firstAt} style="day" /> · {g.ours} from us, {g.theirs} from others · earlier messages may be missing</p>
    {thread(g.chat, g.toUs)}
  </Chat>;
  // Replies before follow-ups, for people and groups together.
  const needs = [...due.filter((r) => r.status === "needs_our_reply").map(chat), ...groupsDue.filter((g) => g.status === "asked_us").map(group), ...due.filter((r) => r.status === "follow_up_due").map(chat), ...groupsDue.filter((g) => g.status === "follow_up_due").map(group)];

  return <div className={hq.pair} data-wide>
    <div>
      {problem && <div className={`${hq.quiet} ${styles.alert}`} role="status"><span className={hq.tile} data-tone="warn"><Glyph name="triangle-alert" /></span>
        <span><strong>WhatsApp has stopped updating</strong><small>{problem}{(connector?.connectedAt ?? connector?.seenAt) && <> Everything below is as of <When at={(connector!.connectedAt ?? connector!.seenAt)!} />.</>}</small></span></div>}
      {linking && manage && <Setup />}
      {data.outreach.length + groups.length === 0 ? <section className={hq.section}><h2>Chats</h2>
        <Empty title="No chats yet">{linking ? "They appear here once the Mac is linked and someone you chose has messages." : "They appear here when someone being tracked has messages."}</Empty></section> : <>
        <section className={hq.section}>
          <h2>{owner ? "Needs you" : "Needs a reply or follow-up"}{waiting > 0 && <span className={hq.count}>{waiting}</span>}</h2>
          {waiting ? <><p className={hq.sub}>A reply or a follow-up is due. Replies first, longest wait first.</p><ul className={styles.chats}>{needs}</ul></>
            : <Empty ok title="Nobody is waiting">Replies due after a day and follow-ups due after three days show up here.</Empty>}
        </section>
        {others > 0 && <section className={hq.section}>
          <h2>Everyone else<small>{others === 1 ? "1 chat" : `${others} chats`}</small></h2>
          <p className={hq.sub}>Nothing is due{owner ? " from you" : ""}.</p>
          <ul className={styles.chats}>{rest.map(chat)}{groupsRest.map(group)}</ul>
        </section>}
      </>}
    </div>
    <div>
      <section className={hq.section}>
        <h2>Connection</h2>
        <Connection account={account} owner={owner} problem={problem} now={now} />
        {connector && manage && <ConnectorKey account={account.id} hasKey={connector.hasKey} create={createKey} />}
      </section>
      {manage && allowlist && <Contacts account={account.id} pick={connector ? pick && connector.state ? pick : "later" : null} track={track} untrack={untrack}
        contacts={account.chatPolicy.numbers.map((n) => ({ number: `+${n}`, name: account.chatPolicy.names?.[n] ?? null, phone: formatPhone(n) }))}
        groups={account.chatPolicy.groups.map((id) => ({ id, name: account.chatPolicy.groupInfo?.[id]?.name ?? "Group", size: account.chatPolicy.groupInfo?.[id]?.size ?? null }))} />}
      <section className={hq.section}>
        <h2>What HQ keeps</h2>
        <dl className={styles.pairs}>
          <div><dt>Stored</dt><dd>{data.view.messages.length === 0 ? "Nothing yet" : data.view.messages.length === 1 ? "1 message" : `${data.view.messages.length} messages`}</dd></div>
          <div><dt>Kept for</dt><dd>{account.retentionDays} days</dd></div>
          <div><dt>Past messages</dt><dd>{account.providerKind === "meta_cloud_api" ? data.history[0].toUpperCase() + data.history.slice(1) : "As far back as the phone sent"}</dd></div>
          {!allowlist && <div><dt>Chats read</dt><dd>All except {account.chatPolicy.numbers.length} excluded</dd></div>}
          <div><dt>Sent by HQ</dt><dd>Nothing, ever</dd></div>
        </dl>
        <details className={styles.deliveries}><summary><Glyph name="chevron-down" />Recent deliveries</summary>
          {log.length ? <ul>{log.map((l, i) => <li key={i}><When at={l.receivedAt} /> · {delivery(l)}</li>)}</ul> : <p className={hq.sub}>Nothing has arrived yet.</p>}
        </details>
      </section>
    </div>
  </div>;
}

const LOOK: Record<OutreachRow["status"] | GroupStatus, [icon: string, tone: string]> = {
  needs_our_reply: ["message-circle", "warn"], follow_up_due: ["clock-3", "accent"], reply_soon: ["message-circle", "quiet"],
  waiting_for_reply: ["message-circle", "quiet"], no_response: ["message-circle", "quiet"],
  asked_us: ["users", "warn"], asked_recently: ["users", "quiet"], waiting: ["users", "quiet"], quiet: ["users", "quiet"],
};

function Chat({ status, eyebrow, title, detail, children }: { status: keyof typeof LOOK; eyebrow: string; title: string; detail: ReactNode; children: ReactNode }) {
  const [icon, tone] = LOOK[status];
  return <li><details className={styles.chat}>
    <summary><span className={hq.tile} data-tone={tone}><Glyph name={icon} /></span>
      <span className={hq.text}><small data-tone={tone}>{eyebrow}</small><strong>{title}</strong><small>{detail}</small></span>
      <span className={styles.show}><Glyph name="chevron-down" /></span></summary>
    <div className={styles.thread}>{children}</div>
  </details></li>;
}

function Thread({ data, id, named, toUs }: { data: Loaded; id: string; named: (phone: string | null) => string | null; toUs?: Set<string> }) {
  const sender = (key: string) => {
    const i = data.view.identities.find((x) => x.id === key);
    return i?.isBusiness ? "Us" : named(i?.phone ?? null) || i?.displayName || "Contact";
  };
  return <ol>{data.engine.conversationMessages(data.view.accounts[0].merchantId, id).map((m) => <li key={m.id} data-ours={m.direction === "outbound_observed" || undefined}>
    {toUs?.has(m.providerMessageId) && <b>Asked you</b>}
    {m.state === "deleted" ? <em>Deleted by sender</em> : currentText(m) || (m.body.type === "media" ? "[media, not downloaded]" : m.body.type === "unsupported" ? `[${m.body.providerType}]` : "")}
    <small>{sender(m.senderId)} · <When at={m.sentAt} />{m.status ? ` · ${m.status}` : ""}{m.state !== "active" && m.state !== "deleted" ? ` · ${m.state}` : ""}</small>
  </li>)}</ol>;
}

function Connection({ account, owner, problem, now }: { account: PilotAccount; owner: boolean; problem: string | null; now: Date }) {
  const c = account.connector;
  const name = account.providerKind === "meta_cloud_api" ? "WhatsApp Business (official)" : account.providerKind === "periskope" ? "Periskope" : owner ? "Your Mac" : "The linked Mac";
  // The Mac reports in every minute. A quarter of an hour of silence means asleep or offline, which is normal; a day is a problem.
  const silent = !c?.seenAt || now.getTime() - Date.parse(c.seenAt) > 15 * 60_000;
  const [label, tone]: [string, Tone] = account.state === "revoked" ? ["Revoked", "neutral"] : problem ? ["Stopped", "warn"] : !c ? ["Active", "ok"]
    : !c.hasKey ? ["Not set up", "neutral"] : !c.state ? ["Waiting for the Mac", "accent"] : silent ? ["Asleep or offline", "neutral"] : c.state === "connected" ? ["Connected", "ok"] : ["Connecting", "accent"];
  return <ul className={hq.macs}><li><Glyph name={c ? "laptop" : "message-circle"} />
    <span><strong>{name}</strong><small>{account.state === "revoked" ? "No new messages are stored" : !c ? "Messages arrive as they are sent" : c.seenAt ? <>Last heard from <When at={c.seenAt} style="ago" /></> : c.hasKey ? "Paste the key into the setup on the Mac" : "No connection key yet"}</small></span>
    <span className={work.tag} data-tone={tone}>{label}</span></li></ul>;
}

function Setup() {
  const steps = [["Create the connection key", "It is shown once. Paste it into the setup on the Mac, never into a chat."],
    ["Run the setup and scan the code", "On the phone: WhatsApp, Linked devices, Link a device."],
    ["Tick the people and groups to read", "A private page opens on the Mac with your chats. Past messages come over for the ones you tick."]];
  return <section className={hq.section}><h2>Set up<small>On the Mac that will stay linked</small></h2>
    <ol className={styles.steps}>{steps.map(([title, detail], i) => <li key={title}><span className={hq.avatar} aria-hidden="true">{i + 1}</span>
      <span className={hq.text}><strong>{title}</strong><small>{detail}</small></span></li>)}</ol></section>;
}

const Empty = ({ title, ok, children }: { title: string; ok?: boolean; children: ReactNode }) => <div className={hq.quiet}>
  <span className={hq.tile} data-tone={ok ? "ok" : "quiet"}><Glyph name={ok ? "circle-check" : "message-circle"} /></span><span><strong>{title}</strong><small>{children}</small></span></div>;

/** What one delivery did, in words: "3 stored, 1 already had, 12 from other chats dropped". Counts only. */
function delivery(l: Log[number]) {
  const parts = [[l.kept, "stored"], [l.duplicate, "already had"], [l.skippedChat + l.skippedGroup, "from other chats dropped"], [l.skippedUnknown, "for unknown messages"], [l.rejected, "rejected"]] as const;
  return (parts.filter(([n]) => n).map(([n, what]) => `${n} ${what}`).join(", ") || "Nothing new") + (l.detail ? `. ${l.detail}` : "");
}
