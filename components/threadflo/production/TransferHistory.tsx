"use client";
import { useEffect, useState } from "react";
import { Button, Sheet } from "../ui";
import type { Transfer } from "@/lib/production/transfers";
type Movement = {
  id: string;
  product: string;
  from: string;
  to: string;
  quantity: number;
  reason: string;
  actor: string;
  createdBy: string;
  at: string;
};
export function TransferHistory({
  document,
  onClose,
  place,
}: {
  document: Transfer;
  onClose: () => void;
  place: (id: string) => string;
}) {
  const [rows, setRows] = useState<Movement[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/production/transfers?${new URLSearchParams({ entity: document.entity, id: document.id, movements: "1", offset: String(offset) })}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Transfer movements unavailable");
        if (!controller.signal.aborted) {
          setRows((old) =>
            offset
              ? [
                  ...old,
                  ...body.movements.filter(
                    (row: Movement) =>
                      !old.some((prior) => prior.id === row.id),
                  ),
                ]
              : body.movements,
          );
          setNext(body.next ?? null);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [document.entity, document.id, offset, attempt]);
  return (
    <Sheet
      compact
      closeLabel="Close"
      title="Source movement history"
      onClose={onClose}
    >
      <p className="production-caption">
        {document.reference} · original recorded movements; viewing cannot move
        stock.
      </p>
      {rows.map((row) => (
        <section className="production-transfer-context" key={row.id}>
          <strong>{row.reason}</strong>
          <p>
            {place(row.from)} → {place(row.to)} · {row.quantity}
            {new Set(
              document.lines
                .filter((line) => line.productId === row.product)
                .map((line) => line.unit),
            ).size === 1
              ? ` ${document.lines.find((line) => line.productId === row.product)?.unit}`
              : ""}
          </p>
          <small>
            {row.at} · authorized by {row.actor}
          </small>
          <small>Movement {row.id}</small>
        </section>
      ))}
      {loading ? <p role="status">Loading original movements…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((value) => value + 1)}>
            Retry history
          </Button>
        </p>
      ) : null}
      {!rows.length && !loading && !error ? (
        <p>No physical movement recorded.</p>
      ) : null}
      {next !== null ? (
        <Button disabled={loading} onClick={() => setOffset(next)}>
          Earlier movements
        </Button>
      ) : null}
    </Sheet>
  );
}
