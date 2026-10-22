"use client";

import { useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Button, Sheet } from "@/components/threadflo/ui";
import "./help.css";

export function HelpReport({ presentation = "link" }: { presentation?: "link" | "row" }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<"edit" | "sent" | "error">("edit");
  const submissionId = useRef<string | null>(null);
  const sending = useRef(false);
  const [error, setError] = useState("");

  function show() {
    if (!submissionId.current) submissionId.current = crypto.randomUUID();
    setState("edit");
    setOpen(true);
  }

  function close() {
    setOpen(false);
    if (state === "sent") {
      submissionId.current = null;
      setDescription("");
      setState("edit");
    }
  }

  async function send() {
    if (sending.current || pending || description.trim().length < 8 || !submissionId.current) return;
    sending.current = true;
    setPending(true);
    setState("edit");
    setError("");
    try {
      const response = await fetch("/api/support/issues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ description, route: pathname, submissionId: submissionId.current }),
      });
      const payload = await response.json().catch(() => null) as { error?: unknown; duplicate?: boolean } | null;
      if (!response.ok) {
        setError(typeof payload?.error === "string" ? payload.error : "We couldn't send that. Please try again.");
        setState("error");
        return;
      }
      setError(payload?.duplicate ? "Thanks. We already had your note." : "");
      setState("sent");
    } catch {
      setError("We couldn't send that. Please try again.");
      setState("error");
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return <>
    {presentation === "row" ? (
      <button type="button" className="tf-row" onClick={show}>
        <span className="tf-grow">
          <span className="tf-name" style={{ display: "block" }}>Need help?</span>
          <span className="tf-meta" style={{ display: "block" }}>Tell us what went wrong or what we could improve</span>
        </span>
      </button>
    ) : (
      <button type="button" className="tf-link" onClick={show}>Need help?</button>
    )}
    {open ? <Sheet title="Need help?" onClose={close}>
      <label className="tf-field">
        <span>{"Tell us what's going wrong or what we could improve."}</span>
        <textarea className="tf-help-note" aria-label="What happened" value={description} maxLength={2000} onChange={(event) => setDescription(event.target.value)} disabled={pending || state === "sent"} />
      </label>
      {state === "sent" ? <p role="status">{error || "Thanks. We received your note."}</p> : null}
      {state === "error" ? <p role="alert">{error}</p> : null}
      {pending ? <p role="status">Sending…</p> : null}
      <div className="tf-help-actions">
        <Button variant="primary" onClick={() => void send()} disabled={pending || state === "sent" || description.trim().length < 8}>{pending ? "Sending…" : "Send report"}</Button>
        <Button onClick={close}>Cancel</Button>
      </div>
    </Sheet> : null}
  </>;
}
