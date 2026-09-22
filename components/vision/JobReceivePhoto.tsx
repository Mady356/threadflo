"use client";
import { useRef, useState } from "react";
import { uploadEvidence } from "@/lib/vision/client";
import { DocumentCapture, visionButton } from "./DocumentCapture";
export type ReceivePhoto = { media_url: string; media_type: "image"; file_name: string };
export function JobReceivePhoto({ photo, onChange, onBusy }: { photo: ReceivePhoto | null; onChange: (photo: ReceivePhoto | null) => void; onBusy: (busy: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const guard = useRef(false);
  async function upload(files: File[]) {
    if (guard.current) return;
    guard.current = true; setBusy(true); onBusy(true); setError("");
    try {
      const result = await uploadEvidence(files, "job_receive");
      onChange({ media_url: result.files[0].url, media_type: "image", file_name: result.files[0].name }); setOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Photo could not be saved."); }
    finally { guard.current = false; setBusy(false); onBusy(false); }
  }
  return <section className="grid gap-2"><button className={visionButton} disabled={busy} onClick={() => setOpen(!open)}>{open ? "Close" : "Add receipt / QC photo (optional)"}</button>{error && <p role="alert" className="text-sm">{error}</p>}{open && <DocumentCapture imagesOnly busy={busy} onContinue={upload} />}{photo && <div className="flex gap-2"><a href={photo.media_url} target="_blank" rel="noreferrer" className={visionButton}>View attached photo</a><button className={visionButton} disabled={busy} onClick={() => onChange(null)}>Unlink</button></div>}<p className="text-xs text-muted">Photo evidence only. No automated damage or QC assessment.</p></section>;
}
