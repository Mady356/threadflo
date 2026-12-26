"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { splitQuoted } from "@/lib/hq-mail/view";
import { closenessLabel, closenessLevels, draftLimit, headline, kitKindLabel, kitKinds, mailSendWhy, outboxLabel, salesMessages, salesTabOf, tabCount, whatsappSendLink,
  type Channel, type ChatView, type KitItem, type Row, type SalesTab, type SalesView } from "@/lib/hq-sales/view";
import { attentionItems, todayParts, type AttentionItem } from "@/lib/living-map/hq-today";
import { personName } from "@/lib/living-map/hq-todos-view";
import { relativeTime } from "@/lib/living-map/hq-work";
import { Tag, type Queue } from "./hq-work";
import { Glyph } from "./journey-icon";
import { mapRoute } from "@/lib/living-map/component-workspace";
import type { MapSnapshot } from "./map-model";
import base from "./overview.module.css";
import work from "./hq-work.module.css";
import page from "./logistics.module.css";
import styles from "./sales.module.css";

const endpoint = "/api/internal/hq-worker/sales";
const tabs: [SalesTab, string, string | null][] = [["overview", "Overview", null], ["whatsapp", "WhatsApp", "message-circle"], ["gmail", "Gmail", "mail"]];
const channelName: Record<Channel, string> = { whatsapp: "WhatsApp", gmail: "Gmail" };
const when = (at: string) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

async function send(body: Record<string, unknown>) {
  const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new Error(salesMessages[value?.error] ?? "HQ couldn’t do that. Try again.");
  return value;
}

function Meter({ level }: { level: number | null }) {
  return <span className={styles.meter} role="img" aria-label={closenessLabel(level)}>{[1, 2, 3, 4, 5].map(step => <i key={step} data-on={level !== null && step <= level || undefined} />)}</span>;
}
const Close = ({ level }: { level: number | null }) => <div className={styles.close}><Meter level={level} /><small data-ready={level === 5 || undefined}>{closenessLabel(level)}</small></div>;

type Editing = { kind: "person"; row: Row | null } | { kind: "kit"; item: KitItem | null; as?: KitItem["kind"] };

/**
 * Sales (Figma page 13, frames 116–118 and 120; docs/architecture/hq-sales.md). Overview: what the founders send, and the
 * sheet of who they have reached out to. WhatsApp and Gmail: each person's conversation, a reply HQ can suggest when
 * asked, and the founder's own draft. HQ itself sends nothing: Send hands the draft to WhatsApp or Gmail. WhatsApp also
 * lists the tracked chats that wait for a reply, which were on Today before 26 December 2026.
 */
