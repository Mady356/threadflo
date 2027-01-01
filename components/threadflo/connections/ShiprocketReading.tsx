"use client";
import { useState } from "react";
import { Button } from "../ui";
import { Heading, Notice, RecordRow, Value, when } from "./parts";

/** What the Shiprocket screen knows only where Threadflo released something that reads parcels. Missing otherwise, and then none of this shows. */
export type Reading = { on: boolean; news: { address: string; madeAt: string; lastNewsAt: string | null } | null };

/** Figma 3276:6401. Unticked until the owner ticks it. */
export function KeepSignedIn({ checked, busy, onChange }: { checked: boolean; busy: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="cx-tick">
      <input type="checkbox" checked={checked} disabled={busy} onChange={(event) => onChange(event.target.checked)} />
      <span><strong>Keep Threadflo signed in</strong><small>Shiprocket signs Threadflo out about every 10 days. Ticked, Threadflo keeps this password locked away and signs in again by itself. Unticked, it asks you again.</small></span>
    </label>
  );
}

function CopyRow({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return <>
    <Value label={label} value={<span className="cx-long">{text}</span>} />
    <Button onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false))}>{copied ? "Copied" : `Copy the ${label.toLowerCase()}`}</Button>
  </>;
}

/** Not drawn: kept plain. The token is in the answer that made it and nowhere else, so it is gone when this screen is left. */
export function ParcelNews({ reading, onMade }: { reading: Reading; onMade: () => Promise<void> }) {
  const [made, setMade] = useState<{ address: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const make = async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/integrations/shiprocket/news", { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as { address?: string; token?: string; error?: string };
      if (!response.ok || !body.address || !body.token) setError(body.error || "Try again.");
      else { setMade({ address: body.address, token: body.token }); await onMade(); }
    } catch { setError("Check your internet connection and try again."); }
    finally { setBusy(false); }
  };
  const address = made?.address ?? reading.news?.address;
  return <>
    <Heading>Parcel news from Shiprocket</Heading>
    {error ? <Notice tone="error" title="This did not work">{error}</Notice> : null}
    {!reading.on && !address ? <p className="cx-support">Shiprocket can tell Threadflo as soon as a parcel moves. Turn on at least one line under What Threadflo tells you first.</p> : null}
    {reading.on && !address ? <p className="cx-support">Shiprocket can tell Threadflo as soon as a parcel moves. Without this, Threadflo looks every half hour.</p> : null}
    {address ? <>
      <Value label="Last news" value={reading.news?.lastNewsAt ? when(reading.news.lastNewsAt) : "None yet"} />
      <CopyRow label="Address" text={address} />
      {made ? <>
        <CopyRow label="Token" text={made.token} />
        <Notice tone="attention" title="Paste the token now">Threadflo shows it only this once. If it is lost, make a new one.</Notice>
      </> : <Value label="Token" value="Shown once, when it was made" />}
      <RecordRow title="1 · In Shiprocket, open Settings, then API" detail="Then Webhooks" value="Open" href="https://app.shiprocket.in" />
      <RecordRow title="2 · Paste the address and the token" detail="Leave the token type as x-api-key" chevron={false} />
      <RecordRow title="3 · Turn it on and save" detail="Shiprocket tries the address as it saves" chevron={false} />
    </> : null}
    {reading.on ? <Button loading={busy} onClick={() => void make()}>{address ? "Make a new one" : "Make the address and token"}</Button> : null}
    {reading.on && address && !made ? <p className="cx-support">A new token stops the old one at once. Paste it in Shiprocket again.</p> : null}
  </>;
}
