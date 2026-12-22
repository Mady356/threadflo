import { notFound, redirect } from "next/navigation";
import { Screen } from "@/components/threadflo/ui";
import { currentText } from "@/lib/communication-lab/intelligence";
import { describePolicy } from "@/lib/communication-pilot/policy";
import { pilotStore } from "@/lib/communication-pilot/db";
import { STATUS_LABEL } from "@/lib/communication-pilot/outreach";
import { createConnectorKey } from "@/lib/communication-pilot/connector";
import { canManage, connectorProblem, loadAccountView, pilotEnabled, trackNumber, untrackNumber, visibleAccounts } from "@/lib/communication-pilot/service";
import { formatPhone, maskPhone } from "@/lib/communications/phone";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { ConnectorKey } from "./connector-key";

export const dynamic = "force-dynamic";

/**
 * Communication pilot: a founder's own WhatsApp number, read-only.
 * Hidden (404) unless THREADFLO_HQ_WHATSAPP=1 and the signed-in user
 * is a viewer of at least one pilot account; each viewer sees only the
 * accounts that list them. Full numbers are shown to the account's owner only.
 */
/** A signed-in founder on the hosted HQ, with WhatsApp switched on. Everyone else gets 404. */
async function founder() {
  if (!pilotEnabled() || !hostedHqConfig()) notFound();
  return requireEngineeringFounder();
}

/** The account, if the signed-in founder owns it. Every action re-checks this on the server. */
async function ownedAccount(form: FormData) {
  const user = await founder();
  const account = (await pilotStore().accounts()).find((a) => a.id === String(form.get("account") ?? ""));
  if (!user || !account || !canManage(account, user.id)) notFound();
  return account;
}

const back = (notice: string): never => redirect(`/internal/communication-pilot?notice=${encodeURIComponent(notice.slice(0, 200))}`);

async function track(form: FormData) {
  "use server";
  const account = await ownedAccount(form);
  let notice: string;
  try {
    const r = await trackNumber(pilotStore(), account, String(form.get("number") ?? ""), undefined, String(form.get("name") ?? ""));
    notice = `Now tracking ${formatPhone(r.phone)}.${r.history ? ` ${r.history.kept} past message(s) read${r.history.complete ? "" : " (more remain; try again later)"}.` : ""}`;
  } catch (error) {
    notice = (error as Error).message;
  }
  back(notice);
}

async function untrack(form: FormData) {
  "use server";
  const account = await ownedAccount(form);
  let notice: string;
  try {
    const removed = await untrackNumber(pilotStore(), account, String(form.get("number") ?? ""));
    notice = `Stopped tracking. ${removed} stored item(s) from that chat deleted.`;
  } catch (error) {
    notice = (error as Error).message;
  }
  back(notice);
}

async function createKey(account: string) {
  "use server";
  const form = new FormData();
  form.set("account", String(account));
  return createConnectorKey(pilotStore(), await ownedAccount(form));
}

const PROVIDER = { meta_cloud_api: "Meta (official, coexistence)", periskope: "Periskope (linked device)", linked_device: "Your Mac (linked device)" };

export default async function Page({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const user = await founder();
  const notice = (await searchParams).notice;
  const store = pilotStore();
  const accounts = visibleAccounts(await store.accounts(), user?.id);
  if (!user || !accounts.length) notFound();
  const now = new Date();
  const loaded = await Promise.all(accounts.map(async (account) => ({ account, data: await loadAccountView(store, account, now), log: await store.recentLog(account.id, 10) })));

  return (
    <Screen title="Communication pilot">
      {notice ? <p role="status"><strong>{notice}</strong></p> : null}
      <p><strong>Read-only.</strong> Threadflo reads the chats each account&apos;s policy allows and sends nothing. Statuses below are Threadflo&apos;s reading of a chat, not facts, and only who needs a reply or a follow-up is shown on Today.</p>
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
              {PROVIDER[account.providerKind]} · {account.state === "revoked" ? "revoked: no new messages are stored" : "active"} · stores {describePolicy(account.chatPolicy)} · history {data.history} · kept {account.retentionDays} days · {data.storedEvents} stored events
            </p>

            {account.connector ? (
              <>
                <h3>Mac connector</h3>
                <p>{connectorProblem(account, now) ?? (!account.connector.hasKey ? "Not set up yet." : !account.connector.state ? "Waiting for the Mac." : account.connector.state === "connected" ? "Connected." : "Connecting.")}
                  {account.connector.seenAt ? <small> Last heard from {account.connector.seenAt.slice(0, 16).replace("T", " ")} UTC.</small> : null}</p>
                {canManage(account, user.id) ? <ConnectorKey account={account.id} hasKey={account.connector.hasKey} create={createKey} /> : null}
              </>
            ) : null}

            {canManage(account, user.id) && account.chatPolicy.mode === "allowlist" ? (
              <>
                <h3>Tracked contacts</h3>
                <p>Only these chats are read. Other chats on this number, including personal ones, are dropped before anything is stored.{account.connector ? " Past messages arrive only when the phone is linked, so add contacts first." : ""}</p>
                <form action={track}>
                  <input type="hidden" name="account" value={account.id} />
                  <label>WhatsApp number <input name="number" inputMode="tel" placeholder="+91 98765 43210" required /></label>{" "}
                  <label>Name (optional) <input name="name" maxLength={60} placeholder="Anita" /></label>{" "}
                  <button type="submit" className="tf-button tf-primary">Track</button>
                </form>
                <ul>{account.chatPolicy.numbers.map((n) => (
                  <li key={n}>
                    <form action={untrack}>
                      {account.chatPolicy.names?.[n] ? `${account.chatPolicy.names[n]} · ` : ""}{formatPhone(n)}{" "}
                      <input type="hidden" name="account" value={account.id} />
                      <input type="hidden" name="number" value={`+${n}`} />
                      <button type="submit" className="tf-button">Stop tracking and delete</button>
                    </form>
                  </li>
                ))}</ul>
              </>
            ) : null}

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