export function Sales({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  const [state, setState] = useState<{ status: "loading" | "ready" | "failed" | "unset"; view: SalesView | null }>({ status: "loading", view: null });
  const [again, setAgain] = useState(0);
  const [tab, setTabState] = useState<SalesTab>("overview");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  useEffect(() => {
    const read = () => setTabState(salesTabOf(window.location.hash));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const setTab = (next: SalesTab) => { window.history.replaceState(null, "", next === "overview" ? window.location.pathname + window.location.search : "#" + next); setTabState(next); setEditing(null); };
  useEffect(() => {
    if (!founder) return;
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.status === 404) return setState({ status: "unset", view: null });
      if (!response.ok) throw new Error();
      const view = await response.json() as SalesView;
      if (!controller.signal.aborted) setState({ status: "ready", view });
    }).catch(() => { if (!controller.signal.aborted) setState(previous => previous.view ? previous : { status: "failed", view: null }); });
    return () => controller.abort();
  }, [founder, again]);

  const shell = (children: React.ReactNode) => <div className={`${base.surface} ${work.hq} ${page.page} ${page.calm} ${styles.sales}`}>{children}</div>;
  const plain = (title: string, text: string, retry = false) => shell(<><header className={work.head}><div><h1>Sales</h1></div></header>
    <div className={work.calm} role="status"><strong>{title}</strong><p>{text}</p>{retry && <button type="button" className={work.btn} onClick={reload}>Try again</button>}</div></>);
  if (!founder) return plain("Sales is for the founders.", "Sign in as a founder to see it.");
  if (state.status === "loading") return plain("Loading Sales…", "Reading the sheet.");
  if (state.status === "unset") return plain("Sales runs on the hosted HQ.", "Open hq.threadflo.in to use it.");
  const view = state.view;
  if (!view || state.status === "failed" || view.state === "unavailable") return plain("HQ couldn’t read Sales just now.", "Nothing is lost. Try again in a minute.", true);
  if (view.state === "unstored") return plain("Not set up yet.", "Sales needs its tables first. A founder runs supabase/hq/020_sales.sql in the HQ database, then reloads this page.", true);

  const saved = () => { setEditing(null); reload(); };
  // The same rows the top bar counts, from the same read. Null when WhatsApp is off, or no number lists this founder.
  const tracked = queue.data?.whatsapp ? todayParts(attentionItems(queue.data)).sales : null;
  return shell(<>
    <header className={work.head}>
      <div><h1>Sales</h1><p>{headline(view.people)}</p></div>
      <button type="button" className={work.btn} data-primary onClick={() => { if (tab !== "overview") setTab("overview"); setEditing({ kind: "person", row: null }); }}><Glyph name="plus" />Add a person</button>
    </header>
    <div className={page.tabs} role="tablist" aria-label="Sales">{tabs.map(([id, label, icon]) => {
      const waiting = id === "overview" ? 0 : tabCount(view.people, id, tracked?.length);
      return <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{icon && <Glyph name={icon} />}{label}
        {waiting > 0 && <span className={styles.count} aria-label={waiting + " waiting for your reply"}>{waiting}</span>}</button>;
    })}</div>
    {tab === "overview" && <>
      <Kit view={view} editing={editing?.kind === "kit" ? editing : null} edit={setEditing} saved={saved} />
      <Sheet view={view} editing={editing?.kind === "person" ? editing : null} edit={setEditing} saved={saved} open={(row, channel) => { setChosen(row.id); setTab(channel); }} />
    </>}
    {tab === "whatsapp" && tracked && <WaitingChats items={tracked} />}
    {tab !== "overview" && <Chats key={tab} channel={tab} view={view} chosen={chosen} choose={setChosen} reload={reload} />}
  </>);
}

// ------------------------------------------------------------------ What we send

function Kit({ view, editing, edit, saved }: { view: SalesView; editing: Extract<Editing, { kind: "kit" }> | null; edit: (value: Editing | null) => void; saved: () => void }) {
  const first = (kind: KitItem["kind"]) => view.kit.find(item => item.kind === kind);
  const cards = [...(["slides", "video"] as const).map(kind => ({ kind, item: first(kind) })),
    ...view.kit.filter(item => item.kind === "other" || item !== first(item.kind)).map(item => ({ kind: item.kind, item }))];
  return <section className={styles.block} aria-labelledby="sales-kit">
    <div className={styles.blockHead}><h2 id="sales-kit">What we send</h2><p>The latest version of each, ready to share</p></div>
    {editing ? <KitForm editing={editing} close={() => edit(null)} saved={saved} /> : <ul className={styles.kit}>
      {cards.map(({ kind, item }) => <li key={item?.id ?? kind} data-empty={!item || undefined}>
        <div className={styles.kitArt} aria-hidden="true"><Glyph name={kind === "video" ? "play" : kind === "slides" ? "file-text" : "link"} /></div>
        <div className={styles.kitText}>
          <small>{kitKindLabel[kind]}</small>
          {item ? <><strong>{item.title}</strong><p>{[item.note, "updated " + relativeTime(item.updatedAt)].filter(Boolean).join(" · ")}</p>
            <div className={styles.actions}>
              <a className={work.btn} data-primary href={item.url} target="_blank" rel="noreferrer noopener"><Glyph name={kind === "video" ? "play" : "arrow-up-right"} />{kind === "video" ? "Play" : "Open"}</a>
              <Copy value={item.url}>Copy link</Copy>
              <button type="button" className={work.btn} onClick={() => edit({ kind: "kit", item })}>Change</button>
            </div></>
            : <><strong>{kind === "video" ? "No demo video yet" : "No slides yet"}</strong><p>Add the link you share with shops.</p>
              <div className={styles.actions}><button type="button" className={work.btn} onClick={() => edit({ kind: "kit", item: null, as: kind })}><Glyph name="plus" />Add the link</button></div></>}
        </div>
      </li>)}
      <li className={styles.kitAdd}><button type="button" onClick={() => edit({ kind: "kit", item: null, as: "other" })}><Glyph name="plus" /><strong>Add to the kit</strong>
        <small>A price sheet, a one-page summary, the website, a case study</small></button></li>
    </ul>}
  </section>;
}

