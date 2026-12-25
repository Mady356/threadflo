"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { isOnline, relativeTime } from "@/lib/living-map/hq-work";
import {
  accountFlags, accountStatus, cadenceText, fieldProblem, flagLabel, flagTone, formatMoney, formatTotal, limits, linkHost, loginIsLink,
  longDay, LogisticsError, minor, monthlyCosts, needsALook, personName, readFields, secretMessage, serviceIcon, shortDay, statusReasons,
  tabOf, upcomingRenewals, type AccountFlag, type AccountView, type ContactView, type CostView, type DocumentView, type LogisticsKind,
  type LogisticsTab, type LogisticsView, type RuleView, type SettingView,
} from "@/lib/living-map/hq-logistics-view";
import { settingGroups, settingHint } from "@/lib/living-map/hq-logistics-settings";
import { connectUrl } from "./journey-model";
import { macsUrl, Tag, type Queue } from "./hq-work";
import { Documents, FilePanel, useFiles, type FileEditing } from "./logistics-files";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import base from "./overview.module.css";
import work from "./hq-work.module.css";
import styles from "./logistics.module.css";

/**
 * Logistics, HQ's fourth place (Figma page 13, frame 113 Logistics v2; 81 Add or edit an account, 82 Empty state).
 * One thing at a time, in four tabs: Logins (accounts, who can sign in and where each login lives), Expenses (what
 * Threadflo pays each month and what renews next), Setup (the names of HQ's settings, Macs, connections) and People &
 * docs (contacts, company documents, house rules). What needs a look is one strip on top. HQ never stores a secret, and
 * works out every status itself. See docs/architecture/hq-logistics.md.
 * Documents lists links and the files HQ stores (logistics-files.tsx, docs/architecture/hq-files.md).
 */

type Tab = LogisticsTab;
const tabs: [Tab, string][] = [["logins", "Logins"], ["expenses", "Expenses"], ["setup", "Setup"], ["people", "People & docs"]];


const endpoint = "/api/internal/hq-worker/logistics";
type Load = { status: "loading" | "ready" | "unset" | "failed"; data: LogisticsView | null };

/** One GET when the page opens and one each time the workspace snapshot refreshes, like the Mac queue. */
function useLogistics(enabled: boolean, tick: unknown): Load & { reload: () => void } {
  const [state, setState] = useState<Load>({ status: "loading", data: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (controller.signal.aborted) return;
      if (response.status === 404) return setState({ status: "unset", data: null });
      if (!response.ok) throw new Error();
      const value = await response.json() as LogisticsView;
      if (!Array.isArray(value?.accounts) || !Array.isArray(value.settings)) throw new Error();
      if (!controller.signal.aborted) setState({ status: "ready", data: value });
    }).catch(() => {
      if (!controller.signal.aborted) setState(previous => previous.data ? previous : { status: "failed", data: null });
    });
    return () => controller.abort();
  }, [enabled, tick, again]);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  return { ...state, reload };
}

async function send(body: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({}));
    return response.ok ? { ok: true } : { ok: false, error: typeof value?.error === "string" ? value.error : response.status === 404 ? "not_found" : "failed" };
  } catch { return { ok: false, error: "failed" }; }
}

const problems: Record<string, string> = {
  private_text: secretMessage,
  entry_changed: "Your co-founder changed this while you were editing. Close it and open it again to see their change.",
  unknown_entry: "This entry was deleted by your co-founder.",
  logistics_unstored: "Logistics isn’t set up on this HQ yet: its database is missing the Logistics tables (migration 007).",
  invalid_command: "Check the fields: one is empty, too long or not in the form HQ expects.",
  not_found: "Logistics isn’t available on this HQ.",
  origin_denied: "This page is not on the HQ’s own address. Reload it from HQ.",
};
const problem = (code: string) => problems[code] ?? "HQ couldn’t save this. Try again.";

/** "You", the co-founder's name when HQ knows it, or "a founder". */
function editor(snapshot: MapSnapshot, id: string) {
  if (id === snapshot.author) return "you";
  const others = snapshot.today?.founders.filter(founder => !founder.self) ?? [];
  return others.length === 1 ? others[0].name : "a founder";
}

type Editing = { kind: LogisticsKind; entry: AccountView | CostView | ContactView | DocumentView | RuleView | null; position?: number };

/** A phone gets the short list of accounts, not the table. */
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 735px)");
    const follow = () => setNarrow(query.matches);
    follow();
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);
  return narrow;
}

