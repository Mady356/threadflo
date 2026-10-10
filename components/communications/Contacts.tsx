"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Empty, Screen, Sheet } from "@/components/threadflo/ui";
import { ErrorNote, post, timeAgo, useJson } from "./shared";
import "./communications.css";

type Directory = {
  workers: { partyId: string; name: string; type: string; masterPhone: string | null; masterPhoneValid: boolean; contact: { id: string; phone: string; consent: string; consentSource: string | null; consentAt: string | null; conversationId: string | null } | null }[];
  unlinked: { id: string; name: string; phone: string; status: string; suggested: { id: string; name: string } | null; note: string | null; conversationId: string | null }[];
  canAct: boolean;
};

const SOURCES = [
  ["in_person", "Told me in person"],
  ["phone_call", "Agreed on a phone call"],
  ["written", "In writing"],
  ["whatsapp_message", "Asked on WhatsApp"],
] as const;

/** Job workers from the master and their WhatsApp link. Identity stays in the master. */
export function CommsContacts() {
  const { data, error, reload } = useJson<Directory>("/api/communications/contacts");
  const [connecting, setConnecting] = useState<Directory["workers"][number] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  };

  return (
    <Screen title="Contacts" back="/more/communications" detail>
      <span className="tf-sub">Job workers come from <Link className="cm-inline-link" href="/more/karigars">Job workers</Link>. Connect one to send job updates and match their replies to jobs.</span>
      <ErrorNote error={actionError || error} onRetry={() => void reload()} />
      {data?.unlinked.length ? (
        <section className="tf-stack">
          <div className="tf-eyebrow">Numbers to link</div>
          <div className="tf-list">
            {data.unlinked.map((u) => (
              <div key={u.id} className="tf-row cm-contact-row">
                <span className="tf-grow">
                  <span className="tf-name" style={{ display: "block" }}>{u.name}</span>
                  <span className="tf-meta" style={{ display: "block" }}>{u.phone} · {u.suggested ? `Possibly ${u.suggested.name}` : u.status === "rejected" ? "Not a match" : u.note || "Unknown number"}</span>
                </span>
                {u.conversationId ? <Link className="tf-button" href={`/more/communications/c/${u.conversationId}`}>Review</Link> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      <section className="tf-stack">
        <div className="tf-eyebrow">Job workers</div>
        {data && !data.workers.length ? <Empty title="No job workers yet">Add karigars, tailors and dyers in More → Job workers.</Empty> : null}
        {data?.workers.length ? (
          <div className="tf-list">
            {data.workers.map((w) => (
              <div key={w.partyId} className="tf-row cm-contact-row">
                <span className="tf-grow">
                  <span className="tf-name" style={{ display: "block" }}>{w.name}</span>
                  <span className="tf-meta" style={{ display: "block" }}>
                    {w.type} · {w.contact ? w.contact.phone : w.masterPhone || "No mobile number"}
                  </span>
                  <span className="cm-badges">
                    {w.contact ? <Badge tone="healthy">On WhatsApp</Badge> : <Badge>Not connected</Badge>}
                    {w.contact ? <Badge tone={w.contact.consent === "opted_in" ? "healthy" : w.contact.consent === "opted_out" ? "urgent" : "watch"}>{w.contact.consent === "opted_in" ? "Agreed to updates" : w.contact.consent === "opted_out" ? "Turned off updates" : "Consent not recorded"}</Badge> : null}
                  </span>
                  {w.contact?.consentAt ? <span className="tf-cap" style={{ display: "block" }}>Consent recorded {timeAgo(w.contact.consentAt)}{w.contact.consentSource ? ` · ${SOURCES.find(([k]) => k === w.contact!.consentSource)?.[1] || w.contact.consentSource.replace(/_/g, " ")}` : ""}</span> : null}
                </span>
                <span className="cm-row-actions cm-vertical">
                  {w.contact?.conversationId ? <Link className="tf-button" href={`/more/communications/c/${w.contact.conversationId}`}>Messages</Link> : null}
                  {data.canAct && !w.contact ? <Button disabled={!w.masterPhoneValid} onClick={() => setConnecting(w)}>Connect</Button> : null}
                  {data.canAct && w.contact && w.contact.consent !== "opted_in" ? <Button onClick={() => setConnecting(w)}>Record consent</Button> : null}
                  {data.canAct && w.contact ? <Button onClick={() => window.confirm(`Disconnect ${w.name} from WhatsApp updates? Their message history is kept.`) && void act(() => post(`/api/communications/contacts/${w.contact!.id}`, { action: "disconnect" }))}>Disconnect</Button> : null}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </section>
      {connecting ? <ConnectSheet worker={connecting} onClose={() => setConnecting(null)} onDone={() => { setConnecting(null); void reload(); }} /> : null}
    </Screen>
  );
}

function ConnectSheet({ worker, onClose, onDone }: { worker: Directory["workers"][number]; onClose: () => void; onDone: () => void }) {
  const [consent, setConsent] = useState(false);
  const [source, setSource] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (worker.contact) await post(`/api/communications/contacts/${worker.contact.id}`, { action: "opt_in", consentSource: source });
      else await post("/api/communications/contacts/connect", { partyId: worker.partyId, consent, consentSource: consent ? source : undefined });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const needConsent = Boolean(worker.contact) || consent;
  return (
    <Sheet title={worker.contact ? `Record consent · ${worker.name}` : `Connect ${worker.name}`} onClose={onClose}>
      {!worker.contact ? <span className="tf-sub">Uses the mobile number in Job workers ({worker.masterPhone}). Update it there if it&apos;s wrong.</span> : null}
      <label className="cm-check">
        <input type="checkbox" checked={worker.contact ? true : consent} disabled={Boolean(worker.contact)} onChange={(e) => setConsent(e.target.checked)} />
        <span>{worker.name} agreed to receive job updates from this shop on WhatsApp.</span>
      </label>
      {needConsent ? (
        <label className="tf-field">
          <span>How they agreed</span>
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="How they agreed">
            <option value="">Choose</option>
            {SOURCES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
      ) : <span className="tf-cap">Without consent, job details aren&apos;t sent automatically. Replies to their messages still work.</span>}
      {err ? <span className="tf-field-error">{err}</span> : null}
      <Button variant="primary" disabled={busy || (needConsent && !source)} onClick={() => void save()}>{worker.contact ? "Save consent" : "Connect"}</Button>
      <span className="tf-cap">They can reply STOP at any time to turn updates off.</span>
    </Sheet>
  );
}