function Copy({ value, children }: { value: string; children: string }) {
  const [state, setState] = useState<"" | "copied" | "failed">("");
  return <><button type="button" className={work.btn} onClick={() => void navigator.clipboard.writeText(value).then(() => setState("copied"), () => setState("failed"))}><Glyph name="link" />{state === "copied" ? "Copied" : children}</button>
    {state === "failed" && <span role="alert">Your browser blocked copying.</span>}</>;
}

function useSave(saved: () => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (body: Record<string, unknown>) => { setBusy(true); setProblem(null); send(body).then(saved, error => setProblem((error as Error).message)).finally(() => setBusy(false)); };
  return { busy, problem, run };
}

function KitForm({ editing, close, saved }: { editing: Extract<Editing, { kind: "kit" }>; close: () => void; saved: () => void }) {
  const { busy, problem, run } = useSave(saved);
  const item = editing.item;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run({ action: "kit_save", id: item?.id, kind: form.get("kind"), title: form.get("title"), url: form.get("url"), note: form.get("note") });
  };
  return <form className={styles.form} onSubmit={submit} aria-label={item ? "Change this link" : "Add to the kit"}>
    <label>What it is<select name="kind" defaultValue={item?.kind ?? editing.as ?? "other"}>{kitKinds.map(kind => <option key={kind} value={kind}>{kind === "other" ? "Something else" : kitKindLabel[kind]}</option>)}</select></label>
    <label>Title<input name="title" required maxLength={80} defaultValue={item?.title ?? ""} placeholder="Threadflo pitch" /></label>
    <label className={styles.wide}>Link<input name="url" type="url" required maxLength={500} defaultValue={item?.url ?? ""} placeholder="https://" />
      <small>The link you would send a shop: Google Slides, a video page, a file link. Never one that needs a password.</small></label>
    <label className={styles.wide}>Note (optional)<input name="note" maxLength={200} defaultValue={item?.note ?? ""} placeholder="12 slides" /></label>
    {problem && <p role="alert" className={styles.problem}>{problem}</p>}
    <div className={styles.actions}>
      <button type="submit" className={work.btn} data-primary disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      <button type="button" className={work.btn} onClick={close}>Cancel</button>
      {item && <button type="button" className={work.btn} data-danger disabled={busy} onClick={() => run({ action: "kit_remove", id: item.id })}>Remove from the kit</button>}
    </div>
  </form>;
}

// ------------------------------------------------------------------ The sheet

function Sheet({ view, editing, edit, saved, open }: { view: SalesView; editing: Extract<Editing, { kind: "person" }> | null; edit: (value: Editing | null) => void; saved: () => void;
  open: (row: Row, channel: Channel) => void }) {
  return <section className={styles.block} aria-labelledby="sales-sheet">
    <div className={styles.blockHead}><h2 id="sales-sheet">Who we have reached out to</h2><p>What each person wants, and how close Threadflo is to it</p></div>
    {editing && <PersonForm key={editing.row?.id ?? "new"} view={view} row={editing.row} close={() => edit(null)} saved={saved} />}
    <div className={styles.sheet}>
      {view.people.length > 0 && <div className={styles.scroll}><table>
        <thead><tr><th scope="col">Who</th><th scope="col">What they want</th><th scope="col">How close we are</th><th scope="col">Next step</th><th scope="col">Owner</th><th scope="col"><span className={page.hidden}>Change</span></th></tr></thead>
        <tbody>{view.people.map(row => <tr key={row.id} data-editing={editing?.row?.id === row.id || undefined}>
          <th scope="row"><strong>{row.name}</strong>{row.shop && <small>{row.shop}</small>}
            {row.last ? <button type="button" className={styles.last} onClick={() => open(row, row.last!.channel)}>{channelName[row.last.channel]} · {relativeTime(row.last.at)}{row.waiting && <Tag tone="warn">Waiting for your reply</Tag>}</button>
              : <small>{row.phone || row.email ? "No conversation in HQ yet" : "No number or email yet"}</small>}</th>
          <td>{row.wants ?? <span className={styles.none}>Not written yet</span>}</td>
          <td><Close level={row.closeness} /></td>
          <td>{row.nextStep ?? <span className={styles.none}>None</span>}</td>
          <td><span className={styles.owner} title={personName(row.owner)}>{row.owner.charAt(0).toUpperCase()}</span></td>
          <td><button type="button" className={styles.icon} aria-label={"Change " + row.name} onClick={() => edit({ kind: "person", row })}><Glyph name="pencil" /></button></td>
        </tr>)}</tbody>
      </table></div>}
      {!view.people.length && !editing && <p className={styles.emptySheet}>Nobody here yet. Add the first person you are talking to: their name, what they want, and how close Threadflo is to it.</p>}
      <button type="button" className={styles.addRow} onClick={() => edit({ kind: "person", row: null })}><Glyph name="plus" />Add a person</button>
    </div>
    <p className={styles.scale}><b>How close we are:</b>{closenessLevels.map((label, index) => <span key={label}>{index + 1} {label}</span>)}</p>
  </section>;
}

