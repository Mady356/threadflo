"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  movementLabels,
  movementQuantity,
  type MovementRow,
} from "@/lib/threadflo/more-stock";
import { Button } from "./ui";
import { MoreSurface } from "./MoreSurface";

export type GodownLocation = {
  id: string;
  name: string;
  location_note?: string | null;
};
export type GodownSave = { location: GodownLocation; created: boolean };
type Props = {
  entity: string;
  mode: "directory" | "details";
  locations: GodownLocation[];
  current?: GodownLocation;
  saved: GodownSave | null;
  emptyStock: boolean;
  loading: boolean;
  error: string;
  retry: () => void;
  select: (id: string) => void;
  directory: () => void;
  stock: () => void;
  edit?: () => void;
  create?: () => void;
};

export function GodownMaster(props: Props) {
  const { entity, mode, current, saved } = props;
  const [movementPage, setMovementPage] = useState<{
    location: string;
    rows: MovementRow[];
    more: boolean;
  } | null>(null);
  const [movementError, setMovementError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const id = current?.id;
  const committed = current && saved?.location.id === current.id ? saved : null;
  useEffect(() => {
    setMovementPage(null);
    setMovementError("");
    if (mode !== "details" || !id || committed) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      entity,
      location: id,
      view: "movements",
      keyset: "1",
    });
    void fetch(`/api/workspace/stock?${params}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !Array.isArray(body?.rows))
          throw Error(body?.error || "Movement history could not be verified.");
        if (!controller.signal.aborted)
          setMovementPage({
            location: id,
            rows: body.rows.slice(0, 3),
            more: body.rows.length > 3 || body.next != null,
          });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMovementError(error.message);
      });
    return () => controller.abort();
  }, [mode, entity, id, attempt, committed]);
  const directory = mode === "directory";
  const rows = saved?.created
    ? [
        saved.location,
        ...props.locations.filter((row) => row.id !== saved.location.id),
      ]
    : props.locations;
  const movements = movementPage?.location === id ? movementPage : null;
  return (
    <MoreSurface
      title={directory ? "Godowns" : current?.name || "Godown details"}
      node={
        directory
          ? saved?.created
            ? "2965:39150"
            : "2965:39198"
          : committed
            ? committed.created
              ? "2965:39158"
              : "2965:39187"
            : "2965:39167"
      }
      onBack={directory ? props.stock : props.directory}
    >
      <div className="godown-master">
        {props.error ? (
          <div role="alert">
            {props.error}
            <Button onClick={props.retry}>Retry godowns</Button>
          </div>
        ) : null}
        {directory ? (
          <>
            {saved?.created && (
              <aside role="status">
                <strong>New godown saved</strong>
                <small>New godowns start with zero stock.</small>
              </aside>
            )}
            {props.loading && !rows.length && <p role="status">Loading godowns…</p>}
            {rows.map((row) => (
              <button
                type="button"
                className="godown-record"
                key={row.id}
                onClick={() => props.select(row.id)}
              >
                <span>
                  {row.name}
                  <small>
                    {saved?.created &&
                    row.id === saved.location.id &&
                    props.emptyStock
                      ? "No stock yet · 0 pcs"
                      : row.location_note || "Stock location"}
                  </small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            ))}
            {props.create && !saved?.created && (
              <Button onClick={props.create}>Add godown</Button>
            )}
          </>
        ) : current ? (
          <>
            {committed && (
              <>
                <aside role="status">
                  <strong>
                    {committed.created ? "New godown saved" : "Changes saved"}
                  </strong>
                  <small>
                    {committed.created
                      ? (props.emptyStock ? "No stock yet. " : "") +
                        "Purchases, transfers and production receipts can add stock here."
                      : `Location details updated. Stock and movement records stay with ${current.name}.`}
                  </small>
                </aside>
                <dl>
                  <div>
                    <dt>Godown name</dt>
                    <dd>{current.name}</dd>
                  </div>
                  <div>
                    <dt>Location note</dt>
                    <dd>{current.location_note || "No note"}</dd>
                  </div>
                </dl>
              </>
            )}
            {!committed?.created && (
              <button
                type="button"
                className="godown-detail-row"
                onClick={props.stock}
              >
                <span>
                  Items &amp; stock
                  <small>Browse available items and variants</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            )}
            {committed ? null : movementError ? (
              <div role="alert">
                {movementError}
                <Button onClick={() => setAttempt((n) => n + 1)}>
                  Retry movements
                </Button>
              </div>
            ) : !movements ? (
              <p role="status">Loading movements…</p>
            ) : (
              movements.rows.length > 0 && (
                <section>
                  <h2>Linked movements</h2>
                  {movements.rows.map((row) => {
                    const content = (
                      <>
                        <span>
                          {row.reference || row.title} ·{" "}
                          {movementLabels[row.movement_type] ||
                            row.movement_type}
                          <small>
                            {row.title} · {movementQuantity(row)}
                          </small>
                        </span>
                      </>
                    );
                    return row.href &&
                      row.href.startsWith("/") &&
                      !row.href.startsWith("//") ? (
                      <Link
                        className="godown-detail-row"
                        key={row.id}
                        href={row.href}
                      >
                        {content}
                        <span aria-hidden="true">›</span>
                      </Link>
                    ) : (
                      <div className="godown-detail-row" key={row.id}>
                        {content}
                      </div>
                    );
                  })}
                  {movements.more && (
                    <Link
                      className="godown-detail-row"
                      href={`/more/stock-movements?location=${current.id}`}
                    >
                      View all movements
                    </Link>
                  )}
                </section>
              )
            )}
            {props.edit && !committed?.created && (
              <button
                type="button"
                className="godown-detail-row"
                onClick={props.edit}
              >
                <span>
                  Edit details<small>Location name and note</small>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            )}
            {committed && (
              <Button onClick={props.directory}>Back to godowns</Button>
            )}
          </>
        ) : (
          <p role="status">
            {props.loading ? "Loading godown…" : "Godown unavailable."}
          </p>
        )}
      </div>
    </MoreSurface>
  );
}
