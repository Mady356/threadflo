"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useCatalogueProfiles } from "@/lib/smart-capture/use-catalogue-profiles";
import type { PassportStock } from "@/lib/passport/shared";
import {
  movementLabels,
  movementPlace,
  movementQuantity,
  safeMoreReturn,
  type MovementRow,
} from "@/lib/threadflo/more-stock";
import { MoreSurface } from "./MoreSurface";
import { Button, Photo } from "./ui";
type Journey = {
  product: {
    id: string;
    title: string;
    code: string;
    colour?: string;
    size?: string;
  };
  stock: PassportStock;
  branches: {
    id: string;
    reference: string;
    status: string;
    consumed: number;
    outputs: { id: string; name: string; quantity: number; unit: string }[];
  }[];
};
export function StockJourney({ id }: { id: string }) {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedJourney
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${id}`}
      entity={entity}
      id={id}
    />
  );
}
function ScopedJourney({ entity, id }: { entity: string; id: string }) {
  const params = useSearchParams(),
    back = safeMoreReturn(params.get("return"), `/more/products/${id}`),
    [data, setData] = useState<Journey | null>(null),
    [events, setEvents] = useState<MovementRow[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const load = async (view: string) => {
      const response = await fetch(
          `/api/workspace/stock?${new URLSearchParams({ view, entity, product: id, offset: String(offset) })}`,
          { cache: "no-store", signal: controller.signal },
        ),
        body = await response.json();
      if (!response.ok) throw Error(body.error || "Stock journey unavailable.");
      return body;
    };
    void Promise.all([load("journey"), load("movements")])
      .then(([journey, history]) => {
        if (!controller.signal.aborted) {
          setData(journey);
          setEvents((old) =>
            offset
              ? [
                  ...old,
                  ...history.rows.filter(
                    (row: MovementRow) =>
                      !old.some((prior) => prior.id === row.id),
                  ),
                ]
              : history.rows,
          );
          setNext(history.next ?? null);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, offset, attempt]);
  const profiles = useCatalogueProfiles(entity, [id]);
  const photo = profiles.find(profile => profile.productId === id)?.photoUrl;
  const rows = [...events].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
  const branch = (id: string) => data?.branches.find((row) => row.id === id);
  const sourceContext = `/more/products/${id}/journey?return=${encodeURIComponent(back)}`;
  const sourceHref = (href: string) =>
    `${href}${href.includes("?") ? "&" : "?"}return=${encodeURIComponent(sourceContext)}`;
  const renderBranch = (row: Journey["branches"][number]) => (
    <div className="more-journey-branch">
      <small>Made into</small>
      {row.consumed > 0 ? <strong>{row.consumed} input units used</strong> : null}
      {row.outputs.map((output) => (
        <Link key={output.id} href={`/more/products/${output.id}`}>
          {output.quantity} {output.unit} · {output.name} ›
        </Link>
      ))}
      <Link href={sourceHref(`/production?job=${row.id}`)}>
        {shortRefs(row.reference)} ·{" "}
        {row.status === "active" ? "Active job" : "Recorded job"} ›
      </Link>
    </div>
  );
  return (
    <MoreSurface title="Stock journey" back={back} node="2605:5759">
      {loading ? <p role="status">Loading recorded journey…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry journey
          </Button>
        </p>
      ) : null}
      {data && !error ? (
        <>
          <div className="more-identity more-journey-identity">
            {photo ? <Photo src={photo} /> : (
              <span className="wf-initials" aria-hidden="true">
                {data.product.title.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase()}
              </span>
            )}
            <span>
              <h2>
                {[
                  data.product.title,
                  [data.product.colour, data.product.size]
                    .filter(Boolean)
                    .join(" / "),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </h2>
              <small>{data.product.code || "Code not set"}</small>
            </span>
          </div>
          <p className="more-caption">
            All pieces of this item together. Each piece may have moved differently.
          </p>
          <h2 className="more-caption">Journey</h2>
          {next !== null ? (
            <>
              <p className="more-caption">
                Showing recent recorded events. Earlier history is available.
              </p>
              <Button disabled={loading} onClick={() => setOffset(next)}>
                Load earlier events
              </Button>
            </>
          ) : null}
          <ol className="more-journey">
            {rows.map((row) => (
              <li key={row.id}>
                <small>
                  {new Date(row.created_at).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}{" "}
                  · Recorded
                </small>
                <strong>
                  {row.movement_type === "job_issue" && row.worker
                    ? `Sent to ${row.worker} for work`
                    : row.movement_type === "job_receive" && row.worker
                      ? `Received from ${row.worker}`
                      : movementLabels[row.movement_type] || row.movement_type.replaceAll("_", " ")}
                </strong>
                <small>
                  {movementQuantity(row)} · {movementPlace(row)}
                </small>
                {row.href ? (
                  <Link href={sourceHref(row.href)}>
                    {shortRefs(row.reference) || "Open the record"} ›
                  </Link>
                ) : (
                  <small>Source link not recorded</small>
                )}
                {row.movement_type === "job_issue" &&
                row.source_id &&
                branch(row.source_id)
                  ? renderBranch(branch(row.source_id)!)
                  : null}
              </li>
            ))}
            {data.branches
              .filter(
                (row) =>
                  !rows.some(
                    (event) =>
                      event.movement_type === "job_issue" &&
                      event.source_id === row.id,
                  ),
              )
              .map((row) => (
                <li key={`branch-${row.id}`}>{renderBranch(row)}</li>
              ))}
            <li>
              <small>Where things stand</small>
              {data.stock.locations.map((location) => (
                <strong key={location.id}>
                  {location.available} available · {location.name}
                </strong>
              ))}
              {data.stock.custody.map((custody, index) => (
                <p key={index}>
                  <small>
                    {custody.quantity} {custody.unit} held for work ·{" "}
                    {custody.location}
                  </small>
                </p>
              ))}
              <small>
                Stock in your godowns. Pieces with karigars are shown separately.
              </small>
            </li>
          </ol>
          {!events.length ? (
            <p className="more-caption">
              No recorded movement history. An opening balance has not been
              inferred.
            </p>
          ) : null}
        </>
      ) : null}
    </MoreSurface>
  );
}
