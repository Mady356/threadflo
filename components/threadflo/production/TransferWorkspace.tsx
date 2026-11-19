"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { number } from "@/lib/threadflo/voucher-config";
import type { Transfer } from "@/lib/production/transfers";
import type { ProductionData } from "./useProduction";
import { InlineTransfers, type TransferPayload } from "./InlineTransfers";
import { ProductionFlow } from "./ProductionFlow";
import { Button } from "../ui";
type Operation = {
  entity: string;
  operation: string;
  action: "save" | "dispatch" | "arrive";
  document: Transfer;
  arrivals?: { id: string; quantity: number }[];
};
export function TransferWorkspace({
  entity,
  data,
  disabled,
  canMove,
  openHistory,
}: {
  entity: string;
  data: ProductionData;
  disabled: boolean;
  canMove: boolean;
  openHistory: (move: any) => void;
}) {
  const auth = useAuth(),
    cache = `threadflo:transfer:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}`;
  const [rows, setRows] = useState<Transfer[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [draft, setDraft] = useState<Transfer | null>(null),
    [editingDraft, setEditingDraft] = useState<Transfer | null>(null),
    [arrivals, setArrivals] = useState<Record<string, string>>({}),
    [pending, setPending] = useState<Operation | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0),
    [completed, setCompleted] = useState(""),
    lock = useRef(false);
  const locations = data.locations.filter(
      (location) => location.company_entity_id === entity,
    ),
    place = (id: string) =>
      locations.find((place) => place.id === id)?.name ||
      "Location unavailable";
  useEffect(() => {
    setRows([]);
    setDraft(null);
    setOffset(0);
    try {
      const request = JSON.parse(localStorage.getItem(cache) || "null");
      if (request?.entity === entity) {
        setPending(request);
        setDraft(request.document);
      } else setPending(null);
    } catch {
      setError("Transfer recovery storage unavailable.");
    }
  }, [cache, entity]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetch(
      `/api/production/transfers?${new URLSearchParams({ entity, offset: String(offset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Transfers unavailable");
        if (controller.signal.aborted) return;
        setRows((old) =>
          offset
            ? [
                ...old,
                ...body.transfers.filter(
                  (row: Transfer) => !old.some((prior) => prior.id === row.id),
                ),
              ]
            : body.transfers,
        );
        setNext(body.next);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, offset, attempt]);
  function compose(payload: TransferPayload) {
    const id = crypto.randomUUID(),
      products = new Map(data.products.map((product) => [product.id, product]));
    const document: Transfer = editingDraft
      ? structuredClone(editingDraft)
      : {
          id,
          entity,
          reference: "Draft transfer",
          revision: 0,
          status: "draft",
          from: payload.from,
          to: payload.to,
          date: accountingToday(),
          createdBy: auth.user?.id || "",
          createdAt: "",
          updatedAt: "",
          lines: [],
        };
    if (document.from !== payload.from) {
      setError("Add items from the same source location as the saved draft.");
      return;
    }
    document.to = payload.to;
    for (const line of payload.lines) {
      const index = document.lines.findIndex(
          (old) => old.stockId === line.stockId,
        ),
        stock = data.stocks.find((stock) => stock.id === line.stockId);
      const next = {
        id: crypto.randomUUID(),
        stockId: line.stockId,
        productId: stock?.product_id || "",
        name:
          line.name ||
          products.get(stock?.product_id || "")?.title ||
          stock?.sku ||
          "Selected stock",
        code: line.code || stock?.sku || "",
        unit: line.unit || String(stock?.metadata?.unit || "pcs"),
        quantity: line.quantity,
        received: 0,
      };
      if (index < 0) document.lines.push(next);
      else
        document.lines[index] = {
          ...document.lines[index],
          quantity: line.quantity,
        };
    }
    setDraft(document);
    setError("");
  }
  async function record(action: Operation["action"]) {
    if (lock.current || !draft) return;
    const request = pending || {
      entity,
      operation: crypto.randomUUID(),
      action,
      document: draft,
      ...(action === "arrive"
        ? {
            arrivals: draft.lines.map((line) => ({
              id: line.id,
              quantity: Number(arrivals[line.id] || 0),
            })),
          }
        : {}),
    };
    try {
      localStorage.setItem(cache, JSON.stringify(request));
    } catch {
      setError("Could not retain this transfer identity. Nothing submitted.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setPending(request);
    setError("");
    try {
      const response = await fetch("/api/production/transfers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        if ([400, 403, 404, 409].includes(response.status)) {
          setPending(null);
          localStorage.removeItem(cache);
        }
        throw Error(body.error || "Transfer save not confirmed");
      }
      localStorage.removeItem(cache);
      setPending(null);
      setDraft(body.document);
      setEditingDraft(null);
      setArrivals({});
      setOffset(0);
      setAttempt((value) => value + 1);
      setCompleted(request.operation);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function open(row: Transfer) {
    setDraft(structuredClone(row));
    setArrivals({});
    setError("");
  }
  const locked = disabled || busy || Boolean(pending),
    arriving = draft?.status === "in_transit";
  return (
    <>
      <section className="wf-transfer-list" aria-label="Transfer lifecycle">
        {error && !draft ? (
          <p role="alert">
            {error}
            <Button onClick={() => setAttempt((value) => value + 1)}>
              Retry transfers
            </Button>
          </p>
        ) : null}
        {loading ? <p role="status">Loading transfers…</p> : null}
        {editingDraft ? (
          <p className="wf-tax-callout">
            Adding to {editingDraft.reference}. Select more items below, then
            review the same transfer.
          </p>
        ) : null}
        {rows.map((row) => (
          <button
            className="wf-review-card"
            key={row.id}
            disabled={locked}
            onClick={() => open(row)}
          >
            <div className="wf-review-row">
              <strong>
                {row.reference} · {row.date}
              </strong>
              <small>
                {row.status === "in_transit"
                  ? "In transit"
                  : row.status === "arrived"
                    ? "Arrived"
                    : "Draft"}{" "}
                ›
              </small>
            </div>
            <small>
              {place(row.from)} → {place(row.to)}
            </small>
            <small>
              {row.lines
                .map(
                  (line) =>
                    `${line.name} · ${line.quantity} ${line.unit}${line.received ? ` · ${line.received} arrived` : ""}`,
                )
                .join(" / ")}
            </small>
          </button>
        ))}
        {next !== null ? (
          <Button disabled={loading} onClick={() => setOffset(next)}>
            Earlier transfers
          </Button>
        ) : null}
      </section>
      <InlineTransfers
        entity={entity}
        data={data}
        disabled={locked}
        canMove={canMove}
        onCompose={compose}
        record={async () => false}
        openHistory={openHistory}
        recoveredOperation={completed}
      />
      {draft ? (
        <ProductionFlow
          label={draft.status === "draft" ? "Godown Transfer" : "Transfer"}
          locked={busy}
          onClose={() => setDraft(null)}
        >
          <header className="wf-task-header">
            <button
              disabled={busy}
              aria-label="Back from transfer"
              onClick={() => setDraft(null)}
            >
              <img
                src="/approved/icons/back.svg"
                width="20"
                height="20"
                alt=""
              />
            </button>
            <div>
              <h1>
                {draft.status === "draft" ? "Godown Transfer" : draft.reference}
              </h1>
              <small>
                {place(draft.from)} → {place(draft.to)}
              </small>
            </div>
          </header>
          <div className="pr-flow-body wf-plan-body">
            {error ? (
              <p role="alert">
                {error}
                {!pending ? (
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      if (!draft.revision) {
                        setDraft(null);
                        setCompleted(crypto.randomUUID());
                        setAttempt((value) => value + 1);
                        return;
                      }
                      try {
                        const response = await fetch(
                            `/api/production/transfers?${new URLSearchParams({ entity, id: draft.id })}`,
                            { cache: "no-store" },
                          ),
                          body = await response.json();
                        if (!response.ok || !body.transfers?.[0])
                          throw Error(
                            body.error || "Saved transfer unavailable",
                          );
                        open(body.transfers[0]);
                        setCompleted(crypto.randomUUID());
                      } catch (reason) {
                        setError((reason as Error).message);
                      }
                    }}
                  >
                    {draft.revision
                      ? "Reload saved transfer"
                      : "Reload source inventory"}
                  </Button>
                ) : null}
              </p>
            ) : null}
            {pending ? (
              <section role="status" className="wf-tax-callout">
                Save status not confirmed. Editing is paused; check the original
                request.
                <Button
                  disabled={busy}
                  onClick={() => void record(pending.action)}
                >
                  Check / retry original transfer
                </Button>
              </section>
            ) : null}
            <section className="wf-review-card">
              <div className="wf-review-row">
                <span>From</span>
                <strong>{place(draft.from)}</strong>
              </div>
              <div className="wf-review-row">
                <span>To</span>
                <strong>{place(draft.to)}</strong>
              </div>
              {draft.status === "draft" ? (
                <label className="pr-field">
                  Transfer date
                  <input
                    type="date"
                    disabled={locked}
                    value={draft.date}
                    onChange={(event) =>
                      setDraft({ ...draft, date: event.target.value })
                    }
                  />
                </label>
              ) : (
                <div className="wf-review-row">
                  <span>Status</span>
                  <strong>{arriving ? "In transit" : "Arrived"}</strong>
                </div>
              )}
            </section>
            {arriving ? (
              <p className="wf-tax-callout">
                In transit · unavailable at both locations. Confirm only the
                quantities physically received at {place(draft.to)}.
              </p>
            ) : null}
            {draft.lines.map((line) => (
              <section className="wf-review-card" key={line.id}>
                <strong>{line.name}</strong>
                <small>
                  {line.code || "Code not set"} · {line.quantity} {line.unit}
                  {line.received ? ` · ${line.received} arrived` : ""}
                </small>
                {draft.status === "draft" ? (
                  <label className="pr-field">
                    Move · {line.unit}
                    <input
                      type="number"
                      step="any"
                      min="0"
                      disabled={locked}
                      value={line.quantity}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          lines: draft.lines.map((item) =>
                            item.id === line.id
                              ? {
                                  ...item,
                                  quantity: Number(event.target.value),
                                }
                              : item,
                          ),
                        })
                      }
                    />
                  </label>
                ) : arriving && line.received < line.quantity ? (
                  <label className="pr-field">
                    Received · {line.unit}
                    <input
                      aria-label={`Received ${line.code || line.name}`}
                      type="number"
                      min="0"
                      max={line.quantity - line.received}
                      step="any"
                      disabled={locked}
                      value={arrivals[line.id] || ""}
                      placeholder={`Up to ${line.quantity - line.received}`}
                      onChange={(event) =>
                        setArrivals({
                          ...arrivals,
                          [line.id]: event.target.value,
                        })
                      }
                    />
                  </label>
                ) : null}
              </section>
            ))}
            {draft.status === "draft" ? (
              <Button
                disabled={locked}
                onClick={() => {
                  setEditingDraft(draft);
                  setDraft(null);
                  setCompleted(crypto.randomUUID());
                }}
              >
                ＋ Add items from inventory
              </Button>
            ) : null}
            <p className="wf-caption">
              {draft.status === "draft"
                ? "A saved draft does not reserve or move stock. Confirm transfer records dispatch, not destination availability."
                : "Original identifiers, reservations and quality holds are retained. Partial arrivals leave the remaining stock in transit."}
            </p>
          </div>
          <footer className="wf-action-bar">
            {draft.status === "draft" ? (
              <>
                <Button
                  variant="primary"
                  disabled={
                    locked ||
                    !canMove ||
                    draft.lines.some(
                      (line) =>
                        !Number.isFinite(line.quantity) || line.quantity <= 0,
                    )
                  }
                  onClick={() => void record("dispatch")}
                >
                  Confirm transfer
                </Button>
                <Button
                  disabled={locked || !canMove}
                  onClick={() => void record("save")}
                >
                  Save draft
                </Button>
              </>
            ) : arriving ? (
              <Button
                variant="primary"
                disabled={
                  locked ||
                  !canMove ||
                  !draft.lines.some((line) => number(arrivals[line.id]) > 0) ||
                  draft.lines.some(
                    (line) =>
                      !Number.isFinite(Number(arrivals[line.id] || 0)) ||
                      Number(arrivals[line.id] || 0) < 0 ||
                      Number(arrivals[line.id] || 0) >
                        line.quantity - line.received,
                  )
                }
                onClick={() => void record("arrive")}
              >
                Confirm arrival
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setDraft(null)}>
                Back to transfers
              </Button>
            )}
          </footer>
        </ProductionFlow>
      ) : null}
    </>
  );
}
