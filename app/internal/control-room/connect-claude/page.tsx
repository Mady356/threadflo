import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { chatHost } from "@/lib/living-map/hq-chat-http";
import { chatRequestFields, chatClientStored, chatClientUnstoredText, chatStored, chatUnstoredText, readChatRequest } from "@/lib/living-map/hq-chat-oauth";
import { chatCan, chatCannot, chatName, chatRuns } from "@/lib/living-map/hq-chat-view";
import { founderLabels } from "@/lib/living-map/hq-logistics";
import { founderLabelFor } from "@/lib/living-map/hq-todos-view";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { hqChatClients, hqChatConsentPath, hqChatDecidePath } from "@/lib/observability/hosted-hq-chat-config";
import styles from "./connect.module.css";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata: Metadata = { title: "Connect a chat to HQ | Threadflo", robots: { index: false, follow: false } };

const Message = ({ children }: { children: string }) => <main className={styles.page}>
  <div className={styles.card}><h1>Connect a chat to HQ</h1><p role="status">{children}</p></div>
</main>;

/**
 * What a founder agrees to before a Claude chat can reach HQ. Reached only from Claude, with a founder's own HQ sign-in.
 * Allow and Cancel are a plain form to HQ's own address, which reads the request again. The middleware forbids framing.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const config = chatHost({ headers: await headers() });
  if (!config) notFound();
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) for (const item of [value ?? []].flat()) query.append(name, item);
  const founder = await requireEngineeringFounder();
  // Signed in, but not as a founder with two-factor: the sign-in page asks for what is missing and comes back here.
  if (!founder) redirect("/login?" + new URLSearchParams({ next: hqChatConsentPath + "?" + query }));
  const read = readChatRequest(query, config);
  if (!read.ok) { if (read.url) redirect(read.url); return <Message>{read.reason}</Message>; }
  let ready = false, known = false, down = false;
  try { ready = await chatStored(hostedDatabase()); known = ready && await chatClientStored(hostedDatabase(), read.request.client); } catch { down = true; }
  if (!ready) return <Message>{down ? "HQ can’t reach its database right now. Close this page and try again in a moment." : chatUnstoredText}</Message>;
  if (!known) return <Message>{chatClientUnstoredText(read.request.client)}</Message>;
  const { client, redirectUri } = read.request;
  const label = founderLabelFor(founderLabels(), founder);
  return <main className={styles.page}>
    <form action={hqChatDecidePath} method="post" className={styles.card}>
      <h1>Connect {hqChatClients[client].name} to HQ</h1>
      <p><strong>{hqChatClients[client].name}</strong> ({hqChatClients[client].site}) asks to use HQ as {label ? <strong>{chatName(label)}</strong> : "you"}. After you allow it, it returns to <strong>{new URL(redirectUri).host}</strong>.</p>
      {client === "claude-code" && <p role="note" className={styles.warn}>Claude Code runs on your own computer. Allow this only if you started it there a moment ago.</p>}
      {client === "gemini" && <p role="note" className={styles.warn}>Allow this only if you are adding {config.host} in Gemini right now. If you were adding another app there, press Cancel.</p>}
      <h2>A chat can</h2>
      <ul>{chatCan.map(line => <li key={line}>{line}</li>)}</ul>
      <h2>With “queue and approve” it can also</h2>
      <ul>{chatRuns.map(line => <li key={line}>{line}</li>)}</ul>
      <h2>A chat can never</h2>
      <ul>{chatCannot.map(line => <li key={line}>{line}</li>)}</ul>
      <p className={styles.note}>What it reads becomes part of that chat. You can end the connection at any time in HQ: Connections → Connected chats → Revoke.</p>
      {chatRequestFields.flatMap(name => query.getAll(name).map(value => <input key={name} type="hidden" name={name} value={value} />))}
      <div className={styles.actions}>
        <button type="submit" name="decision" value="allow_run">Allow, with queue and approve</button>
        <button type="submit" name="decision" value="allow">Allow drafts and reading only</button>
        <button type="submit" name="decision" value="deny">Cancel</button>
      </div>
    </form>
  </main>;
}
