"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Button,
  DirectoryRecord,
  RecordIdentity,
  Sheet,
  SearchInput,
} from "../ui";
import {
  workerPartyTypes,
  workerUnavailable,
  type ProductionWorker,
} from "@/lib/production/workers";
import type { PlannedDemandRow } from "@/lib/production/demand-presentation";
import { PlanningSourceEvidence } from "../sales/ProductionSourceEvidence";

export function planningDate(value: string, year = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Add";
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? "Add"
    : date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        ...(year ? { year: "numeric" } : {}),
        timeZone: "UTC",
      });
}
/** O09 is the source-linked single-work-item entry, not the batch editor.
 * The optional worker is planning intent only; Create still requires the
 * authoritative PRD command, and never confirms physical handover. */
export function DirectDemandPlan({
  entity,
  row,
  workType,
  due,
  worker,
  locked,
  onWorkType,
  onDue,
  onWorker,
  details,
}: {
  entity: string;
  row: PlannedDemandRow;
  details?: {
    remaining: boolean;
    name: string;
    onName: (value: string) => void;
    onQuantity: (value: number) => void;
  };
  workType: string;
  due: string;
  worker: { id: string; name: string } | null;
  locked: boolean;
  onWorkType: (value: string) => void;
  onDue: (value: string) => void;
  onWorker: (value: { id: string; name: string } | null) => void;
}) {
  const [sheet, setSheet] = useState<
      "work" | "worker" | "date" | "evidence" | null
    >(null),
    [query, setQuery] = useState(""),
    [workers, setWorkers] = useState<ProductionWorker[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [next, setNext] = useState<number | null>(null),
    [offset, setOffset] = useState(0),
    [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (sheet !== "worker") return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/production/workers/search?${new URLSearchParams({ entity, q: query, offset: String(offset) })}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body: unknown = await response.json();
        if (
          !response.ok ||
          !body ||
          typeof body !== "object" ||
          !("workers" in body) ||
          !Array.isArray(body.workers)
        )
          throw Error("Workers could not be read. Retry or choose later.");
        const validWorkers = body.workers.every(
          (value): value is ProductionWorker =>
            Boolean(
              value &&
              typeof value === "object" &&
              !Array.isArray(value) &&
              typeof value.id === "string" &&
              /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                value.id,
              ) &&
              typeof value.name === "string" &&
              value.name.trim() &&
              workerPartyTypes.includes(value.party_type) &&
              (value.metadata == null ||
                (typeof value.metadata === "object" &&
                  !Array.isArray(value.metadata))),
            ),
        );
        if (!validWorkers)
          throw Error("Workers could not be verified. Retry before choosing.");
        const actual = body.workers.filter(
          (value) => !workerUnavailable(value),
        );
        const after = "next" in body ? body.next : null;
        if (
          after !== null &&
          (!Number.isSafeInteger(after) || Number(after) <= offset)
        )
          throw Error("Worker page could not be verified.");
        if (!controller.signal.aborted) {
          setWorkers((current) =>
            offset
              ? [
                  ...new Map(
                    [...current, ...actual].map((value) => [value.id, value]),
                  ).values(),
                ]
              : actual,
          );
          setNext(after === null ? null : Number(after));
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error ? reason.message : "Workers unavailable",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, sheet, query, offset, refresh]);
  return (
    <>
      {details ? (
        <>
          <DirectoryRecord
            name={details.remaining ? row.line.name : row.order.reference + " · Custom line"}
            detail={[
              details.remaining ? row.order.reference : row.line.code,
              (details.remaining && row.line.quantity === 2 ? "two" : row.line.quantity) +
                (row.line.quantity === 1
                  ? " unplanned piece"
                  : " unplanned pieces"),
            ]
              .filter(Boolean)
              .join(" · ")}
            href={`/sales/orders?id=${row.order.id}&entity=${entity}`}
          />
          <label className="demand-order-field">
            <span>Order name</span>
            <input
              value={details.name}
              maxLength={200}
              disabled={locked}
              onChange={(event) => details.onName(event.target.value)}
            />
          </label>
          <label className="demand-order-field">
            <span>Work type</span>
            <input
              value={workType}
              placeholder="Choose work type"
              maxLength={120}
              disabled={locked}
              onChange={(event) => onWorkType(event.target.value)}
            />
          </label>
          {!details.remaining && <>
          <h2>Items</h2>
          <div className="tf-directory-row">
            <RecordIdentity
              name={row.line.name}
              detail={[row.line.colour, "customer specification"]
                .filter(Boolean)
                .join(" · ")}
            />
            <span className="tf-directory-value">
              {row.line.quantity}{" "}
              {row.line.quantity === 1 && row.line.unit === "pcs"
                ? "pc"
                : row.line.unit}
            </span>
          </div>
          </>}
          <label className="demand-order-field">
            <span>Planned quantity</span>
            <input
              type="number"
              min={1}
              max={row.line.quantity}
              step={1}
              value={row.quantity || ""}
              disabled={locked}
              onChange={(event) =>
                details.onQuantity(Number(event.target.value))
              }
            />
          </label>
          {!details.remaining && <DirectoryRecord
            name="Instructions"
            detail={
              [row.line.colour, row.line.instructions]
                .filter(Boolean)
                .join(" · ") || "None recorded"
            }
            disabled={locked}
            onClick={() => setSheet("evidence")}
          />}
          <DirectoryRecord
            name={details.remaining ? "Instructions and reference files" : "Reference files"}
            detail={row.line.code || "View original evidence"}
            disabled={locked}
            onClick={() => setSheet("evidence")}
          />
          <p className="source-mixed-note">
            {details.remaining ? "Only custom pieces are planned; ready-made lines are excluded." : "Ready-made lines remain excluded. Planning does not move stock."}
          </p>
          <details className="demand-order-options">
            <summary>Planning options</summary>
            <DirectoryRecord
              name="Assign to"
              detail={worker?.name || "Choose later"}
              disabled={locked}
              onClick={() => {
                setOffset(0);
                setSheet("worker");
              }}
            />
            <DirectoryRecord
              name="Target date"
              detail={planningDate(due, true)}
              disabled={locked}
              onClick={() => setSheet("date")}
            />
          </details>
        </>
      ) : (
        <>
          <section className="demand-direct-source">
            <small>FROM SALES ORDER</small>
            <strong>
              {row.order.reference} · {row.order.customer}
            </strong>
            <p>
              {row.order.neededBy
                ? `Due ${planningDate(row.order.neededBy, true)}`
                : "Due date not set"}
            </p>
            <Link href={`/sales/orders?id=${row.order.id}`}>View order ›</Link>
          </section>
          <section className="demand-direct-item">
            <small>WORK ITEM · 1 OF 1</small>
            <span
              className="demand-reference-preview"
              aria-label="Reference item"
            >
              REF
            </span>
            <strong>{row.line.name}</strong>
            <p>
              {row.quantity} {row.line.unit} ·{" "}
              {[row.line.colour, row.line.size].filter(Boolean).join(" · ")}
            </p>
            <Button
              variant="navigation"
              disabled={locked}
              onClick={() => setSheet("evidence")}
            >
              {row.line.code ? `${row.line.code} · ` : ""}Photo + instructions ›
            </Button>
          </section>
          <div className="demand-direct-row">
            <span>Work type</span>
            <Button
              variant="navigation"
              disabled={locked}
              onClick={() => setSheet("work")}
            >
              {workType || "Choose"} ›
            </Button>
          </div>
          <div className="demand-direct-row">
            <span>Assign to</span>
            <Button
              variant="navigation"
              disabled={locked}
              onClick={() => {
                setOffset(0);
                setSheet("worker");
              }}
            >
              {worker?.name || "Choose later"} ›
            </Button>
          </div>
          <div className="demand-direct-row">
            <span>Target date</span>
            <Button
              variant="navigation"
              disabled={locked}
              onClick={() => setSheet("date")}
            >
              {planningDate(due)} ›
            </Button>
          </div>
          <p className="demand-direct-note">
            Ready-made items stay out of Production.
          </p>
        </>
      )}
      {sheet ? (
        <Sheet
          title={
            sheet === "work"
              ? "Work type"
              : sheet === "worker"
                ? "Assign to"
                : sheet === "date"
                  ? "Target date"
                  : "Photo + instructions"
          }
          onClose={() => setSheet(null)}
        >
          {sheet === "work" ? (
            <label>
              Work type
              <input
                aria-label="Work type"
                value={workType}
                maxLength={120}
                onChange={(event) => onWorkType(event.target.value)}
              />
            </label>
          ) : null}
          {sheet === "date" ? (
            <label>
              Target date
              <input
                aria-label="Target date"
                type="date"
                value={due}
                onChange={(event) => onDue(event.target.value)}
              />
            </label>
          ) : null}
          {sheet === "evidence" ? (
            <>
              <p>{row.line.instructions || "No instructions recorded"}</p>
              <PlanningSourceEvidence
                entity={entity}
                order={row.order.id}
                line={row.line}
              />
            </>
          ) : null}
          {sheet === "worker" ? (
            <div className="demand-worker-picker">
              <Button
                variant="navigation"
                onClick={() => {
                  onWorker(null);
                  setSheet(null);
                }}
              >
                Choose later
              </Button>
              <SearchInput
                aria-label="Search workers"
                placeholder="Search workers"
                value={query}
                onChange={(value) => {
                  setQuery(value);
                  setOffset(0);
                }}
              />
              {error ? (
                <p role="alert">
                  {error}
                  <Button
                    variant="navigation"
                    onClick={() => setRefresh((value) => value + 1)}
                  >
                    Retry workers
                  </Button>
                </p>
              ) : null}
              {loading ? (
                <p role="status">Loading workers…</p>
              ) : !error && !workers.length ? (
                <p role="status">
                  No active workers found. You can choose later.
                </p>
              ) : null}
              {workers.map((value) => (
                <Button
                  key={value.id}
                  variant="navigation"
                  disabled={loading || Boolean(error)}
                  aria-pressed={worker?.id === value.id}
                  onClick={() => {
                    onWorker({ id: value.id, name: value.name });
                    setSheet(null);
                  }}
                >
                  {value.name}
                </Button>
              ))}
              {next !== null ? (
                <Button
                  variant="navigation"
                  disabled={loading}
                  onClick={() => setOffset(next)}
                >
                  More workers
                </Button>
              ) : null}
            </div>
          ) : null}
          {sheet !== "worker" ? (
            <Button variant="primary" onClick={() => setSheet(null)}>
              Done
            </Button>
          ) : null}
        </Sheet>
      ) : null}
    </>
  );
}
