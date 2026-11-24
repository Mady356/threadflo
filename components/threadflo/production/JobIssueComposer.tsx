"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Button, SearchInput } from "../ui";
import { ChevronLeft } from "lucide-react";
import { LocationPicker, QuantityInput } from "../foundation";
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
  const focus = useRef<Record<string, HTMLInputElement | null>>({}),
    saving = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [restored, setRestored] = useState(false);
  const cache = `threadflo:issue-composer:v1:${user}:${entity}`;
  useEffect(() => {
    if (initialJob || initialOrder) {setRestored(true);return;}
    try {
      const saved = JSON.parse(localStorage.getItem(cache) || "null");
      if (saved?.entity === entity && saved.status === "draft") setJob(saved);
    } catch {
      setError("Device draft storage unavailable");
    }
    setRestored(true);
  }, [cache, entity, initialJob, initialOrder]);
  useEffect(() => {
    if(!restored)return;
    try {
      localStorage.setItem(cache, JSON.stringify(job));
    } catch {
      setError("Device draft storage unavailable. Save draft before leaving.");
    }
  }, [job, cache, restored]);
  useEffect(() => {
    let active = true;
    void orderJSON(
      `/api/production/orders?entity=${encodeURIComponent(entity)}`,
    )
      .then((b) => {
        if(!Array.isArray(b.orders))throw Error('Production Orders could not be read. Retry before choosing a plan.');
        if (active) setOrders(b.orders);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [entity]);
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
          if(!Array.isArray(b.workers))throw Error('Workers could not be read. Retry before confirming a handover.');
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
    const existing = job.inputs.find(
      (i) => i.stockId === stock.id && i.orderGroupId === groupId,
    );
    if (existing) {
      setPicker(null);
      requestAnimationFrame(() => focus.current[existing.id]?.focus());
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
    if(confirm && document.receiptWorkflowVersion===2 && document.inputs.some(input=>!input.orderItemId)) {
      setError('Choose the original planned item for every material allocation before confirming.');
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
  return (
    <ProductionFlow label="New job issue" locked={submitting} onClose={onClose}>
      <header className="pr-flow-header">
        <button
          aria-label="Back from job issue"
          disabled={submitting}
          onClick={onClose}
        >
          <ChevronLeft size={19} />
        </button>
        <h2>{initialJob ? "Edit job issue" : "New job issue"}</h2>
      </header>
      <div className="pr-flow-body">
        <div className="pr-order-form">
          {error ? (
            <p role="alert" className="pr-warning">
              {error}
            </p>
          ) : null}
          <div className="pr-inline-heading">
            <label htmlFor="issue-karigar">Karigar</label>
            <button
              className="pr-inline-action"
              disabled={disabled || data.permissions?.createWorker === false}
              onClick={() => setNewWorker((v) => !v)}
            >
              New karigar
            </button>
          </div>
          <div className="pr-field">
            <select
              id="issue-karigar"
              aria-label="Karigar"
              disabled={disabled}
              value={job.worker}
              onChange={(e) =>
                edit((j) => {
                  j.worker = e.target.value;
                })
              }
            >
              <option value="">Choose karigar</option>
              {workers
                .filter((w) => w.metadata?.archived !== true)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </select>
          </div>
          {workers.length >= 50 || workerQuery ? (
            <details>
              <summary className="pr-inline-action">
                Find another karigar
              </summary>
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
          <LocationPicker
            label="Source location"
            value={job.source}
            locations={locations}
            disabled={disabled || job.inputs.length > 0}
            onChange={(v) =>
              edit((j) => {
                j.source = v;
              })
            }
          />
          <div className="pr-two">
            <label className="pr-field">
              Issue date
              <input
                type="date"
                value={job.issueDate || ""}
                disabled={disabled}
                onChange={(e) =>
                  edit((j) => {
                    j.issueDate = e.target.value;
                  })
                }
              />
            </label>
            <label className="pr-field">
              Due date (optional)
              <input
                type="date"
                value={job.due}
                disabled={disabled}
                onChange={(e) =>
                  edit((j) => {
                    j.due = e.target.value;
                  })
                }
              />
            </label>
          </div>
          <label className="pr-field">
            Job name (optional)
            <input
              value={job.name || ""}
              maxLength={200}
              disabled={disabled}
              onChange={(e) =>
                edit((j) => {
                  j.name = e.target.value;
                })
              }
            />
          </label>
          <h3 className="pr-form-section-title">What are you sending?</h3>
          <label className="pr-field">
            {job.orderGroups?.length
              ? "Add Another Production Order"
              : "Production Order 1"}
            <select
              aria-label="Add Another Production Order"
              value=""
              disabled={disabled}
              onChange={(e) => {
                const order = orders.find((o) => o.id === e.target.value);
                if (order)
                  edit((j) => {
                    j.orderGroups!.push({
                      id: crypto.randomUUID(),
                      orderId: order.id,
                      orderRevision: order.revision,
                      snapshot: order,
                    });
                    if (!j.process) j.process = order.workType;
                  });
              }}
            >
              <option value="">Choose Production Order</option>
              {orders
                .filter(
                  (o) =>
                    o.status === "planned" &&
                    !job.orderGroups?.some((g) => g.orderId === o.id),
                )
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name || o.reference} · {o.workType}
                  </option>
                ))}
            </select>
          </label>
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
                              j.inputs.find(
                                (i) => i.id === input.id,
                              )!.quantity = Number(e.target.value);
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
                            j.inputs = j.inputs.filter(
                              (i) => i.id !== input.id,
                            );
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
              <Button onClick={() => setPicker(null)}>
                Close stock picker
              </Button>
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
      </div>
      <footer className="pr-flow-dock">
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
          disabled={
            disabled || submitting || !job.worker || !job.orderGroups?.length
          }
          onClick={() => void save()}
        >
          Save draft
        </Button>
      </footer>
    </ProductionFlow>
  );
}
