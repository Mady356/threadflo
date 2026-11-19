"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { ChevronLeft, ChevronRight, ScanLine, Package } from "lucide-react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { captureJSON } from "@/lib/smart-capture/client";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { money, Button, SearchInput } from "../ui";
import { ProductionFlow } from "../production/ProductionFlow";

const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);
type Origin = {
  id: string;
  supplier: string;
  invoice_number: string;
  invoice_date: string;
  total: number;
};
type ReturnLine = {
  productId: string;
  name: string;
  code: string;
  supplierCode: string;
  photo?: string;
  unit: string;
  quantity: number;
  credit: number;
  returned: number;
  availability: { locationId: string; quantity: number }[];
};
type Plan = {
  purchaseId: string;
  entity: string;
  supplierId: string;
  supplier: string;
  invoice: string;
  date: string;
  financial?: {
    total: number;
    base: number;
    cgst: number;
    sgst: number;
    igst: number;
    other: number;
  } | null;
  lines: ReturnLine[];
  locations: { id: string; name: string }[];
};
type Intent = {
  id: string;
  purchaseId: string;
  date: string;
  reason: string;
  note?: string;
  lines: {
    productId: string;
    location: string;
    quantity: number;
    credit: number;
    operationId: string;
  }[];
};
const dateLabel = (date: string) =>
  date
    ? new Date(`${date}T12:00:00`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

export function PurchaseReturn() {
  const router = useRouter(),
    params = useSearchParams(),
    workspace = useWorkspaceBootstrap();
  const [selected, setSelected] = useState(params.get("purchase") || ""),
    [plan, setPlan] = useState<Plan | null>(null),
    [origins, setOrigins] = useState<Origin[]>([]),
    [search, setSearch] = useState(""),
    [reason, setReason] = useState("Damaged / incorrect goods"),
    [quantities, setQuantities] = useState<Record<string, string>>({}),
    [locations, setLocations] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [scan, setScan] = useState(false),
    [busy, setBusy] = useState(false),
    [intent, setIntent] = useState<Intent | null>(null),
    [done, setDone] = useState<string[]>([]),
    [complete, setComplete] = useState(false),
    [refresh, setRefresh] = useState(0);
  const [scannedOrigins, setScannedOrigins] = useState(false);
  const [review, setReview] = useState(false),
    [note, setNote] = useState(""),
    [itemSearch, setItemSearch] = useState("");
  const lock = useRef(false),
    entity = workspace.data?.activeEntityId || "",
    scope = workspace.data
      ? `${workspace.data.business.id}:${workspace.data.user.id}:${entity}`
      : "";
  const cache = `threadflo:purchase-return:v1:${scope}`;
  useEffect(() => {
    if (!scope) return;
    try {
      const saved = JSON.parse(localStorage.getItem(cache) || "null");
      if (saved?.purchaseId) {
        setIntent(saved);
        setSelected(saved.purchaseId);
        setReview(true);
        setNote(saved.note || "");
      }
    } catch {
      setError("Return recovery storage is unavailable.");
    }
  }, [cache, scope]);
  useEffect(() => {
    if (!selected || !entity) return;
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/purchase-invoices/reversal?id=${encodeURIComponent(selected)}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Purchase unavailable");
        if (body.entity !== entity)
          throw Error("Choose a purchase from the current store.");
        if (active) {
          setPlan(body);
          setLocations(
            Object.fromEntries(
              body.lines.map((line: ReturnLine) => [
                line.productId,
                line.availability?.find((a) => a.quantity > 0)?.locationId ||
                  body.locations[0]?.id ||
                  "",
              ]),
            ),
          );
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [selected, entity, refresh]);
  useEffect(() => {
    if (selected || !entity || scannedOrigins) return;
    const controller = new AbortController(),
      timer = setTimeout(() => {
        setLoading(true);
        void Promise.all(
          ["received", "posted"].map(async (stage) => {
            const response = await fetch("/api/purchase-invoices/worklist", {
              method: "POST",
              signal: controller.signal,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                entity,
                stage,
                offset: 0,
                search: search.trim(),
                localIds: [],
              }),
            });
            const body = await response.json();
            if (!response.ok)
              throw Error(body.error || "Purchases unavailable");
            return body.receipts || [];
          }),
        )
          .then((pages) => {
            if (!controller.signal.aborted)
              setOrigins(
                Array.from(
                  new Map(
                    pages
                      .flat()
                      .map((row: any) => [
                        row.purchase_id,
                        {
                          id: row.purchase_id,
                          supplier: String(
                            row.document?.h?.supplier_name || "Supplier",
                          ),
                          invoice_number: String(
                            row.document?.h?.bill_no || "Unnumbered invoice",
                          ),
                          invoice_date: String(row.document?.h?.date || ""),
                          total: Number(row.document?.sourceTotal || 0),
                        },
                      ]),
                  ).values(),
                ),
              );
          })
          .catch((e) => {
            if (!controller.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [selected, entity, search, scannedOrigins]);
  async function scanCode(code: string) {
    try {
      const response = await fetch(
          `/api/purchase-invoices/return-origins?${new URLSearchParams({ entity, code })}`,
        ),
        body = await response.json();
      if (!response.ok) throw Error(body.error);
      setScannedOrigins(true);
      setSelected("");
      setPlan(null);
      setOrigins(body.purchases);
      setScan(false);
      if (!body.purchases.length)
        setError(
          "No original purchases found for this code. Search by supplier or invoice.",
        );
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }
  const available = (line: ReturnLine) =>
    Math.min(
      line.quantity,
      line.availability?.find(
        (row) => row.locationId === locations[line.productId],
      )?.quantity || 0,
    );
  const selectedLines =
    intent?.lines ||
    plan?.lines
      .filter((line) => Number(quantities[line.productId]) > 0)
      .map((line) => ({
        productId: line.productId,
        location: locations[line.productId],
        quantity: Number(quantities[line.productId]),
        credit:
          Math.round(
            ((line.credit * Number(quantities[line.productId])) /
              line.quantity) *
              100,
          ) / 100,
      })) ||
    [];
  const returnValue = selectedLines.reduce((sum, line) => sum + line.credit, 0),
    ratio = plan?.financial?.total ? returnValue / plan.financial.total : 0;
  function reviewReturn() {
    if (!plan) return;
    for (const line of plan.lines) {
      const quantity = Number(quantities[line.productId] || 0);
      if (
        !Number.isFinite(quantity) ||
        quantity < 0 ||
        quantity > available(line)
      ) {
        setError(`Review available quantity for ${line.name}.`);
        return;
      }
    }
    if (!selectedLines.length) {
      setError("Select the quantity being returned.");
      return;
    }
    setError("");
    setReview(true);
  }
  async function record() {
    if (lock.current || !plan || !scope) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      let request = intent;
      if (!request) {
        const lines = plan.lines
          .filter((line) => Number(quantities[line.productId]) > 0)
          .map((line) => {
            const quantity = Number(quantities[line.productId]);
            if (!Number.isFinite(quantity) || quantity > available(line))
              throw Error(`Review available quantity for ${line.name}.`);
            return {
              productId: line.productId,
              location: locations[line.productId],
              quantity,
              credit:
                Math.round(((line.credit * quantity) / line.quantity) * 100) /
                100,
              operationId: crypto.randomUUID(),
            };
          });
        if (!lines.length) throw Error("Enter the quantity being returned.");
        request = {
          id: crypto.randomUUID(),
          purchaseId: plan.purchaseId,
          date: accountingToday(),
          reason,
          note,
          lines,
        };
        localStorage.setItem(cache, JSON.stringify(request));
        setIntent(request);
      }
      for (const line of request.lines) {
        if (done.includes(line.operationId)) continue;
        const result = await captureJSON(
          "/api/operational/mutate",
          {
            operation: "purchase_return",
            idempotencyKey: `purchase-return:${request.id}:${line.operationId}`,
            payload: {
              purchase_entry_id: request.purchaseId,
              company_entity_id: plan.entity,
              supplier_id: plan.supplierId,
              product_id: line.productId,
              location_id: line.location,
              quantity: line.quantity,
              total_amount: line.credit,
              reason:
                request.reason + (request.note ? ` · ${request.note}` : ""),
              accounting_date: request.date,
            },
          },
          30000,
        );
        if (result.ok !== true)
          throw Error(
            "Return status not confirmed. Retry the original return.",
          );
        setDone((current) => [...current, line.operationId]);
      }
      localStorage.removeItem(cache);
      setComplete(true);
      setReview(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <section className="v7-page v7-return-page">
      <header className="v7-header">
        <button
          aria-label="Back to Purchase"
          disabled={busy}
          onClick={() => router.push("/purchase")}
        >
          <ChevronLeft size={18} />
        </button>
        <div>
          <strong>{complete ? "Return recorded" : "Purchase return"}</strong>
          <small>{plan?.invoice || "Choose original purchase"}</small>
        </div>
      </header>
      <div className="v7-scroll">
        {error ? (
          <p role="alert" className="v7-error">
            {error}
            <button onClick={() => setRefresh((value) => value + 1)}>
              Retry loading
            </button>
          </p>
        ) : null}
        {loading ? <p role="status">Loading purchases…</p> : null}
        {complete ? (
          <>
            <h1>Return recorded</h1>
            <p>The original invoice and payment history are retained.</p>
            <Button variant="primary" onClick={() => router.push("/purchase")}>
              Back to Purchase
            </Button>
          </>
        ) : (
          <>
            {!selected ? (
              <>
                <SearchInput
                  value={search}
                  onChange={(value) => {
                    setScannedOrigins(false);
                    setSearch(value);
                  }}
                  placeholder="Search supplier or invoice"
                />
                <div className="v7-origin-list">
                  {origins.map((origin) => (
                    <button
                      key={origin.id}
                      onClick={() => {
                        setSelected(origin.id);
                        setPlan(null);
                        setQuantities({});
                      }}
                    >
                      <span>
                        <strong>{origin.supplier}</strong>
                        <small>
                          {origin.invoice_number} ·{" "}
                          {dateLabel(origin.invoice_date)}
                        </small>
                      </span>
                      <span>{money(origin.total)}</span>
                      <ChevronRight size={17} />
                    </button>
                  ))}
                </div>
                {!loading && !origins.length ? (
                  <p className="v7-hint">No matching recorded purchases.</p>
                ) : null}
              </>
            ) : plan ? (
              <>
                <div className="v7-card">
                  <div className="v7-between">
                    <div>
                      <strong>{plan.supplier}</strong>
                      <small>
                        {plan.invoice} · {dateLabel(plan.date)}
                      </small>
                    </div>
                    <Button
                      disabled={Boolean(intent)}
                      onClick={() => {
                        setSelected("");
                        setPlan(null);
                        setQuantities({});
                      }}
                    >
                      Change purchase
                    </Button>
                  </div>
                  <label className="v7-field">
                    Reason
                    <select
                      disabled={Boolean(intent)}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                    >
                      {[
                        "Damaged / incorrect goods",
                        "Quality issue",
                        "Supplier adjustment",
                      ].map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <SearchInput
                  value={itemSearch}
                  onChange={setItemSearch}
                  placeholder="Search item or code"
                />
                <h2>Items to return</h2>
                {plan.lines
                  .filter((line) =>
                    `${line.name} ${line.code} ${line.supplierCode}`
                      .toLowerCase()
                      .includes(itemSearch.toLowerCase()),
                  )
                  .map((line) => (
                    <section className="v7-card" key={line.productId}>
                      <strong>{line.name}</strong>
                      <small>
                        Supplier article · {line.supplierCode || line.code} ·{" "}
                        {line.unit}
                      </small>
                      <div className="v7-return-line">
                        <div className="v7-thumb">
                          {line.photo ? (
                            <img src={line.photo} alt="" />
                          ) : (
                            <Package size={23} />
                          )}
                        </div>
                        <div>
                          <strong>{line.code}</strong>
                          <small>
                            {available(line)} {line.unit} available ·{" "}
                            {
                              plan.locations.find(
                                (location) =>
                                  location.id === locations[line.productId],
                              )?.name
                            }
                          </small>
                        </div>
                        <label className="v7-return-quantity">
                          <input
                            aria-label={`Return quantity for ${line.name}`}
                            type="number"
                            min="0"
                            max={available(line)}
                            step="any"
                            disabled={Boolean(intent)}
                            value={quantities[line.productId] || "0"}
                            onChange={(event) =>
                              setQuantities((current) => ({
                                ...current,
                                [line.productId]: event.target.value,
                              }))
                            }
                          />
                          <span>{line.unit}</span>
                        </label>
                      </div>
                      {line.availability?.filter((row) => row.quantity > 0)
                        .length > 1 ? (
                        <label className="v7-field">
                          Return from
                          <select
                            disabled={Boolean(intent)}
                            value={locations[line.productId]}
                            onChange={(event) =>
                              setLocations((current) => ({
                                ...current,
                                [line.productId]: event.target.value,
                              }))
                            }
                          >
                            {plan.locations.map((location) => (
                              <option key={location.id} value={location.id}>
                                {location.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                    </section>
                  ))}
                <label className="v7-field">
                  Note · optional
                  <textarea
                    maxLength={1000}
                    disabled={Boolean(intent)}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <p className="v7-hint">
                  A supplier return reduces available stock. It does not change
                  the original invoice or automatically issue a refund.
                </p>
                {intent && !complete ? (
                  <p role="status" className="v7-hint">
                    {done.length} of {intent.lines.length} return groups
                    confirmed. Retry uses the original request.
                  </p>
                ) : null}
                <div className="v7-actions">
                  <Button
                    disabled={busy}
                    onClick={() => router.push("/purchase")}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    disabled={
                      busy ||
                      (!intent &&
                        !plan.lines.some(
                          (line) => Number(quantities[line.productId]) > 0,
                        ))
                    }
                    onClick={reviewReturn}
                  >
                    {intent ? "Review original return" : "Review return"}
                    <ChevronRight size={16} />
                  </Button>
                </div>
              </>
            ) : null}
          </>
        )}
      </div>
      {!complete ? (
        <footer className="tf-scan-dock">
          <Button
            variant="primary"
            disabled={Boolean(intent)}
            onClick={() => setScan(true)}
          >
            <ScanLine size={19} />
            {selected ? "Scan another barcode" : "Scan barcode"}
          </Button>
        </footer>
      ) : null}
      {review && plan ? (
        <ProductionFlow
          label="Confirm purchase return"
          locked={busy}
          onClose={() => setReview(false)}
        >
          <header className="wf-task-header">
            <button
              disabled={busy}
              aria-label="Back to return selection"
              onClick={() => setReview(false)}
            >
              <ChevronLeft size={20} />
            </button>
            <div>
              <h1>Confirm return</h1>
              <small>
                {plan.supplier} · {plan.invoice}
              </small>
            </div>
          </header>
          <div className="pr-flow-body wf-plan-body">
            {error ? <p role="alert">{error}</p> : null}
            {selectedLines.map((line) => {
              const source = plan.lines.find(
                (source) => source.productId === line.productId,
              );
              return (
                <section className="wf-review-card" key={line.productId}>
                  <strong>{source?.name || "Original item"}</strong>
                  <small>
                    {source?.supplierCode || source?.code} · {line.quantity}{" "}
                    {source?.unit} ·{" "}
                    {
                      plan.locations.find(
                        (location) => location.id === line.location,
                      )?.name
                    }
                  </small>
                  <div className="wf-review-row">
                    <span>Original-value return</span>
                    <b>{money(line.credit)}</b>
                  </div>
                </section>
              );
            })}
            <section className="wf-review-card">
              <strong>{intent?.reason || reason}</strong>
              {intent?.note || note ? <p>{intent?.note || note}</p> : null}
              {plan.financial ? (
                <dl>
                  {(["base", "cgst", "sgst", "igst", "other"] as const)
                    .filter(
                      (key) => key === "base" || plan.financial![key] !== 0,
                    )
                    .map((key) => (
                      <div className="wf-review-row" key={key}>
                        <dt>
                          {
                            {
                              base: "Base value",
                              cgst: "CGST",
                              sgst: "SGST",
                              igst: "IGST",
                              other: "Original rounding / other adjustments",
                            }[key]
                          }
                        </dt>
                        <dd>{money(plan.financial![key] * ratio)}</dd>
                      </div>
                    ))}
                </dl>
              ) : (
                <p role="status">
                  Original tax breakdown is unavailable for this historical
                  purchase. The saved invoice value is retained; no current tax
                  rate is substituted.
                </p>
              )}
              <div className="wf-review-row">
                <strong>Total return value</strong>
                <strong>{money(returnValue)}</strong>
              </div>
            </section>
            <p className="wf-caption">
              Allocated from the original saved invoice values, including its
              charges and discounts. Confirmation creates a supplier return, not
              an automatic cash refund.
            </p>
            {intent ? (
              <p role="status">
                {done.length} of {intent.lines.length} groups confirmed. Retry
                checks the same return identities.
              </p>
            ) : null}
          </div>
          <footer className="wf-action-bar">
            <Button
              variant="primary"
              disabled={busy || !selectedLines.length}
              onClick={() => void record()}
            >
              {busy
                ? "Confirming…"
                : intent
                  ? "Check / retry original return"
                  : "Confirm return"}
            </Button>
            {!intent ? (
              <Button onClick={() => setReview(false)}>Back to edit</Button>
            ) : null}
          </footer>
        </ProductionFlow>
      ) : null}
      {scan ? (
        <Scanner
          open
          onClose={() => setScan(false)}
          onScanValue={scanCode}
          title="Scan purchase item barcode"
        />
      ) : null}
    </section>
  );
}
