"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

/** Print and share intentionally use the identical saved-transaction PDF. */
export default function SalesVisitPrint() {
  const { id } = useParams<{ id: string }>();
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    setError(""); setUrl("");
    void fetch(`/api/sales/visits/${encodeURIComponent(id)}/invoice`, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw Error((await response.json()).error || "Could not load invoice.");
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob); setUrl(objectUrl);
      }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id, attempt]);
  return <main style={{padding:16, background:"white", minHeight:"100dvh"}}>
    <h1>Sale invoice</h1>
    {error ? <div role="alert"><p>{error}</p><button className="tf-button" onClick={() => setAttempt(value => value + 1)}>Retry</button></div>
      : !url ? <p role="status">Preparing saved invoice…</p>
      : <><a className="tf-button" href={url} target="_blank" rel="noopener noreferrer">Open PDF to print or save</a>
        <p>Use your PDF viewer’s Print or Download action. This does not post the sale again.</p>
        <iframe title="Saved sale invoice" src={url} style={{width:"100%",height:"80dvh",border:0}} /></>}
  </main>;
}
