"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Alert, Badge, Button, Screen, Sheet } from "@/components/threadflo/ui";
import { clock, DELIVERY, ErrorNote, post, useJson } from "./shared";
import "./communications.css";

type Detail = {
  id: string; unread: number; needsAction: boolean; seenAt: string | null;
  contact: { id: string; name: string; profileName: string | null; phone: string; hasUserId: boolean; matchStatus: string; partyType: string | null; suggested: { id: string; name: string } | null; matchNote: string | null; consent: string };
  records: { id: string; reference: string | null; type: string; href: string }[];
  declarations: { id: string; status: string; quantity: number | null; declared: number | null; unit: string | null; scope: string | null; jobId: string | null; reference: string | null; previous: number; fulfilled: number; closed: boolean; seen: boolean; reason: string | null; note: string | null; options: string[]; at: string; messageId: string }[];
  messages: { id: string; direction: "inbound" | "outbound"; kind: string; body: string | null; status: string; detail: string | null; errorCode: string | null; at: string; statusAt: string | null; rule: string | null; interpretation: string | null; buttons: string[]; purpose: string | null }[];
  attention: { id: string; status: string; reason: string | null; error: string | null; at: string; preview: string; messageId: string | null }[];
  reply: { allowed: boolean; windowOpen: boolean; windowClosesAt: string | null; reason: string | null };
  localProvider: boolean;
  permissions: { canAct: boolean; canManage: boolean };
};

const unit = (n: number, u: string | null) => `${n} ${!u || ["pcs", "pc", "pieces"].includes(u) ? (n === 1 ? "piece" : "pieces") : u}`;

function declarationLine(d: Detail["declarations"][number]) {
  if (d.status === "confirmed") return `${unit(d.quantity!, d.unit)} reported ready${d.reference ? ` · ${d.reference}` : ""}${d.previous ? ` (${unit(d.previous + d.quantity!, d.unit)} in total)` : ""}`;
  if (d.status === "needs_job") return `Asked which job${d.declared ? ` the ${d.declared} pieces are from` : ""} (${d.options.join(", ")})`;
  if (d.status === "needs_scope") return `Asked whether ${d.declared} is the total or ${d.declared} more · ${d.reference}`;
  if (d.status === "rejected") return {
    exceeds_outstanding: `Said ${d.declared} ready — more than is with them for ${d.reference}`,
    already_reported: `Repeated an amount already reported for ${d.reference}`,
    no_open_job: "Said pieces are ready, but has no open job",
    mixed_units: `Ready message for ${d.reference} needs a person (mixed units)`,
  }[d.reason || ""] || "Ready message needs a person";
  return "Replaced by a later message";
}

const ruleLabel: Record<string, string> = {
  "production.job_issued": "Job details",
  "production.receipt_recorded": "Receipt result",
  "production.ready_declared": "Acknowledgment",
};

