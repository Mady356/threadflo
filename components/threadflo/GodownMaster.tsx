"use client";

import { useEffect, useState } from "react";
import {
  movementLabels,
  movementQuantity,
  type MovementRow,
} from "@/lib/threadflo/more-stock";
import { Button, DirectoryRecord, NewAction, RecordIdentity } from "./ui";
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
      action={directory && props.create ? <NewAction onClick={props.create} /> : undefined}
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
              <p className="more-history-status" role="status">
                {saved.location.name} saved
              </p>
            )}
            {props.loading && !rows.length && <p role="status">Loading godowns…</p>}
            {rows.map((row) => (
              <DirectoryRecord
                key={row.id}
                name={row.name}
                detail={
                  saved?.created && row.id === saved.location.id && props.emptyStock
                    ? "No stock yet"
                    : row.location_note || "No location note"
                }
                onClick={() => props.select(row.id)}
              />
            ))}
          </>
        ) : current ? (
          <>
            {committed && (
              <p className="more-history-status" role="status">
                {committed.created
                  ? props.emptyStock
                    ? "Saved · no stock yet"
                    : "Saved"
                  : "Changes saved"}
              </p>
            )}
            <div className="tf-review-value">
              <span>Location note</span>
              <span>{current.location_note || "Not added"}</span>
            </div>
            <DirectoryRecord
              name="Items & stock"
              detail="See what is kept here"
              onClick={props.stock}
            />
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
                <>
                  <h2>Recent movements</h2>
                  {movements.rows.map((row) => {
                    const name =
                        (row.reference || row.title) +
                        " · " +
                        (movementLabels[row.movement_type] || row.movement_type),
                      detail = row.title + " · " + movementQuantity(row);
                    return row.href &&
                      row.href.startsWith("/") &&
                      !row.href.startsWith("//") ? (
                      <DirectoryRecord key={row.id} name={name} detail={detail} href={row.href} />
                    ) : (
                      <div className="tf-directory-row" key={row.id}>
                        <RecordIdentity name={name} detail={detail} />
                      </div>
                    );
                  })}
                  {movements.more && (
                    <DirectoryRecord
                      name="View all movements"
                      detail={current.name}
                      href={`/more/stock-movements?location=${current.id}`}
                    />
                  )}
                </>
              )
            )}
            {props.edit && (
              <DirectoryRecord
                name="Edit details"
                detail="Location name and note"
                onClick={props.edit}
              />
            )}
            {committed?.created && (
              <p className="more-caption">
                Stock is added when pieces are bought, made or moved here.
              </p>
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
