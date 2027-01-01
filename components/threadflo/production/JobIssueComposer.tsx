"use client";
import { sameLabel } from "@/lib/scanner/identity";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { JobIssueSurface } from "./JobIssueSurface";
import { JobIssueSlip } from "./JobIssueSlip";
import { workerUnavailable } from "@/lib/production/workers";
import { validProductionPlan } from "@/lib/production/plan-work-state";
import { accountingToday } from "@/lib/threadflo/accounting-date";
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
  voice = false,
}: {
  voice?: boolean;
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
    j.issueDate ||= data.today || accountingToday();
    j.source ||=
      data.locations.find(
        (location) =>
          location.company_entity_id === entity && location.is_default,
      )?.id ||
      data.locations.find((location) => location.company_entity_id === entity)
        ?.id ||
      "";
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
      // Suggest only an actual scoped, active karigar. A plan preference is
      // never an issue or a physical handover.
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
    [orderQuery, setOrderQuery] = useState(""),
    [orderOffset, setOrderOffset] = useState(0),
    [orderNext, setOrderNext] = useState<number | null>(null),
    [orderLoading, setOrderLoading] = useState(false),
    [orderError, setOrderError] = useState(""),
    [orderAttempt, setOrderAttempt] = useState(0),
    [scanOrder, setScanOrder] = useState(false),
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
  const saving = useRef(false);
  const [recorded, setRecorded] = useState<Job | null>(null);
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
    const controller = new AbortController();
    setOrderLoading(true);
    setOrderError("");
    const timer = setTimeout(
      () =>
        void fetch(
          `/api/production/orders?${new URLSearchParams({ entity, view: "progress", q: orderQuery, state: "active", offset: String(orderOffset) })}`,
          { signal: controller.signal, cache: "no-store" },
        )
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok)
              throw Error(body.error || "Production plans unavailable");
            if (
              !Array.isArray(body.orders) ||
              !body.orders.every((value: unknown) =>
                validProductionPlan(value, entity),
              )
            )
              throw Error(
                "Production Orders could not be read. Try again.",
              );
            if (!controller.signal.aborted) {
              setOrders((old) =>
                orderOffset
                  ? [
                      ...old,
                      ...body.orders.filter(
                        (order: ProductionOrder) =>
                          !old.some((prior) => prior.id === order.id),
                      ),
                    ]
                  : body.orders,
              );
              setOrderNext(body.next ?? null);
            }
          })
          .catch((reason) => {
            if (!controller.signal.aborted) setOrderError(reason.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setOrderLoading(false);
          }),
      150,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, orderQuery, orderOffset, orderAttempt]);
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
  function addStock(
    stock: Stock,
    groupId: string,
    quantity = 0,
    orderItemId?: string,
    editingId?: string,
  ) {
    const group = job.orderGroups?.find((value) => value.id === groupId);
    if (
      !group ||
      !group.snapshot.items.some((item) => item.id === orderItemId)
    ) {
      setError("Choose which item this material is for.");
      return;
    }
    // One lot can supply several planned items. Never overwrite another
    // source allocation merely because it shares the stock barcode.
    const existing = editingId
      ? job.inputs.find(
          (input) => input.id === editingId && input.orderGroupId === groupId,
        )
      : job.inputs.find(
          (input) =>
            input.stockId === stock.id &&
            input.orderGroupId === groupId &&
            input.orderItemId === orderItemId,
        );
    if (editingId && !existing) {
      setError("This material changed. Open the Job Issue again.");
      return;
    }
    const product =
      products.find((product) => product.id === stock.product_id) ||
      data.products.find((product) => product.id === stock.product_id);
    edit((value) => {
      const source = {
        stockId: stock.id,
        productId: stock.product_id,
        name: product?.title || stock.sku,
        code: getProductDisplayCode(product || {}) || stock.sku,
        unit: stock.metadata.unit || "pcs",
        quantity,
        orderGroupId: groupId,
        orderItemId,
      };
      if (existing)
        Object.assign(
          value.inputs.find((input) => input.id === existing.id)!,
          source,
        );
      else
        value.inputs.push({
          id: crypto.randomUUID(),
          ...source,
          used: 0,
          unused: 0,
          scrap: 0,
          loss: 0,
        });
    });
    setPicker(null);
  }
  async function scanned(code: string,signal: AbortSignal) {
    if (!picker || !job.source) {
      return {kind:"ineligible" as const,title:"Choose the source location first",detail:code};
    }
    const b = await orderJSON(
      `/api/production/stock/search?${new URLSearchParams({ entity, location: job.source, q: code })}`,
    );
    signal.throwIfAborted();
    const matches = b.stocks.filter((s: Stock) =>
      [s.barcode, s.sku, s.metadata.receiptOutputReference].some(label=>sameLabel(label,code)),
    );
    if (!matches.length) {
      return {kind:"ineligible" as const,title:"Unavailable at this source",detail:code,meta:"Check its location, condition and remaining quantity."};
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
        "More than one lot has this code. Choose the one you are giving.",
      );
      return true;
    }
    setStocks((current) => [
      ...current.filter((s) => s.id !== matches[0].id),
      matches[0],
    ]);
    // A scan locates stock; the sheet still requires quantity and original planned item.
    setQuery(code);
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
      try {
        localStorage.setItem(cache, JSON.stringify(job));
        onClose();
      } catch {
        setError("Device draft storage unavailable. Keep this screen open.");
      }
      return;
    }
    if (
      job.worker &&
      !data.workers
        .concat(workers)
        .some(
          (worker) => worker.id === job.worker && !workerUnavailable(worker),
        )
    ) {
      setError("Choose an active karigar in this store before saving.");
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
        "Enter what you are giving the karigar before confirming.",
      );
      return;
    }
    if (
      confirm &&
      document.receiptWorkflowVersion === 2 &&
      document.inputs.some((input) => !input.orderItemId)
    ) {
      setError(
        "Choose which item each material is for before confirming.",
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
          "We could not confirm this was saved. Go back to check; what you entered is kept.",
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
            "The draft is saved, but we could not confirm the job was issued. Go back to check before trying again.",
          );
          return;
        }
        localStorage.removeItem(cache);
        setRecorded(issued.job);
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
  if (recorded)
    return (
      <JobIssueSlip
        job={recorded}
        worker={workers.concat(data.workers).find((worker) => worker.id === recorded.worker)?.name || "Karigar"}
        source={data.locations.find((location) => location.id === recorded.source)?.name || "Location unavailable"}
        entity={data.entities.find((row) => row.id === recorded.entity)?.name || "Business"}
        onClose={onClose}
      />
    );
  return (
    <>
      <JobIssueSurface
        voice={voice}
        job={job}
        data={data}
        orders={orders}
        orderQuery={orderQuery}
        orderLoading={orderLoading}
        orderError={orderError}
        retryOrders={() => setOrderAttempt(attempt => attempt + 1)}
        orderNext={orderNext}
        setOrderQuery={(value) => {
          setOrderQuery(value);
          setOrderOffset(0);
        }}
        moreOrders={() => {
          if (orderNext !== null) setOrderOffset(orderNext);
        }}
        scanOrder={() => setScanOrder(true)}
        workers={workers}
        stocks={stocks}
        products={products}
        error={error}
        disabled={disabled}
        submitting={submitting}
        loading={loading}
        next={next}
        picker={picker}
        query={query}
        workerQuery={workerQuery}
        newWorker={
          newWorker ? (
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
                  setWorkers((workers) => [...workers, result.worker]);
                  edit((job) => {
                    job.worker = result.worker.id;
                    job.process ||= value.workTypes[0];
                  });
                  setNewWorker(false);
                }
              }}
            />
          ) : null
        }
        onNewWorker={() => setNewWorker((value) => !value)}
        edit={edit}
        setWorkerQuery={setWorkerQuery}
        setPicker={(id) => {
          setPicker(id);
          setOffset(0);
        }}
        setQuery={(query) => {
          setQuery(query);
          setOffset(0);
        }}
        loadMore={() => {
          if (next !== null) setOffset(next);
        }}
        scan={(group) => {
          setPicker(group);
          setOffset(0);
          setScan(true);
        }}
        addStock={addStock}
        canSaveLocally={!initialJob && job.revision === 0}
        save={(confirm) => void save(confirm)}
        onClose={onClose}
        scanner={
          scanOrder ? (
            <Scanner
              open
              title="Scan Production Order reference"
              onClose={() => setScanOrder(false)}
              onScanValue={async (code) => {
                setOrderQuery(code);
                setOrderOffset(0);
                setScanOrder(false);
                return true;
              }}
            />
          ) : scan ? (
            <Scanner
              open
              onClose={() => setScan(false)}
              onScanValue={scanned}
              title="Scan material or WIP reference"
            />
          ) : null
        }
      />
    </>
  );
}
