"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { followUpDays, gmailFilter, mailboxStatus, mailGroup, splitQuoted, type MailHead, type MailMessage, type MailView } from "@/lib/hq-mail/view";
import { gmailSteps } from "@/lib/living-map/hq-connection-guides";
import { personName } from "@/lib/living-map/hq-todos-view";
import { relativeTime } from "@/lib/living-map/hq-work";
import { Steps } from "./guide";
import { Tag } from "./hq-work";
import { connectUrl } from "./journey-model";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import base from "./overview.module.css";
import work from "./hq-work.module.css";
import styles from "./connect.module.css";

const endpoint = "/api/internal/hq-worker/mail";
const errors: Record<string, string> = {
  mail_unstored: "HQ’s database needs its Gmail tables first (016_mail.sql).",
  too_many_mailboxes: "You already have three mailboxes here. Disconnect one first.",
  unknown_mailbox: "That mailbox is no longer here. Reload the page.",
};
const when = (at: string) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
type Script = { script: string; manifest: string };

async function send(body: Record<string, unknown>) {
  const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new Error(errors[value?.error] ?? "HQ couldn’t do that. Try again.");
  return value;
}

function CopyButton({ value, children }: { value: string; children: string }) {
  const [state, setState] = useState<"" | "copied" | "failed">("");
  return <><button type="button" className={work.btn} onClick={() => void navigator.clipboard.writeText(value).then(() => setState("copied"), () => setState("failed"))}>{state === "copied" ? "Copied" : children}</button>
    {state === "failed" && <span role="alert">Your browser blocked copying. Allow the clipboard for this page and press again.</span>}</>;
}