export function CommsConversation({ id }: { id: string }) {
  const params = useSearchParams();
  const backParam = params.get("back") || "";
  const back = backParam.startsWith("/more/communications") ? backParam : "/more/communications";
  const { data, error, reload } = useJson<Detail>(`/api/communications/conversations/${id}`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [simulate, setSimulate] = useState("");

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return <Screen title="Conversation" back={back} detail><ErrorNote error={error} onRetry={() => void reload()} />{!error ? <p className="tf-sub" role="status">Loading…</p> : null}</Screen>;
  }
  const c = data.contact;
  const verified = c.matchStatus === "verified";
  const latestDeclaration = data.declarations.find((d) => d.status !== "cancelled");

  return (
    <Screen
      title={c.name}
      back={back}
      detail
      footer={data.permissions.canAct ? (
        <div className="cm-composer">
          {data.reply.allowed ? (
            <>
              <textarea className="tf-textarea cm-reply" aria-label="Reply" placeholder="Write a reply…" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} rows={2} />
              <div className="tf-actions">
                {data.unread || data.needsAction ? <Button disabled={busy} onClick={() => void run(() => post(`/api/communications/conversations/${id}/seen`))}>Mark seen</Button> : null}
                <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void run(async () => { await post(`/api/communications/conversations/${id}/reply`, { text }); setText(""); })}>Reply</Button>
              </div>
              {data.reply.windowClosesAt ? <span className="tf-cap">Free replies allowed until {clock(data.reply.windowClosesAt)} (WhatsApp 24-hour window).</span> : null}
            </>
          ) : (
            <>
              <span className="tf-cap">{data.reply.reason}</span>
              {data.unread || data.needsAction ? <Button disabled={busy} onClick={() => void run(() => post(`/api/communications/conversations/${id}/seen`))}>Mark seen</Button> : null}
            </>
          )}
        </div>
      ) : undefined}
    >
      <div className="cm-contact">
        <span className="tf-meta">{[c.partyType || (verified ? "Contact" : "Not linked"), c.phone, c.hasUserId && c.phone === "Number hidden" ? "WhatsApp username" : null].filter(Boolean).join(" · ")}</span>
        <span className="cm-badges">
          {verified ? <Badge tone="healthy">Linked to master</Badge> : <Badge tone="watch">Not linked</Badge>}
          <Badge tone={c.consent === "opted_in" ? "healthy" : c.consent === "opted_out" ? "urgent" : "neutral"}>{c.consent === "opted_in" ? "Agreed to updates" : c.consent === "opted_out" ? "Turned off updates" : "Consent not recorded"}</Badge>
        </span>
      </div>

      {!verified ? (
        <Alert title={c.suggested ? `Is this ${c.suggested.name}?` : "Unknown number"} tone="watch">
          {c.suggested ? "The number matches a contact in your masters. Confirm before job details are used." : c.matchNote || "Link it to a job worker so their messages can be matched to jobs."}
          {data.permissions.canAct ? (
            <span className="cm-inline-actions">
              {c.suggested ? <Button variant="primary" disabled={busy} onClick={() => void run(() => post("/api/communications/contacts/link", { contactId: c.id, partyId: c.suggested!.id }))}>Yes, link</Button> : null}
              <Button disabled={busy} onClick={() => setLinking(true)}>{c.suggested ? "Someone else" : "Link to a worker"}</Button>
              {c.suggested ? <Button disabled={busy} onClick={() => void run(() => post(`/api/communications/contacts/${c.id}`, { action: "reject" }))}>Not a match</Button> : null}
            </span>
          ) : null}
        </Alert>
      ) : null}

      {data.records.length ? (
        <div className="cm-records">
          {data.records.slice(0, 4).map((r) => <Link key={r.id} className="tf-chip" href={r.href}>Open Production job {r.reference}</Link>)}
        </div>
      ) : null}

      {latestDeclaration ? (
        <div className={`tf-card cm-declaration${latestDeclaration.seen ? "" : " cm-new"}`}>
          <span className="tf-eyebrow">Recognised update</span>
          <span className="tf-name">{declarationLine(latestDeclaration)}</span>
          {latestDeclaration.note ? <span className="tf-sub">“{latestDeclaration.note}”</span> : null}
          <span className="tf-cap">
            {latestDeclaration.status === "confirmed"
              ? latestDeclaration.closed ? "All of these have since been received in Production." : latestDeclaration.fulfilled ? `${unit(latestDeclaration.fulfilled, latestDeclaration.unit)} received so far. Receive the rest in Production.` : "Not received yet. Record the actual pieces in Production."
              : "Waiting for the worker's answer, or for you to follow up."}
          </span>
          {latestDeclaration.jobId ? <Link className="tf-button tf-primary" href={`/production?job=${latestDeclaration.jobId}`}>Open Production job</Link> : null}
        </div>
      ) : null}

      {data.attention.map((a) => (
        <Alert key={a.id} title={a.status === "uncertain" ? "Not sure this message was sent" : "Message not delivered"} tone={a.status === "uncertain" ? "watch" : "urgent"}>
          “{a.preview}”{a.error ? ` — ${a.error}` : ""}
          {a.status === "uncertain" ? " WhatsApp didn't confirm it. Check with the worker before sending again." : ""}
          {data.permissions.canAct ? (
            <span className="cm-inline-actions">
              <Button disabled={busy} onClick={() => void run(() => post(`/api/communications/outbox/${a.id}`, { action: "resend" }))}>Send again</Button>
              <Button disabled={busy} onClick={() => void run(() => post(`/api/communications/outbox/${a.id}`, { action: "dismiss" }))}>{a.status === "uncertain" ? "Mark as handled" : "Dismiss"}</Button>
            </span>
          ) : null}
        </Alert>
      ))}

      <ErrorNote error={actionError || error} />

      <ol className="cm-thread" aria-label="Messages">
        {data.messages.map((m) => (
          <li key={m.id} className={`cm-bubble cm-${m.direction}${m.status === "suppressed" ? " cm-suppressed" : ""}`}>
            {m.rule ? <span className="cm-tag">{ruleLabel[m.rule] || "Automation"}</span> : m.purpose === "clarification" ? <span className="cm-tag">Question</span> : null}
            <span className="cm-body">{m.body || (m.kind === "media" ? "Media received (not shown in this version)" : "Unsupported message")}</span>
            {m.buttons.length ? <span className="cm-buttons">{m.buttons.map((b) => <span key={b}>{b}</span>)}</span> : null}
            <span className="cm-meta">
              {clock(m.at)}
              {m.direction === "outbound" ? <> · <span className={`cm-status cm-${DELIVERY[m.status]?.tone || "neutral"}`}>{DELIVERY[m.status]?.label || m.status}</span></> : null}
              {m.direction === "outbound" && m.detail && ["suppressed", "failed", "uncertain"].includes(m.status) ? <> · {m.detail.replace(/_/g, " ")}</> : null}
            </span>
          </li>
        ))}
      </ol>

      {data.localProvider && data.permissions.canManage ? (
        <details className="tf-disclosure cm-sim">
          <summary>Local test provider: reply as this contact<small>Nothing is sent to WhatsApp</small></summary>
          <div className="tf-disclosure-body">
            <input className="tf-search" aria-label="Simulated message" placeholder="e.g. 10 ready" value={simulate} onChange={(e) => setSimulate(e.target.value)} />
            <SimulateButtons conversationId={id} text={simulate} onDone={async () => { setSimulate(""); await new Promise((r) => setTimeout(r, 600)); await reload(); }} />
          </div>
        </details>
      ) : null}

      {linking ? <LinkSheet contactId={c.id} onClose={() => setLinking(false)} onLinked={() => { setLinking(false); void reload(); }} /> : null}
    </Screen>
  );
}

