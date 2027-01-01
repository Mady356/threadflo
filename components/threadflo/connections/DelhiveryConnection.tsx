"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button } from "../ui";
import { ConnectField, DisconnectSheet, Heading, NavRow, Notice, RecordRow, Value, day, when } from "./parts";
import { TellsRow } from "../agents/slots";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";

type Connection = {
  accountId: string; connectedAt: string; connectedByYou: boolean; lastReadAt: string | null; lastError: string | null; needsToken: boolean;
  lastRead: { waybill?: string; shipmentStatus?: string | null } | null;
};
type Status = { configured: boolean; connection?: Connection | null };
type Message = { tone: "success" | "error"; title: string; text: string };
const HOME = "/more/integrations/delhivery";
/** step: [number shown, Figma frame]. The step is in the address so the phone's own Back button moves one step. */
const STEPS = {
  account: [1, "3056:500"], other: [1, "3056:894"], copy: [2, "3056:589"], hidden: [2, "3056:945"], paste: [3, "3056:651"], waybill: [4, "3056:702"],
} as const;
type Step = keyof typeof STEPS;
const isStep = (value: string | null): value is Step => value !== null && Object.hasOwn(STEPS, value);

/** Connect Delhivery, Figma section 3056:367 (approved 23 Dec 2026). The token lives only in this component until it is checked. */
export function DelhiveryConnection() {
  const requested = useSearchParams().get("step");
  // Where Threadflo tells the shop about its parcels, those go with the connection (disconnectDelhivery).
  const parcels = Boolean(useWorkspaceBootstrap().data?.agents?.lists?.includes("delhivery"));
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState("");
  const [token, setToken] = useState("");
  const [waybill, setWaybill] = useState("");
  const [tokenError, setTokenError] = useState("");
  const [waybillError, setWaybillError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const load = useCallback(async () => {
    setLoadError("");
    try {
      const response = await fetch("/api/integrations/delhivery/status", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(body.error || "Delhivery could not be checked.");
      setStatus(body as Status);
    } catch (cause) { setLoadError(cause instanceof Error ? cause.message : "Delhivery could not be checked."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const connection = status?.connection;
  // A reload loses the pasted token, so the last step falls back to pasting it again.
  const step: Step | null = isStep(requested) ? (requested === "waybill" && !token ? "paste" : requested) : connection ? null : "account";
  useEffect(() => { document.querySelector(".cx-screen > .more-body")?.scrollTo({ top: 0 }); }, [step]);
  const go = (next: Step | null, replace = false) => {
    setMessage(null);
    window.history[replace ? "replaceState" : "pushState"](null, "", next ? `${HOME}?step=${next}` : HOME);
  };

  const post = async (path: string, body?: unknown) => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(`/api/integrations/delhivery/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const result = await response.json().catch(() => ({}));
      return { ok: response.ok, code: result.code as string | undefined, error: (result.error as string | undefined) || "Try again." };
    } catch { return { ok: false, code: undefined, error: "Check your internet connection and try again." }; }
    finally { setBusy(false); }
  };
  const connect = async () => {
    setTokenError(""); setWaybillError("");
    const result = await post("connect", { token, waybill });
    if (result.ok) { setToken(""); setWaybill(""); await load(); go(null, true); return; }
    if (result.code === "reauthorise" || result.code === "token_invalid") { setTokenError(result.error); go("paste", true); }
    else if (result.code === "waybill_not_found" || result.code === "waybill_invalid") { setWaybillError(result.error); go("waybill", true); }
    else setMessage({ tone: "error", title: "Delhivery was not connected", text: `${result.error} Nothing was saved.` });
  };
  const read = async () => {
    const result = await post("read");
    await load();
    setMessage(result.ok ? { tone: "success", title: "Read just now", text: "Threadflo can read from Delhivery." } : result.code ? null : { tone: "error", title: "Delhivery could not be read", text: result.error });
  };

  const surface = (node: string | undefined, footer: React.ReactNode, children: React.ReactNode, onBack?: () => void) => (
    <MoreSurface title="Delhivery" context={step ? `Step ${STEPS[step][0]} of 4` : undefined} back="/more/integrations" onBack={onBack} node={node} operationalHeader className="cx-screen" footer={footer}>
      {message ? <Notice tone={message.tone} title={message.title}>{message.text}</Notice> : null}
      {children}
      {confirm ? (
        <DisconnectSheet name="Delhivery" busy={busy} onClose={() => setConfirm(false)} onConfirm={async () => {
          const result = await post("disconnect");
          await load();
          if (!result.ok) setMessage({ tone: "error", title: "Delhivery is still connected", text: result.error });
          setConfirm(false);
        }}>Threadflo deletes its copy of the token and stops reading. {parcels ? "The parcels it read from Delhivery are removed from Threadflo." : "What was already read stays in Threadflo."} The token still works in Delhivery until someone requests a new one.</DisconnectSheet>
      ) : null}
    </MoreSurface>
  );
  if (loadError) return surface(undefined, null, <><Notice tone="error" title="Delhivery could not be checked">{loadError}</Notice><Button onClick={() => void load()}>Retry</Button></>);
  if (!status) return surface(undefined, null, <p className="cx-status" role="status">Checking Delhivery…</p>);

  if (!step && connection) {
    const disconnect = <Button variant="danger" onClick={() => setConfirm(true)}>Disconnect</Button>;
    if (connection.needsToken)
      return surface("3056:1134", <Button variant="primary" onClick={() => { setWaybill(connection.lastRead?.waybill ?? ""); go("paste"); }}>Paste the new token</Button>, <>
        <Notice tone="error" title="Delhivery needs a new token">Delhivery no longer accepts the saved one. This can happen when someone requests a new token. What was already read is kept.</Notice>
        <Value label="Account" value={connection.accountId} />
        <Value label="Last read" value={when(connection.lastReadAt)} />
        <Heading>Manage</Heading>
        {disconnect}
      </>);
    return surface("3056:826", null, <>
      {connection.lastError
        ? <Notice tone="error" title="Delhivery could not be read">{connection.lastError}</Notice>
        : <Notice tone="success" title="Connected">Threadflo only reads tracking. Last read {when(connection.lastReadAt)}.</Notice>}
      <Value label="Account" value={connection.accountId} />
      <Value label="Waybill checked" value={connection.lastRead?.waybill || "None"} />
      <Value label="Shipment status" value={connection.lastRead?.shipmentStatus || "Not given"} />
      <Value label="Connected by" value={`${connection.connectedByYou ? "You" : "Owner or admin"} · ${day(connection.connectedAt)}`} />
      <TellsRow connection="delhivery" heading />
      <Heading>Manage</Heading>
      <Button loading={busy} onClick={() => void read()}>Read again now</Button>
      {disconnect}
    </>);
  }

  const copied = <Button variant="primary" onClick={() => go("paste")}>I have copied it</Button>;
  if (step === "other")
    return surface("3056:894", <ActionLink href="/more/integrations">Back to connections</ActionLink>, <>
      <Notice tone="attention" title="Connect the app you book in">A Delhivery token only covers shipments booked in its own account. Shipments you book in another app belong to that app’s account.</Notice>
      <Heading>Your options</Heading>
      <RecordRow title="Shiprocket" detail="Shipment count and latest status" value="Connect" href="/more/integrations/shiprocket" />
      <RecordRow title="I also use Delhivery One" detail="Track one waybill from that account" value="Continue" onClick={() => go("copy")} />
    </>, () => go("account", true));
  if (step === "copy")
    return surface("3056:589", copied, <>
      <Heading>In Delhivery One</Heading>
      <RecordRow title="1 · Sign in" detail="Opens in your browser" value="Open" href="https://one.delhivery.com" />
      <RecordRow title="2 · Open Settings, then API Setup" detail="From the main menu" chevron={false} />
      <RecordRow title="3 · Copy the API token" detail="Copy all of it" chevron={false} />
      <Notice tone="attention" title="Do not request a new token">A new token stops the old one at once. Any other app that uses it, such as Shiprocket, would stop working.</Notice>
      <NavRow title="I cannot see the token" onClick={() => go("hidden")} />
    </>, () => go("account", true));
  if (step === "hidden")
    return surface("3056:945", copied, <>
      <Notice tone="attention" title="If another app uses the token">Ask whoever set up that app for the saved token. If nobody has it, you will need a new one. Put it in that app too, straight after you request it.</Notice>
      <Notice title="If no other app uses it">In API Setup, press Request Live API Token and copy it straight away. Delhivery shows it for 5 minutes, then hides it.</Notice>
    </>, () => go("copy", true));
  if (step === "paste")
    return surface(tokenError ? "3056:1008" : "3056:651", <Button variant="primary" loading={busy} disabled={!token.trim()} onClick={() => (tokenError && waybill.trim() ? void connect() : go("waybill"))}>{tokenError ? "Check again" : "Continue"}</Button>, <>
      <ConnectField label="API token" error={tokenError}>
        <input type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </ConnectField>
      {tokenError
        ? <Notice tone="error" title="Copy the token again">Make sure you copy all of it. If someone has requested a new token, the old one no longer works.</Notice>
        : <Notice title="Keep this token private">It could also be used to book shipments. Threadflo stores it encrypted and only uses it to read tracking. Never send it in a chat or email.</Notice>}
      <NavRow title="Show me where to find it" onClick={() => go("copy")} />
    </>, () => go(connection ? null : "copy", true));
  if (step === "waybill")
    return surface(busy ? "3056:753" : waybillError ? "3056:1071" : "3056:702", <Button variant="primary" loading={busy} disabled={!waybill.trim()} onClick={() => void connect()}>{busy ? "Checking…" : waybillError ? "Check again" : "Check and connect"}</Button>, <>
      <ConnectField label="Waybill number" error={waybillError}>
        <input value={waybill} onChange={(event) => setWaybill(event.target.value)} inputMode="numeric" autoComplete="off" readOnly={busy} />
      </ConnectField>
      {busy ? <Notice title="Checking with Delhivery">This can take a few seconds. Nothing is saved until it works.</Notice>
        : waybillError ? <>
          <Notice tone="error" title="Try another waybill">Check the number, or use another shipment booked in the same Delhivery One account.</Notice>
          <NavRow title="I book in another app" onClick={() => go("other")} />
        </> : <Notice title="Use one of your own shipments">In Delhivery One, open any recent shipment and copy its waybill. Threadflo looks up this one shipment to check the token.</Notice>}
    </>, busy ? () => {} : () => go("paste", true));

  return surface("3056:500", <Button variant="primary" disabled={!status.configured} onClick={() => go("copy")}>Continue</Button>, <>
    {status.configured ? null : <Notice tone="attention" title="Not available yet">Delhivery is not switched on in Threadflo yet. Nothing is connected from this screen.</Notice>}
    <Heading>Where do you book shipments?</Heading>
    <RecordRow title="In Delhivery One" detail="My shop has its own account" value="Selected" chevron={false} selected />
    <RecordRow title="In another app" detail="Such as Shiprocket" onClick={() => go("other")} />
    <Heading>Keep these ready</Heading>
    <Value label="Delhivery One" value="Login that opens Settings" />
    <Value label="Recent waybill" value="From a shipment you booked" />
    <Notice title="No shipment is changed">Threadflo reads tracking for one waybill you give it. It never books, changes or cancels a shipment.</Notice>
  </>, connection ? () => go(null, true) : undefined);
}