/** Gmail (Figma page 13, 192:1435; docs/architecture/hq-mail.md): connect a mailbox by its label, and read what it sent. */
export function Gmail({ snapshot }: { snapshot: MapSnapshot }) {
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  const [state, setState] = useState<{ status: "loading" | "ready" | "failed" | "unset"; view: MailView | null }>({ status: "loading", view: null });
  const [again, setAgain] = useState(0);
  // Lives only in this component's memory: never in the address, storage or logs.
  const [script, setScript] = useState<Script | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const reload = useCallback(() => setAgain(value => value + 1), []);
  useEffect(() => {
    if (!founder) return;
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.status === 404) return setState({ status: "unset", view: null });
      if (!response.ok) throw new Error();
      const view = await response.json() as MailView;
      if (!controller.signal.aborted) { setNow(Date.now()); setState({ status: "ready", view }); }
    }).catch(() => { if (!controller.signal.aborted) setState(previous => previous.view ? previous : { status: "failed", view: null }); });
    return () => controller.abort();
  }, [founder, snapshot, again]);
  // While someone is setting it up, look for the script's first call.
  const waiting = Boolean(state.view?.mailboxes.some(box => box.mine && !box.seenAt));
  useEffect(() => {
    if (!waiting && !script) return;
    const timer = window.setInterval(() => { if (!document.hidden) reload(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [waiting, script, reload]);

  async function connect(mailbox?: string) {
    if (mailbox && !window.confirm("Make a new script for this mailbox? The script in Google now stops working, so paste the new one in its place.")) return;
    setBusy(true); setProblem(null);
    try { setScript(await send({ action: "connect", ...(mailbox && { mailbox }) })); reload(); } catch (error) { setProblem((error as Error).message); }
    setBusy(false);
  }
  async function disconnect(mailbox: string) {
    if (!window.confirm("Disconnect this mailbox? HQ deletes its emails, except ones the other founder also labelled. Nothing in Gmail changes.")) return;
    setBusy(true); setProblem(null);
    try { await send({ action: "disconnect", mailbox }); setScript(null); reload(); } catch (error) { setProblem((error as Error).message); }
    setBusy(false);
  }

  const view = state.view, mine = view?.mailboxes.filter(box => box.mine) ?? [], unfinished = mine.find(box => !box.seenAt);
  const google = 1 + gmailSteps.label.length + gmailSteps.script.length, allow = google + gmailSteps.google.length;
  const setup = <div>
    <h3>Choose the emails</h3><Steps steps={gmailSteps.label} />
    <h3>Get your script</h3>
    <ol className={styles.steps}><li><span aria-hidden="true">{gmailSteps.label.length + 1}</span><div>
      <p>Press Create my script, then keep this page open. The script holds your own key and is shown once.</p>
      {script ? <div className={styles.once} role="status"><div className={styles.buttons}><CopyButton value={script.script}>Copy the script</CopyButton><CopyButton value={script.manifest}>Copy the settings</CopyButton></div>
        <small>Don’t send the script to anyone: it can add emails to your HQ mailbox.</small>
        <details><summary>Read the script first</summary><pre tabIndex={0}>{script.script}</pre></details></div>
        : <div className={styles.buttons}><button type="button" className={work.btn} data-primary disabled={busy || view?.state !== "ready"} onClick={() => void connect(unfinished?.id)}>{unfinished ? "Make a new script" : "Create my script"}</button></div>}
    </div></li></ol>
    <h3>Put it in your Google account</h3><Steps steps={gmailSteps.google} start={google} />
    <h3>Allow it</h3><Steps steps={gmailSteps.allow} start={allow} />
    <p>This page checks every 15 seconds while you set up. Emails appear within a few minutes.</p>
  </div>;

  const conversations = view?.conversations ?? [];
  const groups = [
    { key: "theirs", title: "They wrote last", note: "Some may not need an answer." },
    { key: "quiet", title: `No reply for ${followUpDays} days or more` },
    { key: "ours", title: "We wrote last" },
  ].map(group => ({ ...group, rows: conversations.filter(head => mailGroup(head, now) === group.key) })).filter(group => group.rows.length);

  return <div className={`${base.surface} ${work.hq}`}>
    <div className={base.body}>
      <nav className={work.crumbs} aria-label="Path"><Link href={connectUrl} prefetch={false}>Connections</Link><Glyph name="chevron-right" /><strong aria-current="page">Gmail</strong></nav>
      <header className={work.head}><div><h1>Gmail</h1><p>Conversations with the label Threadflo, from both founders’ mailboxes. HQ never changes or deletes an email. It sends one only when a founder presses Send on a reply in Sales, from that founder’s own mailbox.</p></div></header>
      {problem && <p role="alert" className={work.notice} data-tone="warn">{problem}</p>}
      {!founder ? <p role="status">Sign in as a founder to see Gmail.</p>
        : state.status === "loading" ? <p role="status">Loading emails…</p>
        : state.status === "unset" ? <div className={work.calm} role="status"><strong>Gmail isn’t available on this HQ.</strong><p>It runs on the hosted HQ, with its database.</p></div>
        : !view ? <div className={work.calm} role="status"><strong>Emails couldn’t be loaded.</strong><p>Nothing was changed.</p><button type="button" className={work.btn} onClick={reload}>Try again</button></div>
        : view.state === "unstored" ? <div className={work.calm} role="status"><strong>Not set up yet</strong><p>HQ’s database needs its Gmail tables. Run supabase/hq/016_mail.sql once: Connections → HQ database has the steps.</p></div>
        : <>
          {!mine.some(box => box.seenAt) || script ? <section className={`${base.section} ${styles.setup}`} aria-label="Connect your Gmail"><h2>Connect your Gmail<small>About 10 minutes, on a computer</small></h2>{setup}</section> : null}
          {groups.map(group => <section key={group.key} className={base.section} aria-label={group.title}>
            <h2>{group.title}<small>{group.rows.length}</small></h2>{group.note && <p>{group.note}</p>}
            {group.rows.map(head => <Conversation key={head.threads.join()} head={head} now={now} />)}
          </section>)}
          {!conversations.length && mine.some(box => box.seenAt) && <section className={base.section}><h2>Conversations</h2><div className={work.calm}><strong>No conversations yet</strong><p>Give a conversation the label Threadflo in Gmail. It appears here within about 10 minutes.</p></div></section>}
        </>}
    </div>
    {founder && view?.state === "ready" && <aside className={base.rail}>
      <section className={base.card} aria-label="Mailboxes"><h2>Mailboxes</h2>
        {!view.mailboxes.length ? <p>None yet.</p> : <ul className={styles.boxes}>{view.mailboxes.map(box => { const said = mailboxStatus(box, now);
          return <li key={box.id}><strong>{box.address ?? "New mailbox"}</strong>
            <small>{box.mine ? "You" : box.label ? personName(box.label) : "Other founder"}{box.seenAt && " · read " + relativeTime(box.seenAt, now) + " · " + box.conversations + (box.conversations === 1 ? " conversation" : " conversations")}</small>
            <Tag tone={said.tone}>{said.status}</Tag>
            {said.problem && <small data-warn>{said.problem}</small>}
            {box.seenAt && <small>{box.canSend ? "Sends the replies you press Send on in Sales." : box.mine ? "Reads only. Press New script to send replies from Sales." : "Reads only."}</small>}
            {box.mine && <div className={styles.buttons}>
              {box.seenAt && <button type="button" className={work.btn} disabled={busy} onClick={() => void connect(box.id)}>New script</button>}
              <button type="button" className={work.btn} data-danger disabled={busy} onClick={() => void disconnect(box.id)}>Disconnect</button></div>}
          </li>; })}</ul>}
        {mine.some(box => box.seenAt) && !unfinished && !script && mine.length < 3 && <button type="button" className={work.link} disabled={busy} onClick={() => void connect()}>Connect another mailbox</button>}
      </section>
      <section className={base.card} aria-label="What HQ keeps"><h2>What HQ keeps</h2><dl className={base.pairs}>
        {[["Labelled conversations", "Text, people, date"], ["Attachments", "Names only"], ["Label removed", "Deleted from HQ"], ["Who can read it", "Both founders"], ["Sent by HQ", "Nothing, ever"]].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl></section>
      <Filter conversations={conversations} />
    </aside>}
  </div>;
}

function Filter({ conversations }: { conversations: MailHead[] }) {
  const filter = gmailFilter(conversations.flatMap(head => head.people));
  if (!filter) return null;
  function download() {
    const url = URL.createObjectURL(new Blob([filter!.text], { type: "application/xml" })), link = document.createElement("a");
    link.href = url; link.download = "threadflo-gmail-filter.xml"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className={base.card} aria-label="Label new emails by themselves"><h2>Label new emails by themselves</h2>
    <p>A Gmail filter for the {filter.count === 1 ? "one person" : filter.count + " people"} in these conversations. New emails with them get the label.</p>
    <div className={styles.buttons}><button type="button" className={work.btn} onClick={download}>Download the filter</button></div>
    <ol className={work.howto}><li>1. In Gmail on a computer press the gear → See all settings → Filters and Blocked Addresses.</li><li>2. Press Import filters, choose the file and press Open file.</li>
      <li>3. Remove anyone whose emails should stay private, then press Create filters.</li></ol>
    <small>Download it again when you have new people, and delete the old filter in Gmail.</small></section>;
}

function Conversation({ head, now }: { head: MailHead; now: number }) {
  const [open, setOpen] = useState(false);
  const [emails, setEmails] = useState<MailMessage[] | "failed" | null>(null);
  const key = head.threads.join(","), stamp = head.lastAt + head.emails;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(endpoint + "?threads=" + head.threads.slice(0, 10).join(","), { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      setEmails((await response.json()).messages);
    }).catch(() => { if (!controller.signal.aborted) setEmails(previous => previous && previous !== "failed" ? previous : "failed"); });
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for head.threads, which is a new array on every refresh.
  }, [open, key, stamp]);
  const people = head.people.map(person => person.name || person.address);
  return <details className={styles.mail} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary><span><strong>{people.slice(0, 2).join(", ") || "Only founders"}{people.length > 2 && ` and ${people.length - 2} more`}</strong><small>{head.subject}</small></span>
      <small>{relativeTime(head.lastAt, now)} · {head.emails} {head.emails === 1 ? "email" : "emails"}</small></summary>
    {emails === null ? <p role="status">Loading…</p> : emails === "failed" ? <p role="alert">These emails couldn’t be loaded. Close and open the conversation to try again.</p>
      : emails.map(email => { const { fresh, quoted } = splitQuoted(email.text);
        return <article key={email.id} className={styles.email} data-ours={email.ours || undefined}>
          <header><strong>{email.from.name || email.from.address || "Unknown sender"}</strong><small>{when(email.at)}</small></header>
          <small>To {email.to.map(person => person.name || person.address).join(", ") || "unknown"}</small>
          <pre>{fresh || "(no text)"}</pre>
          {quoted && <details><summary>Show earlier text</summary><pre>{quoted}</pre></details>}
          {email.files.length > 0 && <small>Attachments, in Gmail only: {email.files.join(", ")}</small>}
        </article>; })}
  </details>;
}