/** Sends a simulated inbound message through the same ingestion path as real webhooks. */
function SimulateButtons({ conversationId, text, onDone }: { conversationId: string; text: string; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { data } = useJson<{ choices: { id: string; title: string }[] }>(`/api/communications/dev/simulate?conversation=${conversationId}&t=${text ? 1 : 0}`);
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await post("/api/communications/dev/simulate", { conversationId, ...body });
      await onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void send({ kind: "inbound", text })}>Simulate message</Button>
      {data?.choices.length ? (
        <span className="cm-inline-actions">
          {data.choices.map((c) => <Button key={c.id} disabled={busy} onClick={() => void send({ kind: "inbound", replyId: c.id, text: c.title })}>Tap “{c.title}”</Button>)}
        </span>
      ) : null}
      {err ? <span className="tf-field-error">{err}</span> : null}
    </>
  );
}

function LinkSheet({ contactId, onClose, onLinked }: { contactId: string; onClose: () => void; onLinked: () => void }) {
  const { data } = useJson<{ workers: { partyId: string; name: string; type: string; contact: unknown }[] }>("/api/communications/contacts");
  const [err, setErr] = useState<string | null>(null);
  const link = async (partyId: string) => {
    try {
      await post("/api/communications/contacts/link", { contactId, partyId });
      onLinked();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Sheet title="Link to a job worker" onClose={onClose}>
      <span className="tf-sub">Only link a number you know belongs to this person. Their job details are used once linked.</span>
      {err ? <span className="tf-field-error">{err}</span> : null}
      <div className="tf-list">
        {(data?.workers ?? []).map((w) => (
          <button key={w.partyId} type="button" className="tf-row" onClick={() => void link(w.partyId)}>
            <span className="tf-grow"><span className="tf-name" style={{ display: "block" }}>{w.name}</span><span className="tf-meta" style={{ display: "block" }}>{w.type}{w.contact ? " · already connected" : ""}</span></span>
          </button>
        ))}
      </div>
      {data && !data.workers.length ? <span className="tf-sub">No job workers yet. Add them in More → Job workers.</span> : null}
      <span className="tf-cap">Linking is recorded in the audit history.</span>
    </Sheet>
  );
}