export function Logistics({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  const load = useLogistics(founder, snapshot);
  const files = useFiles(founder, snapshot);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [fileEditing, setFileEditing] = useState<FileEditing | null>(null);
  const [tab, setTab] = useState<Tab>(() => typeof window === "undefined" ? "logins" : tabOf(window.location.hash));
  const close = useCallback(() => setEditing(null), []);
  const closeFile = useCallback(() => setFileEditing(null), []);
  const narrow = useNarrow();
  useEffect(() => {
    const follow = () => setTab(tabOf(window.location.hash));
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  if (!founder) return <div className={base.surface}><div className={base.body}><p role="status">Sign in as a founder to see Logistics.</p></div></div>;
  const data = load.data;
  // One side panel at a time.
  const open = (next: Editing) => { setFileEditing(null); setEditing(next); };
  const openFile = (next: FileEditing) => { setEditing(null); setFileEditing(next); };
  const saved = () => { setEditing(null); load.reload(); };
  const savedFile = () => { setFileEditing(null); files.reload(); };
  const who = (id: string) => editor(snapshot, id);

  if (load.status === "loading") return <div className={base.surface}><div className={base.body}><p role="status">Loading Logistics…</p></div></div>;
  if (!data) return <div className={`${base.surface} ${work.hq}`}><div className={base.body}>
    <header className={work.head}><div><h1>Logistics</h1><p>Logins, expenses and the setup that keep Threadflo running.</p></div></header>
    <div className={work.calm} role="status">
      <strong>{load.status === "unset" ? "Logistics isn’t available on this HQ." : "Logistics couldn’t be loaded."}</strong>
      <p>{load.status === "unset" ? "It runs on the hosted HQ only, like the Mac queue." : "Try again in a moment. Nothing was changed."}</p>
    </div>
  </div></div>;

  const empty = data.state !== "ready" || !(data.accounts.length || data.costs.length || data.contacts.length || data.documents.length || data.rules.length ||
    files.data?.files.length);
  const editable = data.state === "ready";
  const openAccount = (id: string) => { const entry = data.accounts.find(account => account.id === id); if (entry) open({ kind: "account", entry }); };
  const setup = <>
    <Settings settings={data.settings} />
    <div className={styles.pair}>
      <Devices queue={queue} />
      <section className={base.card} aria-labelledby="logistics-connections">
        <h2 id="logistics-connections" className={styles.cardHead}>Connections<Link href={connectUrl} prefetch={false}>Open <Glyph name="arrow-right" /></Link></h2>
        <small>WhatsApp, Slack, connected chats, notifications and the rest.</small>
      </section>
    </div>
  </>;
  const panels = <>
    {editing && <Panel key={(editing.entry?.id ?? "new") + editing.kind} editing={editing} data={data} snapshot={snapshot} close={close} saved={saved} />}
    {fileEditing && <FilePanel key={fileEditing.kind === "file" ? fileEditing.entry.id + String(Boolean(fileEditing.confirm)) : "upload"} editing={fileEditing} who={who} close={closeFile} saved={savedFile} />}
  </>;
  const busy = Boolean(editing || fileEditing);
  if (empty) return <div className={`${base.surface} ${work.hq} ${styles.page} ${styles.calm}`} data-panel={busy || undefined}>
    <EmptyState data={data} open={open} upload={files.data?.state === "ready" ? () => openFile({ kind: "upload" }) : undefined} />
    {setup}
    {panels}
  </div>;

  const money = monthlyCosts(data.accounts, data.costs, data.people);
  const add: Record<Tab, [string, Editing] | null> = { logins: ["Add account", { kind: "account", entry: null }], expenses: ["Add a cost", { kind: "cost", entry: null }],
    setup: null, people: ["Add a contact", { kind: "contact", entry: null }] };
  return <div className={`${base.surface} ${work.hq} ${styles.page} ${styles.calm}`} data-panel={busy || undefined}>
    <header className={work.head}>
      <div><h1>Logistics</h1>
        <p>{[data.accounts.length === 1 ? "1 account" : data.accounts.length + " accounts", money.groups.length ? formatTotal(money.total) + " a month" : ""].filter(Boolean).join(" · ")}</p></div>
      {editable && add[tab] && <button type="button" className={work.btn} data-primary onClick={() => open(add[tab]![1])}><Glyph name="plus" />{add[tab]![0]}</button>}
    </header>
    {!busy && <NeedsALook data={data} open={openAccount} setup={() => setTab("setup")} />}
    <div className={styles.tabs} role="tablist" aria-label="Logistics">{tabs.map(([id, label]) =>
      <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tab === "logins" && <>
      {!busy && <Vault />}
      <Accounts data={data} compact={busy || narrow} selected={editing?.kind === "account" ? editing.entry?.id : undefined} open={entry => open({ kind: "account", entry })} />
    </>}
    {tab === "expenses" && <Money data={data} open={open} />}
    {tab === "setup" && setup}
    {tab === "people" && <><Contacts data={data} open={open} files={files} who={who} openFile={openFile} />{editable && <Rules rules={data.rules} open={open} />}</>}
    {panels}
  </div>;
}

function Vault({ className = "" }: { className?: string }) {
  return <p className={`${styles.vault} ${className}`}><Glyph name="lock" />
    <span>HQ never stores passwords, keys or codes. They live in the 1Password Threadflo vault; HQ only records where a login lives and who holds it.</span></p>;
}

// ---------------------------------------------------------------- Empty state (frame 82)

function EmptyState({ data, open, upload }: { data: LogisticsView; open: (next: Editing) => void; upload?: () => void }) {
  const ready = data.state === "ready";
  return <section className={`${styles.full} ${styles.empty}`} aria-labelledby="logistics-empty">
    <span className={styles.badge}><Glyph name="briefcase" /></span>
    <h1 id="logistics-empty">Logistics</h1>
    <p>One place for the housekeeping: which accounts Threadflo has, who owns each one, where its login lives, what it costs and when it renews.</p>
    {!ready && <div className={work.calm} role="status">
      <strong>{data.state === "unstored" ? "Logistics isn’t set up on this HQ yet." : "HQ can’t reach its database right now."}</strong>
      <p>{data.state === "unstored" ? "Its database is missing the Logistics tables (migration 007). Keys & settings and Devices below already work."
        : "Nothing can be added until it can. Keys & settings and Devices below still work."}</p>
    </div>}
    <div className={styles.emptyActions}>
      <button type="button" className={work.btn} data-primary disabled={!ready} onClick={() => open({ kind: "account", entry: null })}><Glyph name="plus" />Add your first account</button>
      <button type="button" className={work.btn} disabled={!ready} onClick={() => open({ kind: "contact", entry: null })}><Glyph name="user" />Add a contact</button>
      {upload && <button type="button" className={work.btn} disabled={!ready} onClick={upload}><Glyph name="plus" />Upload a file</button>}
    </div>
    <p className={styles.vault}><Glyph name="lock" /><span>HQ never stores passwords, keys or codes. Keep them in the 1Password Threadflo vault and link the vault item here.</span></p>
    <ul className={styles.sections}>
      <li><Glyph name="key-round" /><span><strong>Accounts &amp; access</strong><small>Owner, who else can sign in, where the login lives, who has 2FA</small></span></li>
      <li><Glyph name="indian-rupee" /><span><strong>Money &amp; renewals</strong><small>Plans, monthly costs and the next renewal date</small></span></li>
      <li><Glyph name="sliders-horizontal" /><span><strong>Keys &amp; settings</strong><small>Names of the settings HQ relies on, never their values</small></span></li>
      <li><Glyph name="users" /><span><strong>Contacts &amp; docs</strong><small>CA, accountant, bank, lawyer, pilot shops, company papers and stored files</small></span></li>
    </ul>
  </section>;
}

// ---------------------------------------------------------------- Accounts & access

/** The filters appear once there are more accounts than fit on a screen. Before that, the strip on top says what needs a look. */
const filterFrom = 12;
const filters: { id: "all" | "look" | AccountFlag; label: string }[] = [
  { id: "all", label: "All" }, { id: "look", label: "Needs a look" }, { id: "renewal_soon", label: "Renewing soon" },
  { id: "owner_only", label: "Owner only" }, { id: "missing_from_vault", label: "Missing from vault" },
];

function Where({ where }: { where: string | null }) {
  if (!where) return <span className={styles.missing}><b>Not in the vault yet</b><small>Add it, then link it here</small></span>;
  return loginIsLink(where)
    ? <a className={styles.where} href={where} target="_blank" rel="noreferrer noopener"><Glyph name="link" /><span>{linkHost(where)}</span></a>
    : <span className={styles.where}><Glyph name="link" /><span>{where}</span></span>;
}

function Accounts({ data, compact, selected, open }: { data: LogisticsView; compact: boolean; selected?: string; open: (entry: AccountView | null) => void }) {
  const [filter, setFilter] = useState<(typeof filters)[number]["id"]>("all");
  const flags = new Map(data.accounts.map(account => [account.id, accountFlags(account, data.today)]));
  const count = (id: (typeof filters)[number]["id"]) => data.accounts.filter(account => id === "all" || (id === "look" ? flags.get(account.id)!.length > 0
    : flags.get(account.id)!.includes(id))).length;
  const shown = data.accounts.filter(account => filter === "all" || (filter === "look" ? flags.get(account.id)!.length > 0 : flags.get(account.id)!.includes(filter)));
  const look = count("look");
  return <section className={`${base.section} ${styles.accounts}`} aria-labelledby="logistics-accounts">
    <h2 id="logistics-accounts">Logins<small>{data.accounts.length} {data.accounts.length === 1 ? "account" : "accounts"}{!compact && look ? " · " + look + " need a look" : ""}</small></h2>
    {!compact && data.accounts.length > filterFrom && <div className={styles.filters} role="group" aria-label="Show accounts">{filters.map(item =>
      <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}<span>{count(item.id)}</span></button>)}</div>}
    {!data.accounts.length ? <div className={work.calm}><strong>No accounts yet.</strong>
      <button type="button" className={`${work.link} ${styles.add}`} onClick={() => open(null)}>Add the first account</button></div>
    : compact ? <ul className={styles.compact}>{data.accounts.map(account => {
      const status = accountStatus(account, data.today);
      return <li key={account.id} data-selected={account.id === selected || undefined}>
        <button type="button" onClick={() => open(account)}>
          <Glyph name={serviceIcon(account.service)} />
          <span><strong>{account.service}</strong>{account.purpose && <small>{account.purpose}</small>}</span>
          <Tag tone={flagTone[status]}>{flagLabel[status]}</Tag><Glyph name="chevron-right" />
        </button></li>;
    })}</ul>
    : <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th scope="col">Service</th><th scope="col">Owner</th><th scope="col">Also has access</th><th scope="col">Where the login lives</th>
        <th scope="col">2FA on</th><th scope="col">Status</th></tr></thead>
      <tbody>{shown.map(account => {
        const status = accountStatus(account, data.today);
        return <tr key={account.id}>
          <th scope="row"><button type="button" className={styles.service} onClick={() => open(account)} aria-label={"Edit " + account.service}>
            <Glyph name={serviceIcon(account.service)} /><span><strong>{account.service}</strong>{account.purpose && <small>{account.purpose}</small>}</span>
          </button></th>
          <td><b>{personName(account.owner)}</b></td>
          <td>{account.sharedWith.length ? account.sharedWith.map(personName).join(", ") : <span className={styles.warnText}>No one</span>}</td>
          <td><Where where={account.loginWhere} /></td>
          <td>{account.twoFactor ?? "—"}</td>
          <td><Tag tone={flagTone[status]}>{flagLabel[status]}</Tag></td>
        </tr>;
      })}</tbody>
    </table>
    {!shown.length && <p className={styles.note}>No account matches this filter.</p>}</div>}
    {!compact && <p className={styles.note}>HQ works out each status from what is recorded here. “Missing from vault” means no vault link is recorded:
      HQ can’t see inside the vault and is never given access to it.</p>}
  </section>;
}

// ---------------------------------------------------------------- Money & renewals

function Money({ data, open }: { data: LogisticsView; open: (next: Editing) => void }) {
  const money = monthlyCosts(data.accounts, data.costs, data.people);
  const renewals = upcomingRenewals(data.accounts, data.costs, data.today);
  const openRow = (kind: "account" | "cost", id: string) => {
    const entry = kind === "account" ? data.accounts.find(item => item.id === id) : data.costs.find(item => item.id === id);
    if (entry) open({ kind, entry });
  };
  const kindOf = (id: string) => data.accounts.some(account => account.id === id) ? "account" as const : "cost" as const;
  return <section className={base.section} aria-labelledby="logistics-money">
    <h2 id="logistics-money">Expenses<small>{money.groups.length ? formatTotal(money.total) + " a month" : ""}</small></h2>
    <h3 className={styles.sub}>Coming up</h3>
    {renewals.length ? <ul className={styles.list}>{renewals.map(row => <li key={row.kind + row.id}>
      <button type="button" onClick={() => openRow(row.kind, row.id)}>
        <Glyph name="calendar" />
        <span><strong>{row.name}</strong><small>{[shortDay(row.renewsOn), row.payer && (row.payer === "shared" ? "shared" : "paid by " + personName(row.payer)), row.note]
          .filter(Boolean).join(" · ")}</small></span>
        {row.soon ? <Tag tone="accent">Renewal soon</Tag> : <span />}
        <b>{row.amount && row.currency ? formatMoney(minor(row.amount), row.currency) : ""}</b>
      </button></li>)}</ul>
      : <p className={styles.note}>No renewal in the next 60 days.</p>}
    <h3 className={styles.sub}>Every month</h3>
    {money.groups.length ? <>
      <div className={styles.payers}>{money.groups.map(group => <div key={group.payer} className={styles.payer}>
        <h4>{group.payer === "shared" ? "Shared tools" : personName(group.payer)}</h4>
        <ul>{group.lines.map(line => <li key={line.id}>
          <button type="button" onClick={() => openRow(kindOf(line.id), line.id)}>
            <span>{line.name}{line.cadence === "year" ? " (yearly ÷ 12)" : ""}</span><span>{formatMoney(line.monthly, line.currency)}</span>
          </button></li>)}</ul>
        <p><span>Total</span><b>{formatTotal(group.total)}</b></p>
      </div>)}</div>
      <p className={styles.total}><span>Monthly total</span><b>{formatTotal(money.total)}</b></p>
    </> : <p className={styles.note}>No costs entered yet. Add a cost to an account, or add one that isn’t an account.</p>}
    <button type="button" className={`${work.link} ${styles.add}`} onClick={() => open({ kind: "cost", entry: null })}><Glyph name="plus" /> Add a cost</button>
  </section>;
}

// ---------------------------------------------------------------- Keys & settings

const settingTag = (setting: SettingView) => setting.status === "set" ? <Tag tone="ok">Set</Tag>
  : setting.status === "missing" ? <Tag tone="warn">{setting.malformed ? "Not in the right shape" : "Missing"}</Tag> : <Tag tone="neutral">Optional, not set</Tag>;

function SettingRows({ rows }: { rows: SettingView[] }) {
  return <ul className={styles.list}>{rows.map(setting => <li key={setting.name} data-status={setting.status}>
    <div>
      <Glyph name={setting.status === "missing" ? "triangle-alert" : "key-round"} />
      <span><strong className={styles.mono}>{setting.name}</strong><small>{setting.purpose}{setting.status === "missing"
        ? " · " + (setting.malformed ? "It is set but not in the shape HQ expects. " : "") + settingHint : ""}</small></span>
      <span />
      {settingTag(setting)}
    </div></li>)}</ul>;
}

/** Settings that matter now, by feature; optional ones nobody has set are folded away. */
function Settings({ settings }: { settings: SettingView[] }) {
  const shown = settings.filter(setting => setting.status !== "optional");
  const optional = settings.filter(setting => setting.status === "optional");
  return <section className={base.section} aria-labelledby="logistics-settings">
    <h2 id="logistics-settings">Keys &amp; settings<small>Names only. Values stay where they are set.</small></h2>
    <p className={styles.note}>HQ checks its own settings each time this page opens: only whether each one is there and in the shape it expects,
      never its value. It reads nothing from Vercel, so it cannot see Production or other projects.</p>
    {settingGroups.map(group => {
      const rows = shown.filter(setting => setting.group === group);
      return rows.length > 0 && <div key={group}><h3 className={styles.sub}>{group}</h3><SettingRows rows={rows} /></div>;
    })}
    {optional.length > 0 && <details className={styles.optional}>
      <summary>{optional.length} optional {optional.length === 1 ? "setting" : "settings"} not set</summary>
      <SettingRows rows={optional} />
    </details>}
  </section>;
}

// ---------------------------------------------------------------- Contacts & docs

function Contacts({ data, open, files, who, openFile }: { data: LogisticsView; open: (next: Editing) => void; files: ReturnType<typeof useFiles>;
  who: (id: string) => string; openFile: (next: FileEditing) => void }) {
  return <section className={base.section} aria-labelledby="logistics-contacts">
    <h2 id="logistics-contacts">Contacts &amp; docs<small>Files are kept in HQ’s private storage. A link opens where that document is kept.</small></h2>
    <h3 className={styles.sub}>People</h3>
    {data.contacts.length ? <ul className={styles.list}>{data.contacts.map(contact => <li key={contact.id}>
      <button type="button" onClick={() => open({ kind: "contact", entry: contact })}>
        <Glyph name="user" /><span><strong>{contact.name}{contact.role ? " · " + contact.role : ""}</strong>{contact.detail && <small>{contact.detail}</small>}</span>
        <span /><Glyph name="chevron-right" />
      </button></li>)}</ul> : <p className={styles.note}>No contacts yet.</p>}
    <button type="button" className={`${work.link} ${styles.add}`} onClick={() => open({ kind: "contact", entry: null })}><Glyph name="plus" /> Add a contact</button>
    <Documents documents={data.documents} files={files} who={who} openLink={entry => open({ kind: "document", entry })} openFile={openFile} />
  </section>;
}

// ---------------------------------------------------------------- Rail

function Devices({ queue }: { queue: Queue }) {
  const devices = queue.data?.devices.filter(device => !device.revokedAt) ?? [];
  return <section className={base.card} aria-labelledby="logistics-devices">
    <h2 id="logistics-devices" className={styles.cardHead}>Devices<Link href={macsUrl} prefetch={false}>Macs <Glyph name="arrow-right" /></Link></h2>
    <small>Founders’ Macs enrolled in HQ</small>
    {queue.status === "loading" ? <p>Loading…</p> : queue.status !== "ready" ? <p>The Mac queue isn’t set up on this HQ yet.</p>
      : !devices.length ? <p>No Mac is enrolled yet.</p>
      : <ul className={styles.devices}>{devices.map(device => <li key={device.id}>
        <Glyph name="laptop" /><span><strong>{device.name}</strong><small>Seen {relativeTime(device.lastSeenAt)}</small></span>
        {isOnline(device) ? <Tag tone="ok">Online</Tag> : <Tag tone="ok">Paired</Tag>}
      </li>)}</ul>}
  </section>;
}

/** What needs a look: one line above the tabs that opens to the list. Not shown when nothing does. */
function NeedsALook({ data, open, setup }: { data: LogisticsView; open: (account: string) => void; setup: () => void }) {
  const [shown, setShown] = useState(false);
  const rows = needsALook(data);
  if (!rows.length) return null;
  return <section className={styles.strip} aria-label="Needs a look" id="logistics-look">
    <button type="button" className={styles.stripHead} aria-expanded={shown} onClick={() => setShown(value => !value)}>
      <Glyph name="triangle-alert" /><span>{rows.length === 1 ? "1 thing needs a look" : rows.length + " things need a look"}</span><b>{shown ? "Hide" : "Show"}</b></button>
    {shown && <ul>{rows.map(row => <li key={row.key}>
      <span><strong className={row.account ? undefined : styles.mono}>{row.title}</strong><small>{row.reason}</small></span>
      <button type="button" className={work.btn} onClick={() => row.account ? open(row.account) : setup()}>{row.account ? "Open" : "See setup"}</button>
    </li>)}</ul>}
  </section>;
}

function Rules({ rules, open }: { rules: RuleView[]; open: (next: Editing) => void }) {
  const [edit, setEdit] = useState(false);
  const next = rules.length ? Math.max(...rules.map(rule => rule.position)) + 1 : 0;
  return <section className={`${base.section} ${styles.rulesBlock}`} aria-labelledby="logistics-rules">
    <h2 id="logistics-rules" className={styles.cardHead}>House rules
      {rules.length > 0 && <button type="button" className={`${work.link} ${styles.add}`} aria-pressed={edit} onClick={() => setEdit(value => !value)}><Glyph name="pencil" />{edit ? "Done" : "Edit"}</button>}</h2>
    {rules.length ? <ol className={styles.rules}>{rules.map((rule, index) => <li key={rule.id}>
      <span>{index + 1}</span>
      {edit ? <button type="button" onClick={() => open({ kind: "rule", entry: rule })}>{rule.text}</button> : <p>{rule.text}</p>}
    </li>)}</ol> : <p>No house rules yet.</p>}
    <button type="button" className={`${work.link} ${styles.add}`} onClick={() => open({ kind: "rule", entry: null, position: next })}><Glyph name="plus" /> Add a rule</button>
  </section>;
}

// ---------------------------------------------------------------- The panel (frame 81)

type Draft = Record<string, string | string[]>;
const kindName: Record<LogisticsKind, string> = { account: "account", cost: "cost", contact: "contact", document: "document", rule: "rule" };

function draftOf(editing: Editing, data: LogisticsView): Draft {
  const entry = editing.entry as unknown as Record<string, unknown> | null;
  const value = (key: string, fallback = "") => typeof entry?.[key] === "string" ? entry[key] as string : fallback;
  if (editing.kind === "account") {
    return { service: value("service"), purpose: value("purpose"), owner: value("owner", data.people[0] ?? ""),
      sharedWith: (entry?.sharedWith as string[] | undefined) ?? [], loginWhere: value("loginWhere"), twoFactor: value("twoFactor"), plan: value("plan"),
      costAmount: value("costAmount").replace(/\.00$/, ""), costCurrency: value("costCurrency", "USD"), costCadence: value("costCadence", "month"),
      payer: value("payer", "shared"), renewsOn: value("renewsOn"), notes: value("notes") };
  }
  if (editing.kind === "cost") return { name: value("name"), amount: value("amount").replace(/\.00$/, ""), currency: value("currency", "USD"),
    cadence: value("cadence", "month"), payer: value("payer", "shared"), renewsOn: value("renewsOn"), note: value("note") };
  if (editing.kind === "contact") return { name: value("name"), role: value("role"), detail: value("detail") };
  if (editing.kind === "document") return { title: value("title"), detail: value("detail"), url: value("url") };
  return { text: value("text") };
}

function fieldsOf(kind: LogisticsKind, draft: Draft, position: number) {
  const blank = (key: string) => (draft[key] as string)?.trim() ? draft[key] : null;
  if (kind === "account") {
    const cost = blank("costAmount");
    return { service: draft.service, purpose: blank("purpose"), owner: draft.owner, sharedWith: draft.sharedWith, loginWhere: blank("loginWhere"),
      twoFactor: blank("twoFactor"), plan: blank("plan"), costAmount: cost, costCurrency: cost ? draft.costCurrency : null,
      costCadence: cost ? draft.costCadence : null, payer: cost ? draft.payer : null, renewsOn: blank("renewsOn"), notes: blank("notes") };
  }
  if (kind === "cost") return { name: draft.name, amount: draft.amount, currency: draft.currency, cadence: draft.cadence, payer: draft.payer,
    renewsOn: blank("renewsOn"), note: blank("note") };
  if (kind === "contact") return { name: draft.name, role: blank("role"), detail: blank("detail") };
  if (kind === "document") return { title: draft.title, detail: blank("detail"), url: draft.url };
  return { text: draft.text, position };
}

function Panel({ editing, data, snapshot, close, saved }: { editing: Editing; data: LogisticsView; snapshot: MapSnapshot; close: () => void; saved: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(editing, data));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  const entry = editing.entry;
  const position = editing.kind === "rule" ? (entry as RuleView | null)?.position ?? editing.position ?? 0 : 0;
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input, textarea, select")?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [close]);
  const set = (key: string) => (value: string | string[]) => { setDraft(previous => ({ ...previous, [key]: value })); setError(null); };
  const fields = fieldsOf(editing.kind, draft, position);
  let invalid: string | null = null;
  try { readFields(editing.kind, fields, data.people); } catch (caught) { invalid = caught instanceof LogisticsError ? caught.code : "invalid_command"; }

  async function save() {
    if (invalid) return setError(problem(invalid));
    setBusy(true);
    const result = await send({ action: "save", kind: editing.kind, ...(entry ? { id: entry.id, since: entry.updatedAt } : {}), fields });
    setBusy(false);
    if (result.ok) saved(); else setError(problem(result.error));
  }
  async function remove() {
    if (!entry) return;
    setBusy(true);
    const result = await send({ action: "delete", kind: editing.kind, id: entry.id, since: entry.updatedAt });
    setBusy(false);
    if (result.ok) saved(); else { setConfirm(false); setError(problem(result.error)); }
  }

  const heading = entry ? (editing.kind === "account" ? (entry as AccountView).service : editing.kind === "cost" ? (entry as CostView).name
    : editing.kind === "contact" ? (entry as ContactView).name : editing.kind === "document" ? (entry as DocumentView).title : "House rule")
    : "New " + kindName[editing.kind];
  const icon = editing.kind === "account" ? serviceIcon(String(draft.service || "")) : editing.kind === "cost" ? "calendar"
    : editing.kind === "contact" ? "user" : editing.kind === "document" ? "file-text" : "list-checks";
  const text = (key: string, label: string, limit: number, extra: Partial<FieldProps> = {}) =>
    <Field label={label} value={draft[key] as string} onChange={set(key)} limit={limit} {...extra} />;
  const choose = (key: string, label: string, options: [string, string][]) => <label className={styles.field}><span>{label}</span>
    <select value={draft[key] as string} onChange={event => set(key)(event.target.value)}>{options.map(([value, name]) =>
      <option key={value} value={value}>{name}</option>)}</select></label>;
  const people = data.people.map(label => [label, personName(label)] as [string, string]);
  const payers: [string, string][] = [["shared", "Shared"], ...people];
  const money = (prefix: "cost" | "") => {
    const k = (name: string) => prefix ? prefix + name.charAt(0).toUpperCase() + name.slice(1) : name;
    return <div className={styles.pair}>
      {text(k("amount"), "Cost", 12, { inputMode: "decimal", placeholder: "20" })}
      {choose(k("currency"), "Currency", [["USD", "USD ($)"], ["INR", "INR (₹)"]])}
      {choose(k("cadence"), "Every", [["month", "Month"], ["year", "Year"]])}
      {choose("payer", "Paid by", payers)}
    </div>;
  };

  return <aside ref={ref} className={styles.panel} role="dialog" aria-modal="false" aria-labelledby={titleId}>
    <header>
      <span className={styles.badge}><Glyph name={icon} /></span>
      <div><small>{entry ? "Edit " + kindName[editing.kind] : "Add " + (editing.kind === "account" ? "an account" : "a " + kindName[editing.kind])}</small>
        <h2 id={titleId}>{heading}</h2>
        {entry && <small className={styles.edited}>Last edited by {editor(snapshot, entry.updatedBy)} · {longDay(entry.updatedAt.slice(0, 10))}</small>}</div>
      <button type="button" className={styles.close} onClick={close} aria-label="Close"><Glyph name="x" /></button>
    </header>
    <form className={styles.form} onSubmit={event => { event.preventDefault(); void save(); }}>
      {editing.kind === "account" && <>
        {text("service", "Service", limits.service, { required: true })}
        {text("purpose", "What it’s for", limits.purpose)}
        <div className={styles.pair}>
          {choose("owner", "Account owner", people)}
          <People label="Who else has access" people={data.people.filter(person => person !== draft.owner)} value={(draft.sharedWith as string[]).filter(person => person !== draft.owner)} onChange={set("sharedWith")} />
        </div>
        <LoginField value={draft.loginWhere as string} onChange={set("loginWhere")} />
        <div className={styles.pair}>
          {text("twoFactor", "2FA is on", limits.twoFactor, { list: "logistics-2fa" })}
          <datalist id="logistics-2fa">{[...data.people.map(person => personName(person) + "’s phone"), "Both phones", "Each founder", "Not on"].map(option =>
            <option key={option} value={option} />)}</datalist>
          {text("renewsOn", "Next renewal", 10, { type: "date" })}
        </div>
        {text("plan", "Plan", limits.plan)}
        {money("cost")}
        {text("notes", "Notes (optional)", limits.notes, { multiline: true })}
        <StatusBox account={fields as unknown as AccountView} today={data.today} />
      </>}
      {editing.kind === "cost" && <>
        {text("name", "What it is", limits.name, { required: true, placeholder: "Claude Max" })}
        {money("")}
        {text("renewsOn", "Next renewal (optional)", 10, { type: "date" })}
        {text("note", "Note (optional)", limits.note, { placeholder: "Auto-renew is off · Mady to renew" })}
      </>}
      {editing.kind === "contact" && <>
        {text("name", "Name", limits.name, { required: true })}
        {text("role", "Role", limits.role, { placeholder: "CA, accountant, bank RM, lawyer, pilot shop" })}
        {text("detail", "Details", limits.detail, { placeholder: "Firm, city, what they handle, how they like to be reached" })}
      </>}
      {editing.kind === "document" && <>
        {text("title", "Document", limits.title, { required: true })}
        {text("detail", "Details (optional)", limits.documentDetail)}
        {text("url", "Link", limits.url, { required: true, type: "url", placeholder: "https://drive.google.com/…", hint: "A link to where the document is kept. To keep the file itself in HQ, use Upload file instead." })}
      </>}
      {editing.kind === "rule" && text("text", "Rule", limits.rule, { required: true, multiline: true })}
      {error && <p className={styles.problem} role="alert"><Glyph name="triangle-alert" /><span>{error}</span></p>}
      <footer>
        {entry && <button type="button" className={`${work.btn} ${styles.delete}`} onClick={() => setConfirm(true)} disabled={busy}><Glyph name="trash-2" />Delete {kindName[editing.kind]}</button>}
        <span />
        <button type="button" className={work.btn} onClick={close}>Cancel</button>
        <button type="submit" className={work.btn} data-primary disabled={busy || Boolean(invalid)}><Glyph name="check" />{busy ? "Saving…" : "Save"}</button>
      </footer>
      {confirm && <div className={work.calm} role="alertdialog" aria-label={"Delete this " + kindName[editing.kind] + "?"}>
        <strong>Delete this {kindName[editing.kind]}?</strong>
        <p>It disappears from Logistics for both founders. HQ keeps a hidden copy.</p>
        <div className={styles.emptyActions}>
          <button type="button" className={work.btn} onClick={() => setConfirm(false)} autoFocus>Keep it</button>
          <button type="button" className={work.btn} data-danger onClick={() => void remove()} disabled={busy}>Delete</button>
        </div>
      </div>}
    </form>
  </aside>;
}

type FieldProps = { label: string; value: string; onChange: (value: string) => void; limit: number; required?: boolean; multiline?: boolean;
  type?: string; placeholder?: string; hint?: string; list?: string; inputMode?: "decimal" };
function Field({ label, value, onChange, limit, required, multiline, type = "text", placeholder, hint, list, inputMode }: FieldProps) {
  const id = useId();
  const secret = fieldProblem(value);
  const long = value.length > limit;
  return <div className={styles.field} data-problem={Boolean(secret || long) || undefined}>
    <label htmlFor={id}>{label}</label>
    {hint && <small>{hint}</small>}
    {multiline ? <textarea id={id} value={value} rows={3} onChange={event => onChange(event.target.value)} required={required} placeholder={placeholder} />
      : <input id={id} type={secret && type === "text" ? "password" : type} value={value} onChange={event => onChange(event.target.value)} required={required}
        placeholder={placeholder} list={list} inputMode={inputMode} autoComplete="off" spellCheck={type === "text"} />}
    {secret ? <Secret /> : long && <small className={styles.warnText}>At most {limit} characters.</small>}
  </div>;
}

function Secret() {
  return <p className={styles.problem} role="alert"><Glyph name="triangle-alert" />
    <span><b>{secretMessage}</b> HQ has not saved it. If it was a real password, change it — it may be in your clipboard history.</span></p>;
}

function LoginField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  const secret = fieldProblem(value);
  return <div className={styles.field} data-problem={Boolean(secret) || undefined}>
    <label htmlFor={id}>Where the login lives</label>
    <small>A 1Password link or the vault item’s name, like “Threadflo vault · Vercel”. Never the password itself.</small>
    <span className={styles.login}><Glyph name="link" />
      <input id={id} type={secret ? "password" : "text"} value={value} onChange={event => onChange(event.target.value)} autoComplete="off" spellCheck={false} />
      {value && <button type="button" onClick={() => onChange("")}><Glyph name="x" />Clear</button>}</span>
    {secret && <Secret />}
  </div>;
}

function People({ label, people, value, onChange }: { label: string; people: string[]; value: string[]; onChange: (value: string[]) => void }) {
  const id = useId();
  const left = people.filter(person => !value.includes(person));
  return <div className={styles.field}>
    <label htmlFor={id}>{label}</label>
    <span className={styles.chips}>
      {value.map(person => <span key={person} className={styles.chip}><i aria-hidden="true">{personName(person)[0]}</i>{personName(person)}
        <button type="button" onClick={() => onChange(value.filter(item => item !== person))} aria-label={"Remove " + personName(person)}><Glyph name="x" /></button></span>)}
      {left.length > 0 ? <select id={id} value="" onChange={event => event.target.value && onChange([...value, event.target.value])}>
        <option value="">Add a person</option>{left.map(person => <option key={person} value={person}>{personName(person)}</option>)}</select>
        : !value.length && <small id={id}>No one else</small>}
    </span>
  </div>;
}

function StatusBox({ account, today }: { account: AccountView; today: string }) {
  const safe = { ...account, sharedWith: Array.isArray(account.sharedWith) ? account.sharedWith : [], loginWhere: account.loginWhere || null,
    renewsOn: account.renewsOn && /^\d{4}-\d{2}-\d{2}$/.test(account.renewsOn) ? account.renewsOn : null };
  const status = accountStatus(safe, today);
  return <div className={styles.status} aria-live="polite">
    <p><strong>HQ works out the status</strong><Tag tone={flagTone[status]}>{flagLabel[status]}</Tag></p>
    <small>{statusReasons(safe, today)}</small>
  </div>;
}

