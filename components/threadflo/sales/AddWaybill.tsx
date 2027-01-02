"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { ConnectField, Notice } from "../connections/parts";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button } from "../ui";
const Scanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(m => m.ProductCodeScannerDialog));

/** One Delhivery waybill number for one sent online order, typed or scanned once. Figma AC7 (proposed). */
export function AddWaybill() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId || "", router = useRouter(), id = useSearchParams().get("id") || "", back = "/sales/orders/online/order?" + new URLSearchParams({ id });
  const [order, setOrder] = useState(""), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  const [waybill, setWaybill] = useState(""), [problem, setProblem] = useState(""), [busy, setBusy] = useState(false), [scan, setScan] = useState(false);
  useEffect(() => {
    if (!entity) return;
    const abort = new AbortController();
    setError(""); setOrder("");
    void fetch("/api/connection-agents/waybill?" + new URLSearchParams({ entity, id }), { cache: "no-store", signal: abort.signal })
      .then(async response => {
        const body = (await response.json().catch(() => null)) as { order?: string; error?: string } | null;
        if (!response.ok || !body?.order) throw Error(body?.error || "This could not be opened. Try again.");
        if (!abort.signal.aborted) setOrder(body.order);
      })
      .catch(reason => { if (!abort.signal.aborted) setError((reason as Error).message); });
    return () => abort.abort();
  }, [entity, id, attempt]);
  const save = async () => {
    setBusy(true); setProblem("");
    try {
      const response = await fetch("/api/connection-agents/waybill", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entity, id, waybill }) });
      const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !body?.ok) throw Error(body?.error || "This could not be saved. Try again.");
      router.replace(back);
      return;
    } catch (reason) { setProblem(reason instanceof TypeError ? "Check your internet connection and try again." : (reason as Error).message); }
    setBusy(false);
  };
  return <MoreSurface title="Add the waybill" context={order ? `Order ${order} · Delhivery` : "Delhivery"} back={back} operationalHeader className="cx-screen" footer={<>
    <Button variant="primary" loading={busy} disabled={!order || !waybill.trim()} onClick={() => void save()}>Save</Button>
    <ActionLink href={back}>Cancel</ActionLink>
  </>}>
    {error ? <><Notice tone="error" title="This could not be opened">{error}</Notice><Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></> : !order ? <p className="cx-status" role="status">Opening…</p> : <>
      <ConnectField label="Waybill number" error={problem}><input value={waybill} onChange={event => setWaybill(event.target.value)} inputMode="numeric" autoComplete="off" maxLength={40} readOnly={busy} /></ConnectField>
      <Button onClick={() => setScan(true)} disabled={busy}>Scan</Button>
      <Notice title="Only once for each parcel">Delhivery cannot list a shop’s parcels, so Threadflo needs each waybill number once. It is on the parcel’s label. Where the parcel is shows after the next reading from Delhivery.</Notice>
    </>}
    {scan ? <Scanner open title="Scan the waybill" manualPlaceholder="Type the waybill number" onClose={() => setScan(false)} onScanValue={async value => { setWaybill(value.trim().slice(0, 40)); setProblem(""); setScan(false); return true; }} /> : null}
  </MoreSurface>;
}
