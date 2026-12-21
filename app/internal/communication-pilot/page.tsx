import { notFound } from "next/navigation";
import { Screen } from "@/components/threadflo/ui";
import { currentText } from "@/lib/communication-lab/intelligence";
import { describePolicy } from "@/lib/communication-pilot/policy";
import { pilotStore } from "@/lib/communication-pilot/db";
import { STATUS_LABEL } from "@/lib/communication-pilot/outreach";
import { loadAccountView, pilotEnabled, visibleAccounts } from "@/lib/communication-pilot/service";
import { formatPhone, maskPhone } from "@/lib/communications/phone";
import { getCurrentUser } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

/**
 * Communication pilot: a founder's own WhatsApp number, read-only.
 * Hidden (404) unless THREADFLO_COMMUNICATION_PILOT=1 and the signed-in user
 * is a viewer of at least one pilot account; each viewer sees only the
 * accounts that list them. Full numbers are shown to the account's owner only.
 */
export default async function Page() {
  if (!pilotEnabled()) notFound();
  const user = await getCurrentUser();
  const store = pilotStore();
  const accounts = visibleAccounts(await store.accounts(), user?.id);
  if (!user || !accounts.length) notFound();
  const now = new Date();
  const loaded = await Promise.all(accounts.map(async (account) => ({ account, data: await loadAccountView(store, account, now), log: await store.recentLog(account.id, 10) })));

  return (
    <Screen title="Communication pilot">
      <p><strong>Read-only.</strong> Threadflo reads the chats each account&apos;s policy allows and sends nothing. Statuses below are Threadflo&apos;s reading of a chat, not facts, and nothing here is shared with HQ.</p>
      {loaded.map(({ account, data, log }) => {
        const phone = (digits: string | null) => (account.ownerUserId === user.id ? formatPhone(digits) || "Number hidden" : maskPhone(digits));
        const ident = (id: string) => {
          const i = data.view.identities.find((x) => x.id === id);
          return i?.isBusiness ? "Us" : i ? `${i.displayName || "Contact"} · ${phone(i.phone)}` : "Unknown";
        };
        return (
          <section key={account.id}>
            <h2>{account.label}</h2>
            <p>
              {account.providerKind === "meta_cloud_api" ? "Meta (official, coexistence)" : "Periskope (linked device)"} · {account.state === "revoked" ? "revoked: no new messages are stored" : "active"} · stores {describePolicy(account.chatPolicy)} · history {data.history} · kept {account.retentionDays} days · {data.storedEvents} stored events
            </p>

            <h3>Outreach</h3>
            {data.outreach.length ? (
              <table>
                <thead><tr><th>Contact</th><th>Status</th><th>Why</th><th>Started by</th><th>Last from us</th><th>Last from them</th><th>Us / them</th><th>Last message</th></tr></thead>
                <tbody>{data.outreach.map((r) => (
                  <tr key={r.conversationId}>
                    <td>{r.contactName || "Contact"}<br /><small>{phone(r.contactPhone)}</small></td>
                    <td>{STATUS_LABEL[r.status]}</td>
                    <td>{r.reason}{r.historyComplete ? "" : <><br /><small>History incomplete: earlier messages may be missing</small></>}</td>
                    <td>{r.startedBy === "us" ? "Us" : "Them"}</td>
                    <td>{r.lastOutboundAt?.slice(0, 10) ?? "—"}</td>
                    <td>{r.lastInboundAt?.slice(0, 10) ?? "—"}</td>
                    <td>{r.outbound} / {r.inbound}</td>
                    <td>“{r.evidence.excerpt}”</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <p>No chats stored yet.</p>}

            <h3>Chats</h3>
            {data.view.conversations.map((c) => (
              <details key={c.id}>
                <summary>{c.kind === "group" ? "Group" : "Chat"}: {c.title || ident(c.participantIds.find((p) => !data.view.identities.find((i) => i.id === p)?.isBusiness) ?? "")}</summary>
                <ol>{data.engine.conversationMessages(data.view.accounts[0].merchantId, c.id).map((m) => (
                  <li key={m.id}>
                    <small>{m.sentAt.slice(0, 16).replace("T", " ")} · {ident(m.senderId)}{m.status ? ` · ${m.status}` : ""}{m.state !== "active" ? ` · ${m.state}` : ""}</small>
                    <div>{m.state === "deleted" ? <em>Deleted by sender</em> : currentText(m) || (m.body.type === "media" ? "[media, not downloaded]" : m.body.type === "unsupported" ? `[${m.body.providerType}]` : "")}</div>
                  </li>
                ))}</ol>
              </details>
            ))}

            <h3>Recent deliveries</h3>
            <table>
              <thead><tr><th>Received</th><th>Via</th><th>Stored</th><th>Already had</th><th>Chat not allowed</th><th>Group not allowed</th><th>Update for unknown message</th><th>Rejected</th></tr></thead>
              <tbody>{log.map((l, i) => <tr key={i}><td>{l.receivedAt.slice(0, 16).replace("T", " ")}</td><td>{l.via}</td><td>{l.kept}</td><td>{l.duplicate}</td><td>{l.skippedChat}</td><td>{l.skippedGroup}</td><td>{l.skippedUnknown}</td><td>{l.rejected}{l.detail ? ` — ${l.detail}` : ""}</td></tr>)}</tbody>
            </table>
          </section>
        );
      })}
    </Screen>
  );
}
