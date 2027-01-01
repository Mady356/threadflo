"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import { ConnectField, DisconnectSheet, Heading, NavRow, Notice, RecordRow, Value, day, when } from "./parts";
import { TellsRow } from "../agents/slots";
import { KeepSignedIn, ParcelNews, type Reading } from "./ShiprocketReading";

type Connection = {
  accountId: string; accountName: string | null; connectedAt: string; connectedByYou: boolean; lastReadAt: string | null; lastError: string | null;
  lastRead: { shipments?: number | null; latestStatus?: string | null } | null; needsSignIn: boolean; signInBy: string | null; keptSignedIn?: boolean;
};
type Status = { configured: boolean; connection?: Connection | null; reading?: Reading };
type Message = { tone: "success" | "error"; title: string; text: string };
const HOME = "/more/integrations/shiprocket";
/** step: [number shown, Figma frame]. The step is in the address so the phone's own Back button moves one step. */
const STEPS = { start: [1, "3058:829"], settings: [2, "3058:907"], form: [3, "3058:984"], lost: [3, "3058:1220"], login: [4, "3058:1038"] } as const;
type Step = keyof typeof STEPS;
const isStep = (value: string | null): value is Step => value !== null && Object.hasOwn(STEPS, value);

/** Connect Shiprocket, Figma section 3058:700. The password lives only in this component until it is used. */
export function ShiprocketConnection() {
  const requested = useSearchParams().get("step");
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [keep, setKeep] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [loginError, setLoginError] = useState("");
  const [notAllowed, setNotAllowed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const load = useCallback(async () => {
    setLoadError("");
    try {
      const response = await fetch("/api/integrations/shiprocket/status", { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as Status & { error?: string };
      if (!response.ok) throw Error(body.error || "Shiprocket could not be checked.");
      setStatus(body);
      setEmail((current) => current || body.connection?.accountName || "");
    } catch (cause) { setLoadError(cause instanceof Error ? cause.message : "Shiprocket could not be checked."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const connection = status?.connection, reading = status?.reading;
  const step: Step | null = isStep(requested) ? requested : connection ? null : "start";
  useEffect(() => { document.querySelector(".cx-screen > .more-body")?.scrollTo({ top: 0 }); }, [step]);
  const go = (next: Step | null, replace = false) => {
    setMessage(null); setNotAllowed(false);
    window.history[replace ? "replaceState" : "pushState"](null, "", next ? `${HOME}?step=${next}` : HOME);
  };

  const post = async (path: string, body?: unknown, method = "POST") => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(`/api/integrations/shiprocket/${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const result = await response.json().catch(() => ({}));
      return { ok: response.ok, code: result.code as string | undefined, error: (result.error as string | undefined) || "Try again." };
    } catch { return { ok: false, code: undefined, error: "Check your internet connection and try again." }; }
    finally { setBusy(false); }
  };
  const connect = async () => {
    setEmailError(""); setLoginError("");
    const result = await post("connect", reading ? { email, password, keep } : { email, password });
    setNotAllowed(result.code === "shipments_not_allowed");
    if (result.ok) { setPassword(""); setKeep(false); await load(); go(null, true); }
    else if (result.code === "email_invalid") setEmailError(result.error);
    else if (result.code === "login_refused") setLoginError(result.error);
    else if (result.code !== "shipments_not_allowed") setMessage({ tone: "error", title: "Shiprocket was not connected", text: `${result.error} Nothing was saved.` });
  };
  const read = async () => {
    const result = await post("read");
    await load();
    setMessage(result.ok ? { tone: "success", title: "Read just now", text: "Threadflo can read from Shiprocket." }
      : result.code ? null : { tone: "error", title: "Shiprocket could not be read", text: result.error });
  };

  /** Only ever off from here: to turn it on Threadflo needs the password, so that is part of signing in. */
  const forget = async () => {
    const result = await post("keep", undefined, "DELETE");
    await load();
    setMessage(result.ok ? { tone: "success", title: "The password is deleted", text: "Shiprocket will ask you to sign in again when this sign-in ends." } : { tone: "error", title: "The password is still kept", text: result.error });
  };

  const surface = (node: string | undefined, footer: React.ReactNode, children: React.ReactNode, onBack?: () => void) => (
    <MoreSurface title="Shiprocket" context={step ? `Step ${STEPS[step][0]} of 4` : undefined} back="/more/integrations" onBack={onBack} node={node} operationalHeader className="cx-screen" footer={footer}>
      {message ? <Notice tone={message.tone} title={message.title}>{message.text}</Notice> : null}
      {children}
      {confirm ? (
        <DisconnectSheet name="Shiprocket" busy={busy} onClose={() => setConfirm(false)} onConfirm={async () => {
          const result = await post("disconnect");
          if (result.ok) { setEmail(""); setPassword(""); setKeep(false); }
          await load();
          if (!result.ok) setMessage({ tone: "error", title: "Shiprocket is still connected", text: result.error });
          setConfirm(false);
        }}>{reading ? "Threadflo signs out, stops reading, and deletes what it read from Shiprocket: parcels, costs, payouts and the wallet." : "Threadflo signs out and stops reading. What was already read stays in Threadflo."} To finish, remove the Threadflo API user in Shiprocket.</DisconnectSheet>
      ) : null}
    </MoreSurface>
  );
  if (loadError) return surface(undefined, null, <><Notice tone="error" title="Shiprocket could not be checked">{loadError}</Notice><Button onClick={() => void load()}>Retry</Button></>);
  if (!status) return surface(undefined, null, <p className="cx-status" role="status">Checking Shiprocket…</p>);

  const fields = <>
    <ConnectField label="API user email" error={emailError}>
      <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} readOnly={busy} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
    </ConnectField>
    <ConnectField label="API user password" error={loginError}>
      <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} readOnly={busy} autoComplete="new-password" />
    </ConnectField>
  </>;
  const tick = reading ? <KeepSignedIn checked={keep} busy={busy} onChange={setKeep} /> : null;
  const ready = Boolean(email.trim() && password);
  const wrong = <Notice tone="error" title="Check both details">Use the API user’s email and password, not your own Shiprocket login.</Notice>;
  const find = <NavRow title="I cannot find the password" onClick={() => go("lost")} />;
  const allow = <>
    <Notice tone="error" title="Turn on Shipments">The sign-in works, but this API user cannot see shipments. In Shiprocket, open Settings, then API, and allow Shipments under Modules to Access.</Notice>
    <NavRow title="Show me the form choices" onClick={() => go("form")} />
  </>;

  if (!step && connection) {
    const disconnect = <Button variant="danger" onClick={() => setConfirm(true)}>Disconnect</Button>;
    if (connection.needsSignIn)
      return surface("3058:1415", <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void connect()}>{busy ? "Checking…" : "Sign in again"}</Button>, notAllowed ? allow : <>
        <Notice tone="attention" title="Sign in to Shiprocket again">Shiprocket ends each sign-in after 10 days. What was already read is kept.</Notice>
        {fields}
        {loginError ? wrong : null}
        {tick}
        {find}
        <Heading>Manage</Heading>
        {disconnect}
      </>);
    const total = connection.lastRead?.shipments;
    return surface("3058:1170", null, <>
      {connection.lastError
        ? <Notice tone="error" title="Shiprocket could not be read">{connection.lastError}</Notice>
        : <Notice tone="success" title="Connected">{reading ? "Threadflo only reads. It never books, changes or cancels a shipment." : "Threadflo only reads shipments."} Last read {when(connection.lastReadAt)}.</Notice>}
      <Value label="Company ID" value={connection.accountId} />
      <Value label="Shipments found" value={typeof total === "number" ? total.toLocaleString("en-IN") : "Not given"} />
      <Value label="Latest status" value={connection.lastRead?.latestStatus || (total === 0 ? "No shipments yet" : "Not given")} />
      {connection.keptSignedIn ? null : <Value label="Sign in again by" value={day(connection.signInBy)} />}
      <Value label="Connected by" value={`${connection.connectedByYou ? "You" : "Owner or admin"} · ${day(connection.connectedAt)}`} />
      {connection.keptSignedIn ? <KeepSignedIn checked busy={busy} onChange={() => void forget()} /> : null}
      <TellsRow connection="shiprocket" heading />
      {reading ? <ParcelNews reading={reading} onMade={load} /> : null}
      <Heading>Manage</Heading>
      <Button loading={busy} onClick={() => void read()}>Read again now</Button>
      {disconnect}
    </>);
  }

  if (step === "settings")
    return surface("3058:907", <Button variant="primary" onClick={() => go("form")}>The form is open</Button>, <>
      <Heading>In Shiprocket</Heading>
      <RecordRow title="1 · Sign in" detail="Opens in your browser" value="Open" href="https://app.shiprocket.in" />
      <RecordRow title="2 · Open Settings, then API" detail="From the left menu" chevron={false} />
      <RecordRow title="3 · Press Add New API User" detail="Then Create API User" chevron={false} />
      <Notice title="Why a separate user">Your own login stays private, and you can remove this user at any time without affecting your account.</Notice>
    </>, () => go("start", true));
  const have = <Button variant="primary" onClick={() => go(connection ? null : "login")}>I have the password</Button>;
  if (step === "form")
    return surface("3058:984", have, <>
      <Heading>Choose these in the form</Heading>
      <Value label="Email" value="Your second email" />
      <Value label="Modules to Access" value={reading ? "Shipments and Orders" : "Shipments"} />
      <Value label="Buyer’s Details Access" value="Not Allowed" />
      <Notice tone="attention" title="Save the password straight away">Press Create User, then copy the password. Shiprocket may show it only once, or email it to your registered address.</Notice>
      {find}
    </>, () => go("settings", true));
  if (step === "lost")
    return surface("3058:1220", have, <>
      <Notice title="Check your email">Shiprocket may send it to the address registered on your Shiprocket account, not to the API user’s email.</Notice>
      <Notice title="Or create another API user">If the password is gone, create a new API user for Threadflo. Do not change one that another app already uses.</Notice>
    </>, () => go(connection ? null : "form", true));
  if (step === "login")
    return surface(busy ? "3058:1092" : notAllowed ? "3058:1345" : loginError ? "3058:1286" : "3058:1038", <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void connect()}>{busy ? "Checking…" : loginError || notAllowed ? "Check again" : "Check and connect"}</Button>,
      notAllowed && !busy ? allow : <>
        {fields}
        {busy ? <Notice title="Checking with Shiprocket">This can take a few seconds. Nothing is saved until it works.</Notice>
          : loginError ? <>{wrong}{find}</>
            : reading ? <Notice title="Use the new API user">Not your own Shiprocket login. Threadflo uses this password once, unless you tick the box below.</Notice>
              : <Notice title="Use the new API user">Not your own Shiprocket login. Threadflo uses this password once and does not keep it. Shiprocket will ask you to sign in again after 10 days.</Notice>}
        {tick}
      </>, busy ? () => {} : () => go("form", true));

  return surface("3058:829", <Button variant="primary" disabled={!status.configured} onClick={() => go("settings")}>Continue</Button>, <>
    {status.configured ? null : <Notice tone="attention" title="Not available yet">Shiprocket is not switched on in Threadflo yet. Nothing is connected from this screen.</Notice>}
    <Notice title="No shipment is changed">Threadflo only reads shipments. It never books, changes or cancels one.</Notice>
    <Heading>Keep these ready</Heading>
    <Value label="Shiprocket" value="Login that opens Settings" />
    <Value label="A second email" value="Not your Shiprocket login" />
    <Heading>Threadflo will read</Heading>
    <Value label="Shipments" value="Number and latest status" />
    {reading ? <Value label="Orders" value="Where each parcel is, and what it cost" /> : null}
  </>, connection ? () => go(null, true) : undefined);
}
