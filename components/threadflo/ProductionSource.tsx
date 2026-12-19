"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import type { ProductionOrder } from "@/lib/production/orders";
import type { Transfer } from "@/lib/production/transfers";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { HistoricalJobRecord } from "./production/HistoricalJobRecord";
import { MoreSurface } from "./MoreSurface";
import { Button } from "./ui";
export function ProductionSource({ id, kind }: { id: string; kind: string }) {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "";
  if (kind === "issue" || kind === "receipt")
    return (
      <HistoricalJobRecord
        key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${id}`}
        entity={entity}
        id={id}
        kind={kind}
      />
    );
  return (
    <ScopedSource
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${id}`}
      entity={entity}
      id={id}
      kind={kind}
    />
  );
}
function ScopedSource({
  entity,
  id,
  kind,
}: {
  entity: string;
  id: string;
  kind: string;
}) {
  const boot = useWorkspaceBootstrap(),
    params = useSearchParams(),
    back = safeMoreReturn(params.get("return"), "/more/production"),
    [document, setDocument] = useState<ProductionOrder | Transfer | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/workspace/production-records?${new URLSearchParams({ entity, id, kind })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Source record unavailable.");
        if (!controller.signal.aborted) setDocument(body.document);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, kind, attempt]);
  const order = kind === "order" ? (document as ProductionOrder | null) : null,
    transfer = kind === "transfer" ? (document as Transfer | null) : null;
  return (
    <MoreSurface
      title={
        order?.reference ||
        transfer?.reference ||
        (kind === "order" ? "Production order" : "Transfer")
      }
      back={back}
    >
      {loading ? <p role="status">Loading original record…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>Retry source</Button>
        </p>
      ) : null}
      {document && !error ? (
        <>
          <div className="more-fact">
            <span>Status</span>
            <strong>{document.status.replaceAll("_", " ")}</strong>
          </div>
          {order ? (
            <>
              <h2>{order.name || order.workType}</h2>
              <p>{order.workType}</p>
              {order.due ? <p>Due {order.due}</p> : null}
              {order.items.map((line) => (
                <section key={line.id}>
                  <strong>{line.description}</strong>
                  <p>
                    {line.quantity} {line.unit}
                  </p>
                  {line.instructions.text ? (
                    <p>{line.instructions.text}</p>
                  ) : null}
                  <small>
                    Recorded instruction version {line.instructions.version}
                  </small>
                </section>
              ))}
              <Link
                className="tf-button"
                href={`/production?section=orders&order=${order.id}&returnTo=${encodeURIComponent(`/more/production/source/order/${order.id}`)}`}
              >
                Open production workflow
              </Link>
            </>
          ) : transfer ? (
            <>
              <p>
                {boot.data?.locations.find((row) => row.id === transfer.from)
                  ?.name || "Source location"}{" "}
                →{" "}
                {boot.data?.locations.find((row) => row.id === transfer.to)
                  ?.name || "Destination location"}
              </p>
              <p>{transfer.date}</p>
              {transfer.lines.map((line) => (
                <section key={line.id}>
                  <strong>{line.name}</strong>
                  <p>
                    {line.code} · {line.quantity} {line.unit} sent ·{" "}
                    {line.received} received
                  </p>
                </section>
              ))}
              <Link className="tf-button" href="/production?section=transfer">
                Open transfer workflow
              </Link>
            </>
          ) : null}
          <p className="more-caption">
            Original saved record · viewing does not post inventory or change
            the plan.
          </p>
        </>
      ) : null}
    </MoreSurface>
  );
}