function PersonForm({ view, row, close, saved }: { view: SalesView; row: Row | null; close: () => void; saved: () => void }) {
  const { busy, problem, run } = useSave(saved);
  const [confirm, setConfirm] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget), text = (name: string) => String(form.get(name) ?? "");
    run({ action: "person_save", id: row?.id, version: row?.version, name: text("name"), shop: text("shop"), phone: text("phone"), email: text("email"), wants: text("wants"),
      closeness: text("closeness") || null, nextStep: text("nextStep"), owner: text("owner") });
  };
  return <form className={styles.form} onSubmit={submit} aria-label={row ? "Change " + row.name : "Add a person"}>
    <label>Name<input name="name" required maxLength={80} defaultValue={row?.name ?? ""} autoFocus /></label>
    <label>Shop<input name="shop" maxLength={80} defaultValue={row?.shop ?? ""} /></label>
    <label>WhatsApp number<input name="phone" inputMode="tel" maxLength={24} defaultValue={row?.phone ? "+" + row.phone : ""} placeholder="+91 98765 43210" />
      <small>Their chat shows under WhatsApp when you track it.</small></label>
    <label>Email<input name="email" type="email" maxLength={254} defaultValue={row?.email ?? ""} />
      <small>Their emails show under Gmail when they carry your Threadflo label.</small></label>
    <label className={styles.wide}>What they want<textarea name="wants" rows={2} maxLength={400} defaultValue={row?.wants ?? ""} placeholder="Stock by shade and size across two shops" /></label>
    <fieldset className={styles.wide}><legend>How close we are</legend>
      <div className={styles.levels}>
        {closenessLevels.map((label, index) => <label key={label}><input type="radio" name="closeness" value={index + 1} defaultChecked={row?.closeness === index + 1} /><span><b>{index + 1}</b>{label}</span></label>)}
        <label><input type="radio" name="closeness" value="" defaultChecked={!row?.closeness} /><span>Not rated</span></label>
      </div></fieldset>
    <label className={styles.wide}>Next step<input name="nextStep" maxLength={200} defaultValue={row?.nextStep ?? ""} placeholder="Demo on Monday at 4 pm" /></label>
    <label>Owner<select name="owner" defaultValue={row?.owner ?? view.me ?? view.founders[0]}>{view.founders.map(label => <option key={label} value={label}>{personName(label)}</option>)}</select></label>
    {problem && <p role="alert" className={styles.problem}>{problem}</p>}
    <div className={styles.actions}>
      <button type="submit" className={work.btn} data-primary disabled={busy}>{busy ? "Saving…" : row ? "Save" : "Add to the sheet"}</button>
      <button type="button" className={work.btn} onClick={close}>Cancel</button>
      {row && !confirm && <button type="button" className={work.btn} data-danger onClick={() => setConfirm(true)}>Remove from the sheet</button>}
      {row && confirm && <button type="button" className={work.btn} data-danger disabled={busy} onClick={() => run({ action: "person_remove", id: row.id })}>Yes, remove {row.name}</button>}
    </div>
  </form>;
}

// ------------------------------------------------------------------ WhatsApp and Gmail

