"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Glyph } from "../control-room/map/journey-icon";
import work from "../control-room/map/hq-work.module.css";
import hq from "../control-room/map/today.module.css";
import styles from "./outreach.module.css";

export type Outcome = { ok: boolean; text: string };
export type TrackedContact = { number: string; name: string | null; phone: string };

/** Who is tracked. The answer comes back to this list, never through the address bar, so a number stays out of links and logs. */
export function Contacts({ account, contacts, linksLater, track, untrack }: {
  account: string; contacts: TrackedContact[]; linksLater: boolean;
  track: (account: string, number: string, name: string) => Promise<Outcome>;
  untrack: (account: string, number: string) => Promise<Outcome>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  async function run(action: () => Promise<Outcome>) {
    setBusy(true);
    setOutcome(null);
    const result = await action().catch(() => ({ ok: false, text: "HQ couldn’t save this. Reload the page and try again." }));
    setOutcome(result);
    setBusy(false);
    if (result.ok) { setAsking(null); router.refresh(); }
    return result.ok;
  }
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form);
    if (await run(() => track(account, String(data.get("number") ?? ""), String(data.get("name") ?? "")))) form.reset();
  }
  return <section className={hq.section} aria-labelledby={"contacts-" + account}>
    <h2 id={"contacts-" + account}>Tracked contacts<small>{contacts.length === 0 ? "None yet" : contacts.length === 1 ? "1 person" : contacts.length + " people"}</small></h2>
    <p className={hq.sub}>Only these chats are read. Every other chat on this number, personal ones included, is dropped before anything is stored.
      {linksLater && " Add people before linking the phone: past messages arrive only then."}</p>
    <form className={styles.add} onSubmit={event => void add(event)}>
      <input name="number" inputMode="tel" autoComplete="off" placeholder="+91 98765 43210" aria-label="WhatsApp number with country code" required />
      <input name="name" maxLength={60} autoComplete="off" placeholder="Name" aria-label="Name (optional)" />
      <button type="submit" className={work.btn} data-primary disabled={busy}><Glyph name="plus" />Track</button>
    </form>
    {outcome && <p role={outcome.ok ? "status" : "alert"} className={styles.outcome} data-tone={outcome.ok ? "ok" : "warn"}>{outcome.text}</p>}
    <ul className={styles.contacts}>{contacts.map(contact => {
      const open = asking === contact.number;
      return <li key={contact.number}>
        <span className={hq.text}><strong>{contact.name ?? contact.phone}</strong>{contact.name && <small>{contact.phone}</small>}</span>
        <button type="button" className={styles.quietButton} aria-expanded={open} aria-label={(open ? "Keep tracking " : "Stop tracking ") + (contact.name ?? contact.phone)}
          onClick={() => setAsking(open ? null : contact.number)}>{open ? "Keep tracking" : "Stop tracking"}</button>
        {open && <div className={styles.confirm}><span>Deletes the messages stored from this chat.</span>
          <button type="button" className={work.btn} disabled={busy} onClick={() => void run(() => untrack(account, contact.number))}>Stop and delete</button></div>}
      </li>;
    })}</ul>
  </section>;
}
