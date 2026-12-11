"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/threadflo/ui";

/** Hands a researcher's run file to the import route. Replays are reported, never double counted. */
export function ImportRun({ investigationId }: { investigationId: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setMessage("");
    setProblems([]);
    try {
      const response = await fetch(`/api/internal/intelligence/external/${investigationId}/runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: await file.text(),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(result.error || "That file was not imported.");
        setProblems(result.problems || []);
      } else {
        setMessage(result.status === "already_imported" ? `Run ${result.run_key} was already imported. Nothing changed.` : `Imported run ${result.run_key} (${result.evidence} items).`);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="tf-card ei-card" data-testid="import">
      <p className="tf-eyebrow">Import an experiment run</p>
      <p className="tf-meta">A threadflo.external-intelligence.run/v1 JSON file. See docs/external-intelligence/run-file.md. Re-importing the same run changes nothing.</p>
      <div className="ei-form">
        <label>
          Run file
          <input aria-label="Run file" type="file" accept="application/json,.json" disabled={busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {busy ? <Button loading>Importing…</Button> : null}
        {message ? <p role="status" data-testid="import-status">{message}</p> : null}
        {problems.map((p) => <p className="tf-meta" key={p}>{p}</p>)}
      </div>
    </article>
  );
}