const shown = 5;
/** The tracked chats that wait for a reply or a follow-up, on any number that lists this founder. Each opens the page with every tracked chat. */
function WaitingChats({ items }: { items: AttentionItem[] }) {
  const [more, setMore] = useState(false);
  return <section className={styles.waiting} aria-labelledby="sales-waiting">
    <header><h2 id="sales-waiting">{items.length ? "Waiting for a reply" : "No tracked chat waits for a reply"}</h2>
      <Link href="/internal/communication-pilot" prefetch={false}>All WhatsApp chats<Glyph name="arrow-right" /></Link></header>
    {items.length > 0 && <ul>{(more ? items : items.slice(0, shown)).map((item, index) => <li key={item.key} data-tone={item.tone}>
      <Glyph name={item.icon} />
      <div><strong>{item.title}</strong><small>{item.eyebrow.replace(/^WhatsApp · /, "")} · {item.detail}</small></div>
      {item.href && <Link className={work.btn} data-primary={index === 0 || undefined} href={item.href} prefetch={false}>{item.action}</Link>}
    </li>)}</ul>}
    {items.length > shown && <button type="button" className={styles.link} aria-expanded={more} onClick={() => setMore(value => !value)}>{more ? "Show fewer" : items.length - shown + " more"}</button>}
  </section>;
}

function Chats({ channel, view, chosen, choose, reload }: { channel: Channel; view: SalesView; chosen: string | null; choose: (id: string) => void; reload: () => void }) {
  const name = channelName[channel];
  const source = view[channel];
  const people = view.people.filter(row => channel === "whatsapp" ? row.phone : row.email)
    .sort((a, b) => Number(waitingFor(b, channel)) - Number(waitingFor(a, channel)) || (lastOn(b, channel) ?? "").localeCompare(lastOn(a, channel) ?? ""));
  const open = people.find(row => row.id === chosen) ?? people[0];
  const setup = channel === "whatsapp" ? <Link href="/internal/communication-pilot" prefetch={false}>WhatsApp chats</Link> : <Link href={mapRoute + "?area=gmail"} prefetch={false}>Connections, Gmail</Link>;
  if (source === "none" || source === "unstored") return <div className={work.calm} role="status">
    <strong>{channel === "whatsapp" ? "No WhatsApp number is linked for you yet." : "No Gmail mailbox is connected yet."}</strong>
    <p>{channel === "whatsapp" ? "HQ shows the chats you chose to track from your own number. Link it and choose the chats in " : "HQ shows emails that carry your Gmail label “Threadflo”. Connect a mailbox in "}{setup}.</p></div>;
  if (source === "unavailable") return <div className={work.calm} role="status"><strong>HQ couldn’t read {name} just now.</strong><p>The sheet is unaffected.</p><button type="button" className={work.btn} onClick={reload}>Try again</button></div>;
  if (!open) return <div className={work.calm} role="status"><strong>Nobody in the sheet has {channel === "whatsapp" ? "a WhatsApp number" : "an email address"} yet.</strong>
    <p>Add it to a person on the Overview tab and their conversation shows here.</p></div>;
  return <section className={styles.chats} aria-label={name + " conversations"}>
    <nav className={styles.list} aria-label="People">
      <header><strong>{channel === "whatsapp" ? "Chats" : "Emails"}</strong><small>{channel === "whatsapp" ? "Tracked chats with people in the sheet" : "Emails with the label Threadflo"}</small></header>
      <ul>{people.map(row => <li key={row.id}><button type="button" aria-current={row.id === open.id ? "true" : undefined} onClick={() => choose(row.id)}>
        <span><strong>{row.name}</strong><time>{lastOn(row, channel) ? relativeTime(lastOn(row, channel)!) : "Nothing yet"}</time></span>
        {row.shop && <small>{row.shop}</small>}
        {waitingFor(row, channel) && <Tag tone="warn">Waiting for your reply</Tag>}
      </button></li>)}</ul>
    </nav>
    <Chat key={open.id + channel} row={open} channel={channel} view={view} />
  </section>;
}
const lastOn = (row: Row, channel: Channel) => row[channel]?.at ?? null;
const waitingFor = (row: Row, channel: Channel) => Boolean(row[channel] && !row[channel]!.ours);

