"use client";
import { useCallback, useEffect, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import type { BillSetup } from "@/lib/communications/bill-inbox";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import { DisconnectSheet, Heading, Notice, RecordRow, day } from "./parts";

type Link = { code: string; number: string; href: string };
/** Forward bills on WhatsApp. Proposed screen, not yet approved: shown only when the Threadflo number is set up. */
export function ForwardBills() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId;
  const [setup, setSetup] = useState<BillSetup | null>(null), [link, setLink] = useState<Link | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [remove, setRemove] = useState("");
  const call = useCallback(async (body?: unknown) => {
    const response = await fetch("/api/bill-inbox", body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" }), json = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(json.error || "Something went wrong. Try again.");
    return json;
  }, []);
  const load = useCallback(() => call().then((s) => { setSetup(s); setError(""); }, (e) => setError(e.message)), [call]);
  // Coming back from WhatsApp shows the phone that was just linked.
  useEffect(() => { void load(); const again = () => { if (!document.hidden) void load(); }; document.addEventListener("visibilitychange", again); return () => document.removeEventListener("visibilitychange", again); }, [load]);
  const act = async (work: () => Promise<void>) => { setBusy(true); setError(""); try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const start = () => act(async () => setLink(await call({ entity })));
  return (
    <MoreSurface title="Forward bills" back="/more/integrations" operationalHeader className="cx-screen" footer={!setup ? null : link
      ? <a className="tf-button tf-action-primary tf-primary" href={link.href} target="_blank" rel="noreferrer">Open WhatsApp</a>
      : <Button variant="primary" loading={busy} disabled={!entity || busy} onClick={start}>{setup.phones.length ? "Link another phone" : "Link my phone"}</Button>}>
      {error ? <Notice tone="error" title="Forward bills">{error}</Notice> : null}
      {!setup && !error ? <p className="cx-status" role="status">Checking your phones…</p> : null}
      {setup ? <>
        <Notice title="A bill becomes a draft purchase">Forward a supplier’s bill to Threadflo on WhatsApp, as a photo or PDF, one bill at a time. You check the draft before anything is recorded.</Notice>
        {link ? <Notice tone="attention" title={`Send the code ${link.code}`}>Open WhatsApp and press send. The code links the phone you send it from. It works once, for 30 minutes. Then save {link.number} as “Threadflo bills”.</Notice> : null}
        {setup.phones.length ? <section aria-label="Your phones"><Heading>Your phones</Heading>
          {setup.phones.map((p) => <RecordRow key={p.id} title={`Phone ending ${p.ends}`} detail={`Linked ${day(p.linkedAt)}`} value="Remove" onClick={() => setRemove(p.id)} />)}</section> : null}
        <section aria-label="What Threadflo reads"><Heading>What Threadflo reads</Heading><p className="cx-status">Only what you send to this number. It is Threadflo’s own number, so your WhatsApp is not linked to anything and your other chats are never seen.</p></section>
      </> : null}
      {remove ? <DisconnectSheet name="this phone" busy={busy} onClose={() => setRemove("")} onConfirm={() => act(async () => { setSetup(await call({ remove })); setRemove(""); })}>Bills sent from it stop becoming drafts. Drafts already made stay in Purchase.</DisconnectSheet> : null}
    </MoreSurface>
  );
}
