"use client";
import { useState } from "react";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Heading, Notice, RecordRow } from "./parts";

/** Connect TallyPrime, Figma 3051:432. Tally runs on a Windows computer, so pairing replaces sign-in. */
export function TallyConnect() {
  const workspace = useWorkspaceBootstrap();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/bridge/devices/pairing-codes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ storeEntityId: workspace.data?.activeEntityId || null }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.code !== "string") throw Error(body.error || "We couldn't create a pairing code. Try again.");
      setCode({ code: body.code, expiresAt: body.expiresAt });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn't create a pairing code. Try again.");
    } finally { setBusy(false); }
  };
  const minutes = code?.expiresAt ? Math.max(1, Math.round((new Date(code.expiresAt).getTime() - Date.now()) / 60000)) : 0;
  return (
    <MoreSurface
      title="TallyPrime"
      back="/more/integrations"
      node="3051:432"
      operationalHeader
      className="cx-screen"
      footer={<Button variant="primary" loading={busy} onClick={() => void create()}>{code ? "Create a new code" : "Create a code"}</Button>}
    >
      {error ? <Notice tone="error" title="Pairing code">{error}</Notice> : null}
      <Notice title="You need the shop computer">TallyPrime must be open on a Windows computer with internet.</Notice>
      <Heading>Three steps</Heading>
      <RecordRow title="1 · Install Threadflo Bridge" detail="On the computer that runs Tally" value="Download" href="/more/settings/bridge" />
      <RecordRow
        title="2 · Enter this code in Bridge"
        detail={code ? `Valid for ${minutes} minute${minutes === 1 ? "" : "s"}` : "Create a code below"}
        value={code ? code.code : "No code yet"}
        chevron={false}
      />
      <RecordRow title="3 · Choose the Tally company" detail="Done in Bridge on that computer" value="Waiting" chevron={false} />
      <Notice tone="attention" title="Posting stays off">Bridge can create vouchers in Tally. It will not until an owner turns that on in Bridge.</Notice>
    </MoreSurface>
  );
}
