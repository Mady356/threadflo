"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Glyph } from "../control-room/map/journey-icon";
import work from "../control-room/map/hq-work.module.css";
import hq from "../control-room/map/today.module.css";
import styles from "./outreach.module.css";

export type Outcome = { ok: boolean; text: string };
export type TrackedContact = { number: string; name: string | null; phone: string };
export type TrackedGroup = { id: string; name: string; size: number | null };
const many = (n: number, one: string, more: string) => n + " " + (n === 1 ? one : more);

/** Who is tracked. The answer comes back to this list, never through the address bar, so a number stays out of links and logs. */
export function Contacts({ account, contacts, groups, pick, track, untrack }: {
  account: string; contacts: TrackedContact[]; groups: TrackedGroup[];
  /** The link to the page on the owner's Mac; "later" until the Mac has reported in; null for accounts without a Mac. */
  pick: string | null;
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
  const form = <form className={styles.add} onSubmit={event => void add(event)}>
    <input name="number" inputMode="tel" autoComplete="off" placeholder="+91 98765 43210" aria-label="WhatsApp number with country code" required />
    <input name="name" maxLength={60} autoComplete="off" placeholder="Name" aria-label="Name (optional)" />
    <button type="submit" className={work.btn} data-primary={!pick || undefined} disabled={busy}><Glyph name="plus" />Track</button>
  </form>;
  const rows = [...contacts.map(contact => ({ key: contact.number, name: contact.name ?? contact.phone, detail: contact.name && contact.phone })),
    ...groups.map(group => ({ key: group.id, name: group.name, detail: "Group" + (group.size ? " · " + many(group.size, "person", "people") : "") }))];
  const total = [contacts.length && many(contacts.length, "person", "people"), groups.length && many(groups.length, "group", "groups")].filter(Boolean).join(", ");
  return <section className={hq.section} aria-labelledby={"contacts-" + account}>
    <h2 id={"contacts-" + account}>People and groups<small>{total || "None yet"}</small></h2>
    <p className={hq.sub}>HQ reads only these. Every other chat on this number, personal ones included, is dropped {pick ? "on the Mac" : "before anything is stored"}.</p>
    {pick ? <div className={styles.choose}>
      {pick === "later" ? <button type="button" className={work.btn} disabled><Glyph name="list-checks" />Choose on your Mac</button>
        : <a className={work.btn} data-primary href={pick} target="_blank" rel="noreferrer"><Glyph name="list-checks" />Choose on your Mac</a>}
      <small>{pick === "later" ? "Opens once the Mac is linked." : "Opens a private page on the linked Mac, while it is awake."}</small>
      <details className={styles.deliveries}><summary><Glyph name="chevron-down" />Add by number instead</summary>{form}</details>
    </div> : form}
    {outcome && <p role={outcome.ok ? "status" : "alert"} className={styles.outcome} data-tone={outcome.ok ? "ok" : "warn"}>{outcome.text}</p>}
    <ul className={styles.contacts}>{rows.map(row => {
      const open = asking === row.key;
      return <li key={row.key}>
        <span className={hq.text}><strong>{row.name}</strong>{row.detail && <small>{row.detail}</small>}</span>
        <button type="button" className={styles.quietButton} aria-expanded={open} aria-label={(open ? "Keep tracking " : "Stop tracking ") + row.name}
          onClick={() => setAsking(open ? null : row.key)}>{open ? "Keep tracking" : "Stop tracking"}</button>
        {open && <div className={styles.confirm}><span>Deletes the messages stored from this chat.</span>
          <button type="button" className={work.btn} disabled={busy} onClick={() => void run(() => untrack(account, row.key))}>Stop and delete</button></div>}
      </li>;
    })}</ul>
  </section>;
}
