"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Button, SearchInput, Sheet, TaskHeader } from "../ui";
import { QuantityInput } from "../foundation";
import {
  blankJob,
  type Job,
  type Stock,
  type Command,
} from "@/lib/production/workspace";
import type { ProductionOrder } from "@/lib/production/orders";
import type { ProductionData } from "./useProduction";
import { orderJSON } from "./ProductionOrders";
import { AddWorkerForm } from "./WorkerViews";
import { getProductDisplayCode } from "@/lib/business-product-codes";
import { ProductionFlow } from "./ProductionFlow";
import { workerUnavailable } from "@/lib/production/workers";
import { validProductionPlan } from "@/lib/production/plan-work-state";
import { nextMaterialItem } from "@/lib/production/material-item-selection";
import { ApprovedIcon } from "../ApprovedIcon";
import { planningDate } from "./DirectDemandPlan";
import "./job-issue-entry.css";
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (m) => m.ProductCodeScannerDialog,
  ),
);
export function JobIssueComposer({
  entity,
  user,
  data,
  initialOrder,
  initialJob,
  disabled,
  command,
  onClose,
  onSaved,
}: {
  entity: string;
  user: string;
  data: ProductionData;
  initialOrder?: ProductionOrder;
  initialJob?: Job;
  disabled: boolean;
  command: (c: Command) => Promise<any>;
  onClose: () => void;
  onSaved: (job: Job) => void;
}) {
  const [job, setJob] = useState<Job>(() => {
    const j = initialJob
      ? structuredClone(initialJob)
      : blankJob(crypto.randomUUID(), entity, new Date().toISOString());
    j.orderGroups ||= [];
    j.issueDate ||= new Date().toLocaleDateString("en-CA");
    if (
      initialOrder &&
      !j.orderGroups.some((g) => g.orderId === initialOrder.id)
    ) {
      j.orderGroups.push({
        id: crypto.randomUUID(),
        orderId: initialOrder.id,
        orderRevision: initialOrder.revision,
        snapshot: initialOrder,
      });
      j.process ||= initialOrder.workType;
      // A PRD preference is not an issue. Suggest only an actual active worker
      // currently present in this scoped directory; confirmation stays manual.
      if (!initialJob && !j.worker && initialOrder.preferredWorkerId) {
        const preferred = data.workers.find(
          (worker) =>
            worker.id === initialOrder.preferredWorkerId &&
            !workerUnavailable(worker),
        );
        if (preferred) j.worker = preferred.id;
      }
    }
    return j;
  });
  const [orders, setOrders] = useState<ProductionOrder[]>([]),
    [error, setError] = useState(""),
    [picker, setPicker] = useState<string | null>(null),
    [query, setQuery] = useState(""),
    [scan, setScan] = useState(false),
    [stocks, setStocks] = useState<Stock[]>([]),
    [products, setProducts] = useState<any[]>([]),
    [loading, setLoading] = useState(false),
    [workerQuery, setWorkerQuery] = useState(""),
    [workers, setWorkers] = useState<any[]>(data.workers || []),
    [newWorker, setNewWorker] = useState(false),
    [next, setNext] = useState<number | null>(null),
    [offset, setOffset] = useState(0);
  const [planQuery, setPlanQuery] = useState(""),
    [planPicker, setPlanPicker] = useState(false),
    [planScan, setPlanScan] = useState(false),
    [plansLoading, setPlansLoading] = useState(true),
    [plansIssue, setPlansIssue] = useState(""),
    [planAttempt, setPlanAttempt] = useState(0),
    [dateField, setDateField] = useState<"issueDate" | "due" | null>(null);
  const focus = useRef<Record<string, HTMLInputElement | null>>({}),
    saving = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [restored, setRestored] = useState(false);
  const cache = `threadflo:issue-composer:v1:${user}:${entity}`;
  useEffect(() => {
    if (initialJob || initialOrder) {
      setRestored(true);
      return;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(cache) || "null");
      if (saved?.entity === entity && saved.status === "draft") setJob(saved);
    } catch {
      setError("Device draft storage unavailable");
    }
    setRestored(true);
  }, [cache, entity, initialJob, initialOrder]);
  useEffect(() => {
    if (!restored) return;
    try {
      localStorage.setItem(cache, JSON.stringify(job));
    } catch {
      setError("Device draft storage unavailable. Save draft before leaving.");
    }
  }, [job, cache, restored]);
  useEffect(() => {
    let active = true;
    setPlansLoading(true);
    setPlansIssue("");
    void orderJSON(
      `/api/production/orders?entity=${encodeURIComponent(entity)}`,
    )
      .then((b) => {
        if (
          !Array.isArray(b.orders) ||
          !b.orders.every((value: unknown) =>
            validProductionPlan(value, entity),
          )
        )
          throw Error(
            "Production Orders could not be verified. Retry before choosing a plan.",
          );
        if (active) setOrders(b.orders);
      })
      .catch((e) => {
        if (active) setPlansIssue(e.message);
      })
      .finally(() => {
        if (active) setPlansLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entity, planAttempt]);
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void fetch(
        `/api/production/workers/search?${new URLSearchParams({ entity, q: workerQuery })}`,
        { signal: abort.signal, cache: "no-store" },
      )
        .then(async (r) => {
          const b = await r.json();
          if (!r.ok) throw Error(b.error);
          if (!Array.isArray(b.workers))
            throw Error(
              "Workers could not be read. Retry before confirming a handover.",
            );
          if (!abort.signal.aborted)
            setWorkers((current) =>
              Array.from(
                new Map(
                  [
                    ...current.filter((w) => w.id === job.worker),
                    ...b.workers,
                  ].map((w) => [w.id, w]),
                ).values(),
              ),
            );
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(e.message);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [entity, workerQuery, job.worker]);
  useEffect(() => {
    if (!picker || !job.source) return;
    const abort = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      void fetch(
        `/api/production/stock/search?${new URLSearchParams({ entity, location: job.source, q: query, offset: String(offset) })}`,
        { signal: abort.signal, cache: "no-store" },
      )
        .then(async (r) => {
          const b = await r.json();
          if (!r.ok) throw Error(b.error);
          if (!abort.signal.aborted) {
            setStocks((current) =>
              offset ? [...current, ...b.stocks] : b.stocks,
            );
            setProducts((current) =>
              Array.from(
                new Map(
                  [...current, ...b.products].map((p) => [p.id, p]),
                ).values(),
              ),
            );
            setNext(b.next);
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(e.message);
        })
        .finally(() => {
          if (!abort.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [entity, picker, job.source, query, offset]);
  function edit(fn: (j: Job) => void) {
    if (disabled || saving.current) return;
    setJob((current) => {
      const j = structuredClone(current);
      fn(j);
      return j;
    });
  }
  function addStock(stock: Stock, groupId: string) {
    const selection = nextMaterialItem(
      job,
      groupId,
      stock.id,
      job.receiptWorkflowVersion === 2 || (!initialJob && job.revision === 0),
    );
    if ("existingId" in selection) {
      setPicker(null);
      requestAnimationFrame(() => focus.current[selection.existingId]?.focus());
      return;
    }
    const product =
      products.find((p) => p.id === stock.product_id) ||
      data.products.find((p) => p.id === stock.product_id);
    edit((j) => {
      j.inputs.push({
        id: crypto.randomUUID(),
        stockId: stock.id,
        productId: stock.product_id,
        name: product?.title || stock.sku,
        code: getProductDisplayCode(product || {}),
        unit: stock.metadata.unit || "pcs",
        quantity: 0,
        used: 0,
        unused: 0,
        scrap: 0,
        loss: 0,
        orderGroupId: groupId,
        ...selection,
      });
    });
    setPicker(null);
  }
  async function scanned(code: string) {
    if (!picker || !job.source) {
      setError("Choose the source location first");
      return false;
    }
    const b = await orderJSON(
      `/api/production/stock/search?${new URLSearchParams({ entity, location: job.source, q: code })}`,
    );
    const matches = b.stocks.filter((s: Stock) =>
      [s.barcode, s.sku, s.metadata.receiptOutputReference].includes(code),
    );
    if (!matches.length) {
      setError(
        "Code not available at this source. Check its location, condition and remaining quantity.",
      );
      return false;
    }
    setProducts((current) =>
      Array.from(
        new Map([...current, ...b.products].map((p) => [p.id, p])).values(),
      ),
    );
    // A shared barcode can span receipt cohorts. Never silently choose one source.
    if (matches.length > 1) {
      setStocks(matches);
      setQuery(code);
      setScan(false);
      setError(
        "Several source quantities share this code. Select the source to hand over.",
      );
      return true;
    }
    setStocks((current) => [
      ...current.filter((s) => s.id !== matches[0].id),
      matches[0],
    ]);
    addStock(matches[0], picker);
    setScan(false);
    return true;
  }
  async function save(confirm = false) {
    if (saving.current || disabled) return;
    setError("");
    if (
      !confirm &&
      !initialJob &&
      job.revision === 0 &&
      (!job.worker || !job.orderGroups?.length)
    ) {
      // An incomplete local draft is not a Job Issue or an inventory event.
      // Keep its original identity and entries in the existing recovery cache.
      try {
        localStorage.setItem(cache, JSON.stringify(job));
        onClose();
      } catch {
        setError(
          "Device draft storage unavailable. Keep this screen open and retry saving.",
        );
      }
      return;
    }
    const document = structuredClone(job);
    document.inputs = document.inputs.filter((i) => i.quantity > 0);
    if (!initialJob && document.revision === 0) {
      document.receiptMode = "grouped";
      document.receiptReconciliation = "incremental";
      document.receiptWorkflowVersion = 2;
    }
    if (!document.orderGroups?.length) {
      setError("Choose a Production Order");
      return;
    }
    if (confirm && !document.inputs.length) {
      setError(
        "Enter the quantities physically handed over before confirming.",
      );
      return;
    }
    if (
      confirm &&
      document.receiptWorkflowVersion === 2 &&
      document.inputs.some((input) => !input.orderItemId)
    ) {
      setError(
        "Choose the original planned item for every material allocation before confirming.",
      );
      return;
    }
    saving.current = true;
    setSubmitting(true);
    try {
      const result = await command({
        id: job.id,
        revision: job.revision,
        operationId: crypto.randomUUID(),
        action: "save",
        document,
        payload: {},
      });
      if (!result?.job) {
        setError(
          "Save not confirmed. Go back to check the original save status; your entries are retained.",
        );
        return;
      }
      setJob(result.job);
      if (confirm) {
        const issued = await command({
          id: result.job.id,
          revision: result.job.revision,
          operationId: crypto.randomUUID(),
          action: "issue",
          payload: {},
        });
        if (!issued?.job) {
          setError(
            "Draft saved. Handover not confirmed: go back to check the original operation before retrying.",
          );
          return;
        }
        localStorage.removeItem(cache);
        onSaved(issued.job);
      } else {
        localStorage.removeItem(cache);
        onSaved(result.job);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      saving.current = false;
      setSubmitting(false);
    }
  }
  const locations = data.locations.filter(
    (l) => l.company_entity_id === entity,
  );
  const eligiblePlans = orders.filter(
    (order) =>
      order.status === "planned" &&
      !job.orderGroups?.some((group) => group.orderId === order.id),
  );
  function choosePlan(order: ProductionOrder) {
    if (
      plansLoading ||
      plansIssue ||
      !validProductionPlan(order, entity) ||
      !eligiblePlans.some((value) => value.id === order.id)
    )
      return;
    edit((value) => {
      value.orderGroups!.push({
        id: crypto.randomUUID(),
        orderId: order.id,
        orderRevision: order.revision,
        snapshot: structuredClone(order),
      });
      value.process ||= order.workType;
    });
    setPlanPicker(false);
    setPlanQuery("");
  }
  return (
    <ProductionFlow
      consolidated
      className="production-issue-entry"
      label="Job Issue"
      locked={submitting}
      onClose={onClose}
    >
      <TaskHeader
        title="Job Issue"
        backIcon="people"
        onBack={onClose}
        disabled={submitting}
      />
      <div className="production-issue-content" data-figma-node="2464:15949">
        {error ? (
          <p role="alert" className="pr-warning">
            {error}
          </p>
        ) : null}
        <label className="production-issue-field">
          <span>Issue name</span>
          <input
            aria-label="Issue name"
            value={job.name || ""}
            maxLength={200}
            disabled={disabled}
            onChange={(event) =>
              edit((value) => {
                value.name = event.target.value;
              })
            }
          />
        </label>
        <div className="production-issue-field">
          <label htmlFor="issue-karigar">Karigar</label>
          <select
            id="issue-karigar"
            aria-label="Karigar"
            disabled={disabled}
            value={job.worker}
            onChange={(e) => {
              if (e.target.value === "__new") setNewWorker(true);
              else
                edit((j) => {
                  j.worker = e.target.value;
                });
            }}
          >
            <option value="">Choose karigar</option>
            {workers
              .filter((w) => !workerUnavailable(w))
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                  {Array.isArray(w.metadata?.workTypes) &&
                  w.metadata.workTypes.length
                    ? ` · ${w.metadata.workTypes.join(" / ")}`
                    : ""}
                </option>
              ))}
            {data.permissions?.createWorker !== false ? (
              <option value="__new">+ New karigar…</option>
            ) : null}
          </select>
        </div>
        {workers.length >= 50 || workerQuery ? (
          <details>
            <summary className="pr-inline-action">Find another karigar</summary>
            <SearchInput
              value={workerQuery}
              onChange={setWorkerQuery}
              placeholder="Find karigar by name or phone"
            />
          </details>
        ) : null}
        {newWorker ? (
          <AddWorkerForm
            types={[
              "Embroidery",
              "Stitching",
              "Dyeing",
              "Finishing",
              "Alteration",
            ]}
            disabled={disabled}
            create={async (value) => {
              const result = await command({
                id: crypto.randomUUID(),
                revision: 0,
                operationId: crypto.randomUUID(),
                action: "worker",
                payload: { ...value, workType: value.workTypes[0] },
              });
              if (result?.worker) {
                setWorkers((w) => [...w, result.worker]);
                edit((j) => {
                  j.worker = result.worker.id;
                });
                setNewWorker(false);
              }
            }}
          />
        ) : null}
        <section className="production-issue-dates">
          <div>
            <Button
              variant="navigation"
              aria-label="Issue date"
              disabled={disabled}
              onClick={() => setDateField("issueDate")}
            >
              {planningDate(job.issueDate || "", true)}
            </Button>
            <select
              aria-label="Source location"
              value={job.source}
              disabled={disabled || job.inputs.length > 0}
              onChange={(event) =>
                edit((value) => {
                  value.source = event.target.value;
                })
              }
            >
              <option value="">Choose source</option>
              {locations.map((value) => (
                <option key={value.id} value={value.id}>
                  {value.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span>Due date</span>
            <Button
              variant="navigation"
              aria-label="Due date"
              disabled={disabled}
              onClick={() => setDateField("due")}
            >
              {job.due ? planningDate(job.due) : "Add"} ›
            </Button>
          </div>
        </section>
        <div className="tf-approved-context-search production-issue-plan-search">
          <ApprovedIcon name="search" />
          <input
            aria-label="Find Production Order"
            placeholder="Find Production Order"
            value={planQuery}
            disabled={disabled}
            onClick={() => setPlanPicker(true)}
            onKeyDown={(event) => {
              if (["Enter", "ArrowDown"].includes(event.key)) {
                event.preventDefault();
                setPlanPicker(true);
              }
            }}
            onChange={(event) => {
              setPlanQuery(event.target.value);
              setPlanPicker(true);
            }}
          />
          <button
            type="button"
            aria-label="Scan Production Order reference"
            disabled={disabled}
            onClick={() => setPlanScan(true)}
          >
            <ApprovedIcon name="scan" />
          </button>
        </div>
        {job.orderGroups?.map((group) => (
          <section className="pr-card" key={group.id}>
            <h3>{group.snapshot.name || group.snapshot.reference}</h3>
            <h4>Expected back · planned</h4>
            {group.snapshot.items.map((item) => (
              <div className="pr-card" key={item.id}>
                <strong>{item.description}</strong>
                <p>
                  {item.quantity} {item.unit} planned · instruction version{" "}
                  {item.instructions.version}
                </p>
                {item.instructions.text ? (
                  <p>{item.instructions.text}</p>
                ) : null}
                {item.instructions.attachmentIds.map((id) => (
                  <a
                    key={id}
                    href={`/api/production/orders/media?entity=${entity}&order=${group.orderId}&id=${id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open private instruction
                  </a>
                ))}
              </div>
            ))}
            <h4>Materials handed over</h4>
            <div className="pr-two">
              <Button
                disabled={disabled || !job.source}
                onClick={() => {
                  setPicker(group.id);
                  setOffset(0);
                  setScan(true);
                }}
              >
                Scan barcode
              </Button>
              <Button
                disabled={disabled || !job.source}
                onClick={() => {
                  setPicker(group.id);
                  setQuery("");
                  setOffset(0);
                }}
              >
                + Add line item
              </Button>
            </div>
            {job.inputs
              .filter((i) => i.orderGroupId === group.id)
              .map((input) => {
                const stock =
                  stocks.find((s) => s.id === input.stockId) ||
                  data.stocks.find((s) => s.id === input.stockId);
                return (
                  <div className="pr-card" key={input.id}>
                    <strong>{input.name}</strong>
                    <small>
                      {input.code} ·{" "}
                      {locations.find((l) => l.id === job.source)?.name}
                    </small>
                    <label className="pr-field">
                      Send ({input.unit})
                      <input
                        ref={(node) => {
                          focus.current[input.id] = node;
                        }}
                        type="number"
                        min="0"
                        step="any"
                        value={input.quantity}
                        disabled={disabled}
                        onChange={(e) =>
                          edit((j) => {
                            j.inputs.find((i) => i.id === input.id)!.quantity =
                              Number(e.target.value);
                          })
                        }
                      />
                    </label>
                    {stock ? (
                      <small>
                        {stock.quantity} {input.unit} available
                      </small>
                    ) : null}
                    <label className="pr-field">
                      For planned item
                      <select
                        value={input.orderItemId || ""}
                        disabled={disabled}
                        onChange={(e) =>
                          edit((j) => {
                            j.inputs.find(
                              (i) => i.id === input.id,
                            )!.orderItemId = e.target.value || undefined;
                          })
                        }
                      >
                        <option value="">Shared / unallocated</option>
                        {group.snapshot.items.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.description}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button
                      disabled={disabled}
                      onClick={() =>
                        edit((j) => {
                          j.inputs = j.inputs.filter((i) => i.id !== input.id);
                        })
                      }
                    >
                      Remove material
                    </Button>
                  </div>
                );
              })}
            <Button
              disabled={disabled}
              onClick={() =>
                edit((j) => {
                  j.orderGroups = j.orderGroups!.filter(
                    (g) => g.id !== group.id,
                  );
                  j.inputs = j.inputs.filter(
                    (i) => i.orderGroupId !== group.id,
                  );
                })
              }
            >
              Remove order section
            </Button>
          </section>
        ))}
        {job.orderGroups?.length ? (
          <>
            <label className="pr-field">
              Handover-specific instructions
              <textarea
                value={job.instructions}
                maxLength={10000}
                disabled={disabled}
                onChange={(e) =>
                  edit((j) => {
                    j.instructions = e.target.value;
                  })
                }
              />
            </label>
            <details>
              <summary className="pr-inline-action">
                Work type{job.process ? ` · ${job.process}` : ""}
              </summary>
              <label className="pr-field">
                Work type
                <input
                  value={job.process}
                  maxLength={120}
                  disabled={disabled}
                  onChange={(e) =>
                    edit((j) => {
                      j.process = e.target.value;
                    })
                  }
                />
              </label>
            </details>
            <p className="pr-muted">
              Confirm only the quantities physically handed over. Planned
              quantities do not move stock.
            </p>
          </>
        ) : null}
        {picker && !scan ? (
          <section className="pr-card">
            <h3>Select stock at source</h3>
            <SearchInput
              value={query}
              onChange={(q) => {
                setQuery(q);
                setOffset(0);
              }}
              placeholder="Code, barcode, supplier article or WIP"
            />
            {loading ? <p role="status">Finding available stock…</p> : null}
            {stocks
              .filter((s) => s.location_id === job.source)
              .map((s) => (
                <button
                  className="pr-summary"
                  key={s.id}
                  disabled={disabled}
                  onClick={() => addStock(s, picker)}
                >
                  <span>
                    {products.find((p) => p.id === s.product_id)?.title ||
                      s.sku}
                    <small>
                      {s.barcode || s.sku} · {s.quantity}{" "}
                      {s.metadata.unit || "pcs"} ·{" "}
                      {s.metadata.receiptId
                        ? "Returned production output"
                        : "Stock"}
                    </small>
                  </span>
                </button>
              ))}
            {next !== null ? (
              <Button disabled={loading} onClick={() => setOffset(next)}>
                Load more stock
              </Button>
            ) : null}
            <Button onClick={() => setPicker(null)}>Close stock picker</Button>
          </section>
        ) : null}
        {scan ? (
          <Scanner
            open
            onClose={() => setScan(false)}
            onScanValue={scanned}
            title="Scan material or WIP reference"
          />
        ) : null}
      </div>
      <footer className="production-issue-dock">
        <Button
          variant="primary"
          disabled={
            disabled || submitting || !job.worker || !job.orderGroups?.length
          }
          onClick={() => void save(true)}
        >
          {submitting ? "Saving…" : "Confirm Job Issue"}
        </Button>
        <Button
          variant="secondary"
          disabled={
            disabled ||
            submitting ||
            (Boolean(initialJob) && (!job.worker || !job.orderGroups?.length))
          }
          onClick={() => void save()}
        >
          Save draft
        </Button>
      </footer>
      {dateField ? (
        <Sheet
          title={dateField === "issueDate" ? "Issue date" : "Due date"}
          onClose={() => setDateField(null)}
        >
          <label className="pr-field">
            {dateField === "issueDate" ? "Issue date" : "Due date"}
            <input
              aria-label={
                dateField === "issueDate"
                  ? "Issue date value"
                  : "Due date value"
              }
              type="date"
              value={job[dateField] || ""}
              onChange={(event) =>
                edit((value) => {
                  value[dateField] = event.target.value;
                })
              }
            />
          </label>
          <Button onClick={() => setDateField(null)}>Done</Button>
        </Sheet>
      ) : null}
      {planPicker ? (
        <Sheet
          title="Find Production Order"
          onClose={() => setPlanPicker(false)}
        >
          <SearchInput
            placeholder="Find Production Order"
            value={planQuery}
            onChange={setPlanQuery}
          />
          {plansLoading ? (
            <p role="status">Reading available Production Orders…</p>
          ) : plansIssue ? (
            <>
              <p role="alert">{plansIssue}</p>
              <Button onClick={() => setPlanAttempt((value) => value + 1)}>
                Retry Production Orders
              </Button>
            </>
          ) : (
            eligiblePlans
              .filter((order) =>
                [order.reference, order.name, order.workType]
                  .join(" ")
                  .toLocaleLowerCase()
                  .includes(planQuery.trim().toLocaleLowerCase()),
              )
              .map((order) => (
                <Button
                  key={order.id}
                  variant="navigation"
                  onClick={() => choosePlan(order)}
                >
                  {order.name || order.reference} · {order.reference} ›
                </Button>
              ))
          )}
          {!plansLoading && !plansIssue && !eligiblePlans.length ? (
            <p>No available Production Orders.</p>
          ) : null}
        </Sheet>
      ) : null}
      {planScan ? (
        <Scanner
          open
          title="Scan Production Order reference"
          manualPlaceholder="Type the Production Order reference"
          onClose={() => setPlanScan(false)}
          onScanValue={async (code) => {
            const found = eligiblePlans.filter(
              (order) =>
                order.reference.toLocaleLowerCase() ===
                code.trim().toLocaleLowerCase(),
            );
            setPlanQuery(code.trim());
            setPlanScan(false);
            setPlanPicker(true);
            if (found.length !== 1)
              setError(
                "No unique available Production Order matches this reference. Review the eligible plans before selecting.",
              );
            return true;
          }}
        />
      ) : null}
    </ProductionFlow>
  );
}