function Chat({ row, channel, view }: { row: Row; channel: Channel; view: SalesView }) {
  const name = channelName[channel];
  const [chat, setChat] = useState<{ status: "loading" | "ready" | "failed"; view: ChatView | null }>({ status: "loading", view: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint + "?person=" + row.id + "&channel=" + channel, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const value = await response.json() as ChatView;
      if (!controller.signal.aborted) setChat({ status: "ready", view: value });
    }).catch(() => { if (!controller.signal.aborted) setChat({ status: "failed", view: null }); });
    return () => controller.abort();
  }, [row.id, channel, again]);
  const messages = chat.view?.messages ?? [];
  return <article className={styles.chat}>
    <header><div><strong>{row.name}</strong>{row.shop && <small>{row.shop}</small>}</div>
      {channel === "whatsapp" && row.phone && <a className={work.btn} href={whatsappSendLink(row.phone, "")} target="_blank" rel="noreferrer noopener"><Glyph name="external-link" />Open in WhatsApp</a>}
      {channel === "gmail" && <a className={work.btn} href="https://mail.google.com/mail/#label/Threadflo" target="_blank" rel="noreferrer noopener"><Glyph name="external-link" />Open in Gmail</a>}</header>
    <dl className={styles.strip}>
      <div><dt>What they want</dt><dd>{row.wants ?? "Not written yet"}</dd></div>
      <div><dt>How close we are</dt><dd><Close level={row.closeness} /></dd></div>
      <div><dt>Next step</dt><dd>{row.nextStep ?? "None"}</dd></div>
    </dl>
    <div className={styles.messages} aria-live="polite">
      {chat.status === "loading" && <p className={styles.quiet}>Reading the conversation…</p>}
      {chat.status === "failed" && <p className={styles.quiet} role="alert">HQ couldn’t read this conversation. <button type="button" className={styles.link} onClick={() => setAgain(value => value + 1)}>Try again</button></p>}
      {chat.status === "ready" && !messages.length && <p className={styles.quiet}>{channel === "whatsapp"
        ? "HQ has no chat with this number. It reads only the chats you chose to track, from the moment you chose them."
        : "HQ has no email with this address. Give the conversation the Gmail label “Threadflo” and it arrives within 10 minutes."}</p>}
      {chat.view?.thread && <p className={styles.subject}>{chat.view.thread}</p>}
      {/* What a person wrote is shown as plain text. It is never rendered as HTML and never followed. */}
      {messages.map(message => <div key={message.id} className={styles.message} data-ours={message.ours || undefined}>
        <div><small>{message.ours ? "You" : message.who ?? row.name} · {when(message.at)}</small><p>{channel === "gmail" ? splitQuoted(message.text).fresh || message.text : message.text}</p></div>
      </div>)}
    </div>
    {chat.status === "ready" && chat.view && <Reply key={chat.view.person + channel} row={row} channel={channel} name={name} chat={chat.view} canSuggest={view.suggest} reload={() => setAgain(value => value + 1)} />}
  </article>;
}

