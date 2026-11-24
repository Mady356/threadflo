"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Plus, ChevronRight } from "lucide-react";
import { Button, SearchInput } from "../ui";
import { PrimaryActionBar, QuantityInput } from "../foundation";
import { emptyOrder, type ProductionOrder } from "@/lib/production/orders";
import { ProductionFlow } from "./ProductionFlow";
import { ProductionSourceEvidence } from "../sales/ProductionSourceEvidence";
import { DemandPlanning } from "./DemandPlanning";
import type { UnplannedOrder } from "@/lib/production/demand-planning";
import {
  filterPlanOrders,
  planWorkLabel,
  validProductionPlan,
} from "@/lib/production/plan-work-state";
import { ApprovedIcon } from "../ApprovedIcon";
import { ProductionPlanRecord } from "./ProductionPlanRecord";
import { validPlanHistory } from "@/lib/production/plan-history";
import "./production-plan-list.css";
const PlanScanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);

export async function orderJSON(url: string, body?: unknown) {
  const response = await fetch(
    url,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const data = await response.json();
  if (!response.ok)
    throw Error(data.error || "Production planning unavailable");
  return data;
}
type Pending = UnplannedOrder;
export function ProductionOrders({
  entity,
  user,
  canWrite,
  onIssue,
}: {
  entity: string;
  user: string;
  canWrite: boolean;
  onIssue: (order: ProductionOrder) => void;
}) {
  const params = useSearchParams(),
    wanted = params.get("sourceOrder") || "";
  const wantedPlan = params.get("order") || "";
  const linkedSource = params.get("sourceOrderFilter") || "";
  const recorded = params.get("records") === "1";
  const linkedSourceRef = useRef(linkedSource);
  linkedSourceRef.current = linkedSource;
  const [linkedNext, setLinkedNext] = useState<number | null>(null),
    [linkedLoading, setLinkedLoading] = useState(false);
  const [scanningPlan, setScanningPlan] = useState(false);
  const openedPlan = useRef("");
  const [demandOpen, setDemandOpen] = useState(false),
    [demandSource, setDemandSource] = useState("");
  const resumeDemand = useCallback(() => setDemandOpen(true), []);
  useEffect(() => {
    if (!wantedPlan || openedPlan.current === wantedPlan) return;
    try {
      if (
        localStorage.getItem(`threadflo:production-order:v1:${user}:${entity}`)
      ) {
        setError(
          "Resolve the retained planning confirmation before opening another record.",
        );
        return;
      }
    } catch {
      setError("Planning recovery storage unavailable.");
      return;
    }
    const controller = new AbortController();
    void fetch(
      `/api/production/orders?${new URLSearchParams({ entity, id: wantedPlan })}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Production Order unavailable");
        if (
          !Array.isArray(body.orders) ||
          body.orders.length !== 1 ||
          !validProductionPlan(body.orders[0], entity) ||
          body.orders[0].id !== wantedPlan
        )
          throw Error("The original Production Order could not be verified.");
        if (!controller.signal.aborted) {
          setDraft(body.orders[0]);
          setView("detail");
          openedPlan.current = wantedPlan;
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [wantedPlan, entity, user]);
  const [orders, setOrders] = useState<ProductionOrder[]>([]),
    [pending, setPending] = useState<Pending[]>([]),
    [query, setQuery] = useState(""),
    [draft, setDraft] = useState<ProductionOrder | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [request, setRequest] = useState<any>(null),
    [refresh, setRefresh] = useState(0);
  const [view, setView] = useState<"detail" | "editor" | "choose" | "plan">(
      "choose",
    ),
    [source, setSource] = useState<Pending | null>(null),
    [historyOffset, setHistoryOffset] = useState(0),
    [historyNext, setHistoryNext] = useState<number | null>(null),
    [historyError, setHistoryError] = useState(""),
    [historyLoading, setHistoryLoading] = useState(false),
    [historyFor, setHistoryFor] = useState(""),
    [history, setHistory] = useState<
      { id: string; reference: string; status: string }[]
    >([]);
  const lock = useRef(false),
    opened = useRef(""),
    cache = `threadflo:production-order:v1:${user}:${entity}`;
  const newItem = () => ({
    id: crypto.randomUUID(),
    description: "",
    quantity: 1,
    unit: "pcs",
    instructions: { text: "", version: 1, attachmentIds: [] as string[] },
  });
  useEffect(() => {
    setHistoryOffset(0);
    setHistory([]);
    setHistoryError("");
    setHistoryNext(null);
    setHistoryFor("");
  }, [draft?.id, view]);
  useEffect(() => {
    try {
      const body = JSON.parse(localStorage.getItem(cache) || "null"),
        saved = JSON.parse(localStorage.getItem(cache + ":draft") || "null");
      if (body?.entity === entity) {
        setRequest(body);
        setDraft(body.order || body.planDraft || null);
        setView("editor");
      } else if (saved?.draft?.entity === entity) {
        setDraft(saved.draft);
        setSource(saved.source || null);
        setView(saved.source ? "plan" : "editor");
      }
    } catch {
      setError("Device recovery storage unavailable");
    }
  }, [cache, entity]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setOrders([]);
    setPending([]);
    setLinkedNext(null);
    setLinkedLoading(false);
    void orderJSON(
      `/api/production/orders?${new URLSearchParams({ entity, ...(linkedSource ? { sourceOrder: linkedSource } : {}) })}`,
    )
      .then((body) => {
        if (
          !Array.isArray(body.orders) ||
          !body.orders.every((order: unknown) =>
            validProductionPlan(order, entity),
          ) ||
          !Array.isArray(body.pending) ||
          body.pending.some(
            (row: unknown) =>
              !row ||
              typeof row !== "object" ||
              !("lines" in row) ||
              !Array.isArray(row.lines),
          )
        )
          throw Error(
            "Production plans could not be verified. No records or balances changed.",
          );
        if (active) {
          setOrders(body.orders);
          setPending(body.pending);
          setLinkedNext(body.next ?? null);
        }
      })
      .catch((reason) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entity, refresh, linkedSource]);
  const plan = useCallback(
    (row: Pending) => {
      if (row.sourceKind === "order") {
        setDraft(null);
        setDemandSource(row.id);
        setDemandOpen(true);
        setError("");
        return;
      }
      const order = emptyOrder(entity);
      order.name = row.customer;
      order.workType = "Manufacturing";
      order.due = row.neededBy || "";
      order.items = row.lines.map((line) => ({
        id: crypto.randomUUID(),
        description: line.name,
        quantity: line.quantity,
        unit: line.unit,
        instructions: {
          text: line.instructions || "",
          version: line.instructionVersion || 1,
          attachmentIds: [],
          sourceLineId: line.id,
          sourceRevision: row.revision,
        },
      }));
      setSource(row);
      setDraft(order);
      setView("plan");
      setError("");
    },
    [entity],
  );
  useEffect(() => {
    if (!wanted || opened.current === wanted || loading) return;
    const row = pending.find(
      (row) => row.sourceKind === "order" && row.id === wanted,
    );
    if (row) {
      opened.current = wanted;
      plan(row);
    } else {
      const existing = orders.find((order) => order.sourceOrderId === wanted);
      if (existing) {
        opened.current = wanted;
        setDraft(existing);
        setView("detail");
      }
    }
  }, [wanted, loading, pending, orders, plan]);
  useEffect(() => {
    if (!draft?.revision || view !== "detail") {
      setHistory([]);
      return;
    }
    let live = true;
    setHistoryLoading(true);
    setHistoryError("");
    void orderJSON(
      `/api/production/orders/history?entity=${entity}&id=${draft.id}&offset=${historyOffset}`,
    )
      .then((body) => {
        if (!validPlanHistory(body, historyOffset))
          throw Error(
            "Linked work could not be verified. No work status is inferred.",
          );
        if (live) {
          setHistoryFor(draft!.id);
          setHistory((old) =>
            historyOffset
              ? [
                  ...old,
                  ...(body.jobs || []).filter(
                    (job: any) => !old.some((prior) => prior.id === job.id),
                  ),
                ]
              : body.jobs || [],
          );
          setHistoryNext(body.next ?? null);
        }
      })
      .catch((reason) => {
        if (live) setHistoryError(reason.message);
      })
      .finally(() => {
        if (live) setHistoryLoading(false);
      });
    return () => {
      live = false;
    };
  }, [draft?.id, draft?.revision, view, entity, historyOffset, refresh]);
  async function save(body: any) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      localStorage.setItem(cache, JSON.stringify(body));
      setRequest(body);
      const result = await orderJSON("/api/production/orders", body);
      localStorage.removeItem(cache);
      localStorage.removeItem(cache + ":draft");
      setRequest(null);
      setDraft(result.order);
      setView("detail");
      setSource(null);
      setRefresh((value) => value + 1);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function change(fn: (value: ProductionOrder) => void) {
    if (request || !draft || busy) return;
    const next = structuredClone(draft);
    fn(next);
    setDraft(next);
  }
  function retain() {
    if (!draft) return;
    try {
      localStorage.setItem(cache + ":draft", JSON.stringify({ draft, source }));
      setDraft(null);
      setError("");
    } catch {
      setError("Could not retain this draft. Keep it open.");
    }
  }
  const q = query.trim().toLowerCase(),
    visibleOrders = filterPlanOrders(orders, query, recorded);
  const submit = () =>
    source
      ? save({
          entity,
          ...(source.sourceKind === "order"
            ? {
                sourceOrderId: source.id,
                sourceRevision: source.revision,
                workType: draft!.workType,
              }
            : { sourceVisitId: source.id }),
          operationId: crypto.randomUUID(),
          planDraft: draft,
        })
      : save({ entity, operationId: crypto.randomUUID(), order: draft });
  return (
    <section
      className="pr-orders production-plan-list"
      data-figma-node="2464:15970"
    >
      <DemandPlanning
        entity={entity}
        user={user}
        orders={pending}
        open={demandOpen}
        initialOrder={demandSource || (params.get("sourceContext") === "fulfilment" ? wanted : "")}
        canWrite={canWrite}
        fulfilmentEntry={params.get("sourceContext") === "fulfilment"}
        onOpen={resumeDemand}
        onClose={() => {
          setDemandOpen(false);
          setDemandSource("");
        }}
        onCreated={() => setRefresh((value) => value + 1)}
        onIssue={onIssue}
      />
      <div className="tf-approved-context-search">
        <ApprovedIcon name="search" />
        <input
          aria-label="Search active production orders"
          placeholder={
            recorded
              ? "Search recorded production orders"
              : "Search active production orders"
          }
          value={query}
          maxLength={100}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="button"
          aria-label="Scan Production Order reference"
          onClick={() => setScanningPlan(true)}
        >
          <ApprovedIcon name="scan" />
        </button>
      </div>
      {scanningPlan ? (
        <PlanScanner
          open
          title="Scan Production Order reference"
          manualPlaceholder="Type the Production Order reference"
          onClose={() => setScanningPlan(false)}
          onScanValue={async (value) => {
            setQuery(value.trim().slice(0, 100));
            setScanningPlan(false);
            return true;
          }}
        />
      ) : null}
      {error ? (
        <p role="alert" className="pr-warning">
          {error}
          <Button
            variant="navigation"
            disabled={loading}
            onClick={() => setRefresh((value) => value + 1)}
          >
            Retry Production Orders
          </Button>
        </p>
      ) : null}
      {request ? (
        <div className="pr-card">
          <p>
            Save status not confirmed. Retry the original request before
            editing.
          </p>
          <Button disabled={busy} onClick={() => void save(request)}>
            Check / retry original save
          </Button>
        </div>
      ) : null}
      {loading ? <p role="status">Loading production plans…</p> : null}
      <div className="production-plan-records">
        <h2>
          {recorded ? "Recorded Production Orders" : "Active Production Orders"}
        </h2>
        {visibleOrders.map((order) => (
          <button
            className="pr-plan-record-card"
            key={order.id}
            onClick={() => {
              setSource(null);
              setDraft(structuredClone(order));
              setView("detail");
            }}
          >
            <span className="pr-plan-record-top">
              <span>
                {order.name || order.items[0]?.description || order.reference}
              </span>
              <small>{order.reference} ›</small>
            </span>
            <small>
              {order.sourceReference ||
                [
                  ...new Set(
                    order.sourceAllocations?.map((row) => row.reference) || [],
                  ),
                ].join(" / ") ||
                "For stock"}{" "}
              ·{" "}
              {order.items
                .map((item) => `${item.quantity} ${item.unit}`)
                .join(" / ")}{" "}
              · {planWorkLabel(order)}
            </small>
          </button>
        ))}
        {!loading && !error && !visibleOrders.length ? (
          <p className="pr-list-empty">
            {q
              ? "No matching Production Orders."
              : recorded
                ? "No recorded Production Orders."
                : "No active Production Orders."}
          </p>
        ) : null}
        {linkedNext !== null ? (
          <Button
            variant="navigation"
            disabled={linkedLoading}
            onClick={async () => {
              const source = linkedSource;
              setLinkedLoading(true);
              try {
                const body = await orderJSON(
                  `/api/production/orders?${new URLSearchParams({ entity, sourceOrder: source, offset: String(linkedNext) })}`,
                );
                if (linkedSourceRef.current === source) {
                  setOrders((rows) => [
                    ...new Map(
                      [...rows, ...body.orders].map((row) => [row.id, row]),
                    ).values(),
                  ]);
                  setLinkedNext(body.next ?? null);
                }
              } catch (e) {
                if (linkedSourceRef.current === source)
                  setError((e as Error).message);
              } finally {
                if (linkedSourceRef.current === source) setLinkedLoading(false);
              }
            }}
          >
            Earlier linked plans
          </Button>
        ) : null}
      </div>
      <PrimaryActionBar className="production-plan-list-dock">
        <Button
          variant="primary"
          disabled={!canWrite || busy || Boolean(request)}
          onClick={() => {
            const order = emptyOrder(entity);
            order.items = [newItem()];
            setSource(null);
            setDraft(order);
            setView("choose");
          }}
        >
          New Production Order
        </Button>
      </PrimaryActionBar>
      {draft &&
      view === "detail" &&
      (draft.sourceOrderId || draft.sourceAllocations?.length) ? (
        <ProductionPlanRecord
          order={draft}
          entity={entity}
          history={historyFor === draft.id ? history : []}
          verified={historyFor === draft.id}
          loading={historyLoading}
          error={historyError}
          next={historyNext}
          busy={busy}
          canIssue={canWrite && !request}
          onClose={() => setDraft(null)}
          onIssue={() => {
            setDraft(null);
            onIssue(draft);
          }}
          onMore={() => setHistoryOffset(historyNext!)}
          onRetry={() => {
            setHistoryOffset(0);
            setRefresh((value) => value + 1);
          }}
        />
      ) : draft ? (
        <ProductionFlow
          label="Production Order"
          locked={busy}
          onClose={() => setDraft(null)}
        >
          <header className="wf-task-header">
            <button
              aria-label="Back to Production Orders"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              <svg
                width="21"
                height="21"
                viewBox="0 0 21 21"
                fill="none"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M13.125 5.25L7.875 10.5L13.125 15.75M7.875 10.5H18.375"
                  stroke="#6A5F6D"
                  strokeWidth="1.575"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <h1>
              {view === "plan" ? "Plan from Sales Order" : "Production Order"}
            </h1>
          </header>
          <div className="pr-flow-body wf-plan-body">
            {error ? (
              <p role="alert" className="pr-warning">
                {error}
              </p>
            ) : null}
            {view === "choose" ? (
              <>
                <h2>Plan from</h2>
                <Button
                  onClick={() => {
                    setDraft(null);
                    setDemandSource("");
                    setDemandOpen(true);
                  }}
                >
                  From Sales Orders
                </Button>
                {pending.map((row) => (
                  <Button key={row.id} onClick={() => plan(row)}>
                    {row.customer} · {row.reference || "Earlier customer work"}
                  </Button>
                ))}
                <Button onClick={() => setView("editor")}>For stock</Button>
              </>
            ) : view === "detail" ? (
              <>
                <section className="wf-review-card">
                  <div className="wf-review-row">
                    <span>{draft.name || draft.items[0]?.description}</span>
                    <small>{draft.reference}</small>
                  </div>
                  <small>
                    {draft.sourceReference || "For stock"} · {draft.workType}
                  </small>
                  {draft.sourceOrderId ? (
                    <Link href={`/sales/orders?id=${draft.sourceOrderId}`}>
                      View Sales Order
                    </Link>
                  ) : null}
                </section>
                <section className="wf-review-card">
                  {draft.items.map((item) => (
                    <div className="wf-plan-item" key={item.id}>
                      <strong>{item.description}</strong>
                      <div className="wf-review-row">
                        <span>
                          {item.quantity} {item.unit}
                        </span>
                        {!draft.sourceVisitId && !draft.sourceOrderId ? (
                          <Button
                            disabled={!canWrite || Boolean(request)}
                            onClick={() => setView("editor")}
                          >
                            Edit
                          </Button>
                        ) : null}
                      </div>
                      <small>
                        {item.instructions.text || "No additional instructions"}
                      </small>
                      <details>
                        <summary>Photos &amp; instructions</summary>
                        <p>
                          {item.instructions.text || "No instructions recorded"}
                        </p>
                        <ProductionSourceEvidence
                          entity={entity}
                          plan={draft.id}
                          item={item}
                        />
                        {item.instructions.attachmentIds.map((id) => (
                          <a
                            key={id}
                            href={`/api/production/orders/media?entity=${entity}&order=${draft.id}&id=${id}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open private instruction
                          </a>
                        ))}
                      </details>
                    </div>
                  ))}
                </section>
                <section className="wf-review-card">
                  <strong>Work linked to this plan</strong>
                  {history.map((job) => (
                    <Link
                      key={job.id}
                      href={`/production?job=${job.id}&entity=${entity}`}
                    >
                      {job.reference} · {job.status} · View issue / receipt
                      history
                    </Link>
                  ))}
                  {historyLoading ? (
                    <small role="status">Loading linked work…</small>
                  ) : null}
                  {historyError ? <p role="alert">{historyError}</p> : null}
                  {historyNext !== null ? (
                    <Button
                      disabled={historyLoading}
                      onClick={() => setHistoryOffset(historyNext)}
                    >
                      Earlier linked work
                    </Button>
                  ) : null}
                  {!history.length && !historyLoading && !historyError ? (
                    <small>No recorded handovers found.</small>
                  ) : null}
                </section>
              </>
            ) : (
              <>
                {source ? (
                  <section className="wf-review-card">
                    <strong>
                      From {source.reference || "customer work"} ·{" "}
                      {source.customer}
                    </strong>
                    <small>Source revision {source.revision}</small>
                    {source.sourceKind === "order" ? (
                      <Link href={`/sales/orders?id=${source.id}`}>
                        View Sales Order
                      </Link>
                    ) : null}
                  </section>
                ) : null}
                <label className="pr-field">
                  Order name (optional)
                  <input
                    value={draft.name}
                    disabled={Boolean(request) || Boolean(source)}
                    maxLength={200}
                    onChange={(event) =>
                      change((order) => {
                        order.name = event.target.value;
                      })
                    }
                  />
                </label>
                <label className="pr-field">
                  Work type
                  <input
                    value={draft.workType}
                    disabled={Boolean(request)}
                    maxLength={120}
                    onChange={(event) =>
                      change((order) => {
                        order.workType = event.target.value;
                      })
                    }
                  />
                </label>
                {draft.items.map((item, index) => (
                  <fieldset
                    disabled={Boolean(request) || Boolean(source)}
                    className="wf-review-card"
                    key={item.id}
                  >
                    <label className="pr-field">
                      Unit
                      <select
                        value={item.unit}
                        onChange={(event) =>
                          change((order) => {
                            order.items[index].unit = event.target.value;
                          })
                        }
                      >
                        {["pcs", "m", "kg", "sets"].map((unit) => (
                          <option key={unit}>{unit}</option>
                        ))}
                      </select>
                    </label>
                    <label className="pr-field">
                      Item
                      <input
                        value={item.description}
                        onChange={(event) =>
                          change((order) => {
                            order.items[index].description = event.target.value;
                          })
                        }
                      />
                    </label>
                    <QuantityInput
                      label={`Quantity · ${item.unit}`}
                      value={item.quantity}
                      onChange={(event) =>
                        change((order) => {
                          order.items[index].quantity = Number(
                            event.target.value,
                          );
                        })
                      }
                    />
                    <label className="pr-field">
                      Instructions
                      <textarea
                        value={item.instructions.text}
                        onChange={(event) =>
                          change((order) => {
                            order.items[index].instructions.text =
                              event.target.value;
                            order.items[index].instructions.version++;
                          })
                        }
                      />
                    </label>
                  </fieldset>
                ))}
                {!source ? (
                  <Button
                    disabled={Boolean(request)}
                    onClick={() =>
                      change((order) => {
                        order.items.push(newItem());
                      })
                    }
                  >
                    <Plus size={16} />
                    Add item
                  </Button>
                ) : null}
              </>
            )}
          </div>
          {view !== "choose" ? (
            <footer className="wf-action-bar">
              {view === "detail" ? (
                <>
                  <Button
                    variant="primary"
                    disabled={
                      busy ||
                      Boolean(request) ||
                      !canWrite ||
                      draft.status !== "planned"
                    }
                    onClick={() => {
                      setDraft(null);
                      onIssue(draft);
                    }}
                  >
                    Create Job Issue
                  </Button>
                  <Button onClick={() => setDraft(null)}>
                    Back to Production Orders
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="primary"
                    disabled={
                      !canWrite ||
                      busy ||
                      Boolean(request) ||
                      !draft.workType.trim()
                    }
                    onClick={() => void submit()}
                  >
                    {busy
                      ? "Saving…"
                      : draft.revision
                        ? "Save Production Order"
                        : "Create Production Order"}
                  </Button>
                  <Button disabled={busy || Boolean(request)} onClick={retain}>
                    Save draft
                  </Button>
                </>
              )}
            </footer>
          ) : null}
        </ProductionFlow>
      ) : null}
    </section>
  );
}
