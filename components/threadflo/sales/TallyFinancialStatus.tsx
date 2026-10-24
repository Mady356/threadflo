"use client";
import { useEffect, useState } from "react";
import { money } from "../ui";
type Item = {
  id: string;
  title: string;
  amount: number;
  status: string;
  error: string | null;
};
export function TallyFinancialStatus({
  visitId,
  revision,
}: {
  visitId: string;
  revision: number;
}) {
  const [items, setItems] = useState<Item[]>([]),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const response = await fetch(
            `/api/bridge/erp/financial-status?visitId=${encodeURIComponent(visitId)}`,
            { cache: "no-store", signal: controller.signal },
          ),
          body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Could not read Tally status.");
        if (controller.signal.aborted) return;
        setItems(body.items || []);
        setError("");
        if (
          body.items?.some((i: Item) =>
            ["pending", "checking", "queued", "running"].includes(i.status),
          )
        )
          timer = setTimeout(() => void refresh(), 3000);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error ? e.message : "Could not read Tally status.",
          );
      }
    }
    setItems([]);
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [visitId, revision, attempt]);
  if (!items.length && !error) return null;
  return (
    <details className="sv-notice">
      <summary>Tally receipts & returns</summary>
      {items.map((i) => (
        <p key={i.id}>
          {i.title} · {money(i.amount)} ·{" "}
          {i.status === "completed"
            ? "Sent to Tally"
            : i.status === "verified"
              ? "Verified from Tally"
              : ["blocked", "failed", "cancelled"].includes(i.status)
                ? "Needs review"
                : i.status === "paused"
                  ? "Paused"
                  : i.status === "not_queued"
                    ? "Historical record — review before export"
                    : "Queued for Tally"}
          {i.error ? ` · ${i.error}` : ""}
        </p>
      ))}
      {error ? <p role="alert">{error}</p> : null}
      <button onClick={() => setAttempt((n) => n + 1)}>
        Refresh saved status
      </button>
    </details>
  );
}