function Reply({ row, channel, name, chat, canSuggest, reload }: { row: Row; channel: Channel; name: string; chat: ChatView; canSuggest: boolean; reload: () => void }) {
  const [draft, setDraft] = useState(chat.draft);
  const [kept, setKept] = useState(chat.draft);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "suggest" | "save" | "send">("");
  // This form's own id for one press of Send, so pressing twice sends one email.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const mail = chat.mail, waiting = mail?.outbox.some(item => item.state === "queued" || item.state === "sending");
  // While a reply waits for Gmail, look again every 20 seconds, so "Sent" shows without a reload.
  useEffect(() => { if (!waiting) return; const timer = setTimeout(reload, 20_000); return () => clearTimeout(timer); }, [waiting, reload, chat]);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const theyWrote = chat.messages.some(message => !message.ours);
  const keep = (text = draft) => {
    if (text === kept) return;
    setBusy("save");
    send({ action: "draft_save", person: row.id, channel, text }).then(() => { setKept(text); setNote({ text: text.trim() ? "Draft saved. Only you see it." : "Draft cleared." }); },
      error => setNote({ text: (error as Error).message, bad: true })).finally(() => setBusy(""));
  };
  const suggest = () => {
    setBusy("suggest"); setNote(null);
    send({ action: "suggest", person: row.id, channel }).then(value => setSuggestion(String(value.reply)), error => setNote({ text: (error as Error).message, bad: true })).finally(() => setBusy(""));
  };
  const sendMail = () => {
    setBusy("send"); setNote(null);
    send({ action: "mail_send", person: row.id, text: draft, key }).then(() => { setDraft(""); setKept(""); setKey(crypto.randomUUID()); reload(); },
      error => setNote({ text: (error as Error).message, bad: true })).finally(() => setBusy(""));
  };
  const unsend = (id: string) => void send({ action: "mail_unsend", id }).then(reload, error => { setNote({ text: (error as Error).message, bad: true }); reload(); });
  const copy = () => void navigator.clipboard.writeText(draft).then(() => setNote({ text: "Copied. Paste it into your reply in Gmail." }), () => setNote({ text: "Your browser blocked copying.", bad: true }));
  return <div className={styles.reply}>
    {mail && mail.outbox.length > 0 && <ul className={styles.outbox} aria-label="Replies sent from HQ">{mail.outbox.map(item => <li key={item.id} data-state={item.state}>
      <div><Tag tone={item.state === "sent" ? "ok" : item.state === "failed" || item.state === "unconfirmed" ? "warn" : "accent"}>{outboxLabel[item.state]}</Tag>
        <small>{item.mine ? "You" : item.by ? personName(item.by) : "A founder"} · {relativeTime(item.at)}</small>
        {item.state === "queued" && item.mine && <button type="button" className={styles.link} onClick={() => unsend(item.id)}>Take it back</button>}</div>
      <p>{item.text}</p>
      {item.state === "unconfirmed" && <small>Gmail was given this and never said what happened. Look in Gmail’s Sent before you send it again.</small>}
      {item.state === "failed" && <small>Gmail could not send this. It is not in the conversation. Send it again, or reply in Gmail.</small>}
    </li>)}</ul>}
    {suggestion !== null ? <div className={styles.suggestion}>
      <div><strong><Glyph name="sparkles" />Suggested reply</strong><small>Suggested by HQ. Check it before you use it.</small></div>
      <p>{suggestion}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.link} onClick={() => { setDraft(suggestion); setNote(null); }}>Use this</button>
        <button type="button" className={styles.link} disabled={busy === "suggest"} onClick={suggest}>{busy === "suggest" ? "Writing…" : "Suggest another"}</button>
      </div>
    </div> : canSuggest && theyWrote && <div className={styles.ask}>
      <button type="button" className={work.btn} disabled={busy === "suggest"} onClick={suggest}><Glyph name="sparkles" />{busy === "suggest" ? "Writing a suggestion…" : "Suggest a reply"}</button>
      <small>{channel === "whatsapp" ? "Pressing this gives this one chat and this person’s line of the sheet to HQ’s AI. Nothing is read until you press it."
        : "Pressing this gives this conversation and this person’s line of the sheet to HQ’s AI."}</small>
    </div>}
    <label className={styles.draft}><span>Your draft</span>
      <textarea rows={3} maxLength={draftLimit} value={draft} onChange={event => { setDraft(event.target.value); setNote(null); }} onBlur={() => keep()} placeholder={"Write your reply to " + row.name} /></label>
    <div className={styles.sendRow}>
      <small data-bad={note?.bad || undefined} role={note?.bad ? "alert" : "status"}><Glyph name="lock" />{note?.text ?? (channel === "whatsapp"
        ? "Send opens WhatsApp with this text ready. It goes out when you press send there, from your own number."
        : mail?.can ? "Send goes from your own Gmail, as a reply in this conversation, within a minute. You can take it back until Gmail has it."
          : mailSendWhy[mail?.why ?? "unavailable"])}</small>
      <button type="button" className={work.btn} disabled={busy === "save" || draft === kept} onClick={() => keep()}>{busy === "save" ? "Saving…" : "Save draft"}</button>
      {channel === "whatsapp" && row.phone
        ? <a className={work.btn} data-primary aria-disabled={!draft.trim() || undefined} href={draft.trim() ? whatsappSendLink(row.phone, draft) : undefined} target="_blank" rel="noreferrer noopener" onClick={() => keep()}><Glyph name="send" />Send in WhatsApp</a>
        : mail?.can ? <button type="button" className={work.btn} data-primary disabled={!draft.trim() || busy === "send"} onClick={sendMail}><Glyph name="send" />{busy === "send" ? "Sending…" : "Send from Gmail"}</button>
          : <button type="button" className={work.btn} data-primary disabled={!draft.trim()} onClick={copy}><Glyph name="send" />Copy for {name}</button>}
    </div>
  </div>;
}
