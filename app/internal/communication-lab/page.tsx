import { notFound } from "next/navigation";
import { Screen } from "@/components/threadflo/ui";
import { maskPhone } from "@/lib/communications/phone";
import { CAPABILITY_KEYS } from "@/lib/communication-lab/types";
import { conversationLabels, conversationNames, labEnabled, quotedMessage, runSyntheticLab } from "@/lib/communication-lab/lab";
import { requireOperatorUser } from "@/lib/observability/access";

export const dynamic = "force-dynamic";

/**
 * Founder-only Communication Lab. Synthetic data, rebuilt on every load, never
 * stored. Hidden (404) unless THREADFLO_COMMUNICATION_LAB=1 and the user is an
 * operator. Not linked from any merchant screen.
 */
export default async function Page() {
  if (!labEnabled() || !(await requireOperatorUser())) notFound();
  const lab = await runSyntheticLab();
  const { view } = lab;
  const name = (id: string) => {
    const i = view.identities.find((x) => x.id === id);
    return i ? `${i.displayName || "Unknown"} · ${maskPhone(i.phone)}` : "Unknown";
  };
  const labels = conversationLabels(view);
  const inConversation = conversationNames(view);
  const outcomes = view.rawEvents.reduce<Record<string, number>>((acc, e) => ({ ...acc, [e.outcome]: (acc[e.outcome] || 0) + 1 }), {});
  const kinds = Object.keys(lab.capabilities) as (keyof typeof lab.capabilities)[];

  return (
    <Screen title="Communication Lab">
      <p><strong>Synthetic data only.</strong> No WhatsApp account is connected. Nothing here is sent, stored or shown to merchants. Insights are proposals, not facts.</p>

      <h2>Accounts</h2>
      <table>
        <thead><tr><th>Number</th><th>Provider</th><th>State</th><th>History</th></tr></thead>
        <tbody>{view.accounts.map((a) => <tr key={a.id}><td>{a.label}</td><td>{a.providerKind}</td><td>{a.state} — {a.stateReason}{a.revocation.length ? ` (${a.revocation.map((r) => `${r.providerKind}: ${r.status}${r.detail ? `, ${r.detail}` : ""}`).join("; ")})` : ""}</td><td>{a.historyComplete ? "complete" : "incomplete"}{a.historyIssue ? ` — ${a.historyIssue.rejected} unreadable event(s) at checkpoint ${a.historyIssue.atCursor ?? "start"}; retry pending (${a.historyIssue.detail})` : ""}</td></tr>)}</tbody>
      </table>

      <h2>Provider capabilities</h2>
      <table>
        <thead><tr><th>Capability</th>{kinds.map((k) => <th key={k}>{k}</th>)}</tr></thead>
        <tbody>{CAPABILITY_KEYS.map((key) => <tr key={key}><td>{key}</td>{kinds.map((k) => <td key={k}>{lab.capabilities[k][key].support}{lab.capabilities[k][key].note ? ` — ${lab.capabilities[k][key].note}` : ""}</td>)}</tr>)}</tbody>
      </table>
      <p>{lab.cloudNotRepresentable} scenario events (group chats) cannot be expressed through the Cloud API profile and are not simulated.</p>

      <h2>Sync health</h2>
      <p>Raw events: {Object.entries(outcomes).map(([k, v]) => `${k} ${v}`).join(" · ")} · held for a missing message: {view.pending}</p>
      <p>Built in {lab.measured.ms} ms, heap +{lab.measured.heapDeltaKb} KB (this server, synthetic).</p>

      <h2>Conversations</h2>
      {view.conversations.map((c) => (
        <details key={c.id}>
          <summary>{labels.get(c.id)} — {c.participantIds.length} participants{c.gaps.length ? ` — ${c.gaps.length} gap(s) in sequence` : ""}{c.aliases.length ? ` — continued from ${c.providerKind} (${c.aliases.map((a) => a.basis).join("; ")})` : ""}{c.possibleSameAs.length ? ` — may be the same as ${c.possibleSameAs.length} earlier chat(s); unresolved` : ""}</summary>
          <ol>
            {lab.engine.conversationMessages(view.accounts[0].merchantId, c.id).map((m) => (
              <li key={m.id}>
                <small>{m.sentAt.slice(0, 16).replace("T", " ")} · {name(m.senderId)} · {m.direction}{m.status ? ` · ${m.status}` : ""}{m.state !== "active" ? ` · ${m.state}` : ""}</small>
                {(() => { const q = quotedMessage(lab.engine, m); return q ? <div><small>{q.state === "resolved" ? <>Replying to {name(q.senderId)}: “{q.excerpt}”</> : "Original message unavailable."}</small></div> : null; })()}
                <div>{m.state === "deleted" ? <em>Deleted by sender</em> : m.revisions.at(-1)?.text ?? (m.body.type === "text" ? m.body.text : m.body.type === "media" ? `[media] ${m.body.caption || ""}` : "[unsupported]")}</div>
                {m.attachmentIds.map((id) => { const a = view.attachments.find((x) => x.id === id)!; return <div key={id}><small>Attachment: {a.kind} {a.mimeType} — {a.status}{a.reason ? ` (${a.reason})` : ""}</small></div>; })}
              </li>
            ))}
          </ol>
        </details>
      ))}

      <h2>Suggested record links</h2>
      <ul>{lab.links.map((l) => <li key={l.id}>{name(l.identityId)} → {l.recordType} {l.recordId} · {l.status} · confidence {l.confidence} · {l.basis.join("; ")}</li>)}</ul>

      <h2>Insights (proposed, read-only)</h2>
      <table>
        <thead><tr><th>Domain</th><th>Conversation</th><th>Kind</th><th>Summary</th><th>Type</th><th>Evidence</th><th>Proposed action</th></tr></thead>
        <tbody>{lab.insights.map((i) => <tr key={i.id}><td>{i.domain}</td><td>{[...new Set(i.evidence.map((e) => inConversation.get(e.messageId) ?? "Unknown conversation"))].join("; ") || "—"}</td><td>{i.kind}</td><td>{i.summary}{i.basis ? <><br /><small>{i.basis}</small></> : null}</td><td>{i.epistemic} · {i.confidence.toFixed(2)}</td><td>{i.evidence.map((e) => `“${e.excerpt}”`).join(" ")}</td><td>{i.proposedAction ? `${i.proposedAction.description} (needs approval)` : "—"}</td></tr>)}</tbody>
      </table>

      <h2>Raw provider events</h2>
      <table>
        <thead><tr><th>Received</th><th>Via</th><th>Key</th><th>Outcome</th><th>Bytes</th></tr></thead>
        <tbody>{view.rawEvents.slice(0, 80).map((e) => <tr key={e.id}><td>{e.receivedAt.slice(11, 19)}</td><td>{e.via}</td><td>{e.providerEventKey || "—"}</td><td>{e.outcome} {e.detail}</td><td>{e.payloadBytes}</td></tr>)}</tbody>
      </table>
    </Screen>
  );
}
