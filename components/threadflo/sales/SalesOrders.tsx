"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  orderQuantities,
  readyOrderGroupLabel,
  validateSalesOrder,
  validateSalesOrderLine,
  type SalesOrder,
  isMixedCustomOrder,
  type SalesOrderLine,
  type OrderProductionImpact,
} from "@/lib/threadflo/sales-order";
import type { CatalogueItem } from "@/lib/server/sales-catalogue";
import { Button, DirectoryRecord, Sheet, TaskHeader, money } from "../ui";
import { OrderCustomItemSheet } from "./OrderCustomItemSheet";
import {
  SalesOrderDetails,
  SalesOrderActions,
  type OrderOverview,
} from "./SalesOrderDetails";
import { SalesCustomer } from "./SalesCustomer";
import { SalesOrderWorklist } from "./SalesOrderWorklist";
import { ApprovedIcon } from "../ApprovedIcon";
import { salesOrderFromCart } from "@/lib/threadflo/sales-order-from-cart";
import { startFromWhatsapp } from "@/lib/whatsapp/start";
import { InitialOrderAdvance } from "./InitialOrderAdvance";
import { invoiceDate } from "@/lib/threadflo/sales-invoice-display";
import { SalesOrderRevisionFlow } from "./SalesOrderRevisionFlow";
import { SalesOrderCancellation } from "./SalesOrderCancellation";
import "./sales-v2.css";

async function readJSON(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, cache: "no-store" }),
    body = await response.json();
  if (!response.ok) throw Error(body.error || "Sales Orders unavailable.");
  return body;
}
export function SalesOrders() {
  const params = useSearchParams(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "",
    auth = useAuth(),
    id = params.get("id") || "",
    isNew = params.get("new") === "1";
  const scope = `${auth.user?.businessId}:${auth.user?.id}:${entity}`;
  return id || isNew ? (
    <SalesOrderEditor
      key={`${scope}:${id || "new"}`}
      entity={entity}
      scope={scope}
      id={id}
    />
  ) : (
    <SalesOrderWorklist key={scope} entity={entity} scope={scope} />
  );
}
type Operation = {
  entity: string;
  operation: string;
  action: "save" | "cancel";
  order: SalesOrder;
};
function SalesOrderEditor({
  entity,
  scope,
  id,
}: {
  entity: string;
  scope: string;
  id: string;
}) {
  const router = useRouter(),
    boot = useWorkspaceBootstrap(),
    params = useSearchParams();
  const fromVisit = params.get("fromVisit") || "";
  const fromWhatsapp = params.get("fromWhatsapp") || "";
  const key = `threadflo:sales-order:v1:${scope}:${id || (fromVisit ? `cart:${fromVisit}` : fromWhatsapp ? `whatsapp:${fromWhatsapp}` : "new")}`;
  const [editing, setEditing] = useState(!id);
  const [overview, setOverview] = useState<OrderOverview | null>(null);
  const [order, setOrder] = useState<SalesOrder | null>(null),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [pending, setPending] = useState<Operation | null>(null),
    [sheet, setSheet] = useState<"customer" | "catalogue" | "advance" | null>(
      null,
    ),
    [line, setLine] = useState<SalesOrderLine | null>(null),
    [history, setHistory] = useState<
      { revision: number; action: string; document: SalesOrder }[]
    >([]),
    [attempt, setAttempt] = useState(0);
  const [readyExpanded, setReadyExpanded] = useState(false);
  const [revisionSource, setRevisionSource] = useState<SalesOrder | null>(null);
  const [revisionStage, setRevisionStage] = useState<"edit" | "review">(
    "edit",
  );
  const lock = useRef(false),
    alive = useRef(true);
  const [productionImpacts, setProductionImpacts] = useState<
      OrderProductionImpact[]
    >([]),
    [reviewImpact, setReviewImpact] = useState(false);
  const openedCustom = useRef(false);
  useEffect(() => {
    if (
      ready &&
      order &&
      params.get("custom") === "1" &&
      !openedCustom.current
    ) {
      openedCustom.current = true;
      setLine({
        id: crypto.randomUUID(),
        kind: "custom",
        name: "",
        code: "",
        colour: "",
        size: "",
        referenceAssets: [],
        quantity: 1,
        unit: "pcs",
        estimatedRate: 0,
        fulfilment: "Later",
        instructions: "",
        instructionVersion: 1,
        invoiced: 0,
        cancelled: 0,
      });
    }
  }, [ready, order, params]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!entity) return;
    setReady(false);
    setOverview(null);
    const controller = new AbortController();
    let cached: { draft?: SalesOrder; pending?: Operation } | null = null;
    try {
      cached = JSON.parse(localStorage.getItem(key) || "null");
      if (
        cached &&
        (cached.draft?.entity !== entity || !Array.isArray(cached.draft?.lines))
      )
        throw Error("Invalid recovery");
      if (cached?.pending) {
        validateSalesOrder(cached.pending.order);
        if (
          cached.pending.entity !== entity ||
          cached.pending.order.id !== cached.draft?.id ||
          !["save", "cancel"].includes(cached.pending.action) ||
          !/^[0-9a-f-]{36}$/i.test(cached.pending.operation)
        )
          throw Error("Invalid recovery");
        setPending(cached.pending);
      }
      if (cached?.draft) setOrder(cached.draft);
      if (!id) {
        if (!cached?.draft && /^[0-9a-f-]{36}$/i.test(fromVisit)) {
          void readJSON(`/api/sales/visits?id=${fromVisit}`, controller.signal)
            .then((body) => {
              if (controller.signal.aborted) return;
              const seeded = salesOrderFromCart(
                { ...body.document, status: body.status },
                entity,
              );
              setOrder(seeded);
              setReady(true);
            })
            .catch((e) => {
              if (!controller.signal.aborted) {
                setError(e.message);
                setReady(true);
              }
            });
          return;
        }
        // A record approved in WhatsApp starts the order; nothing is saved until this person saves it.
        if (!cached?.draft && fromWhatsapp) {
          void startFromWhatsapp(fromWhatsapp, entity, controller.signal)
            .then((start) => {
              if (controller.signal.aborted) return;
              if (start.order) {
                setOrder(start.order);
                setReady(true);
              } else router.replace(start.href);
            })
            .catch((e) => {
              if (!controller.signal.aborted) setError(e.message);
            });
          return;
        }
        setOrder(
          cached?.draft || {
            id: crypto.randomUUID(),
            entity,
            reference: "",
            revision: 0,
            status: "open",
            customer: { id: "", name: "", phone: "" },
            neededBy: "",
            lines: [],
          },
        );
        setReady(true);
        return;
      }
    } catch {
      setError(
        "The retained order could not be read. Resolve any previous save before creating another.",
      );
      return;
    }
    void readJSON(
      `/api/sales/orders?${new URLSearchParams({ entity, id })}`,
      controller.signal,
    )
      .then((body) => {
        if (controller.signal.aborted) return;
        if (!cached?.pending) setOrder(body.order);
        setHistory(body.revisions);
        setOverview(body.overview || null);
        setReady(true);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [entity, id, key, attempt, fromVisit, fromWhatsapp, router]);
  function change(fn: (draft: SalesOrder) => void) {
    if (!order || pending || busy || order.status !== "open") return;
    const draft = structuredClone(order);
    fn(draft);
    try {
      localStorage.setItem(key, JSON.stringify({ draft }));
      setOrder(draft);
    } catch {
      setError(
        "Could not retain these changes on this device. Nothing was submitted.",
      );
    }
  }
  async function submit(
    action: "save" | "cancel",
    impactReview?: SalesOrder["productionImpactReview"],
  ) {
    if (lock.current || !order || !ready) return;
    let request = pending;
    if (!request) {
      try {
        validateSalesOrder(order);
      } catch (e) {
        setError((e as Error).message);
        return;
      }
      if (action === "save" && order.revision > 0 && !impactReview) {
        lock.current = true;
        setBusy(true);
        setError("");
        try {
          const response = await fetch("/api/sales/orders", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                entity,
                operation: crypto.randomUUID(),
                action: "preview",
                order,
              }),
            }),
            body = await response.json();
          if (!response.ok) throw Error(body.error);
          if (body.impacts?.length) {
            setProductionImpacts(body.impacts);
            setReviewImpact(true);
            return;
          }
        } catch (e) {
          setError((e as Error).message);
          return;
        } finally {
          lock.current = false;
          setBusy(false);
        }
      }
      request = {
        entity,
        operation: crypto.randomUUID(),
        action,
        order: {
          ...order,
          ...(impactReview ? { productionImpactReview: impactReview } : {}),
        },
      };
    }
    try {
      localStorage.setItem(
        key,
        JSON.stringify({ draft: request.order, pending: request }),
      );
    } catch {
      setError(
        "Could not retain the original save identity. Nothing submitted.",
      );
      return;
    }
    setPending(request);
    setBusy(true);
    lock.current = true;
    setError("");
    try {
      const response = await fetch("/api/sales/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        // A later validation/permission failure cannot disprove an older
        // ambiguous receipt. Keep its exact operation identity on recovery.
        if (
          !pending &&
          (body.outcome === "not_applied" ||
            [400, 401, 403].includes(response.status))
        ) {
          localStorage.setItem(key, JSON.stringify({ draft: request.order }));
          if (alive.current) setPending(null);
        }
        throw Error(body.error || "Order save could not be confirmed.");
      }
      localStorage.removeItem(key);
      if (!alive.current) return;
      setPending(null);
      setOrder(body.order);
      if (revisionSource) {
        // A saved change goes straight back to the Sales Order.
        setRevisionSource(null);
        setRevisionStage("edit");
        router.replace(`/sales/orders?id=${body.order.id}`);
      }
      setEditing(false);
      setReviewImpact(false);
      setSheet(null);
      if (request.action === "cancel")
        router.replace(`/sales/orders?id=${body.order.id}&cancel=1`);
      if (!id) {
        setReady(false);
        router.replace(`/sales/orders?id=${body.order.id}&saved=1`);
      } else setAttempt((n) => n + 1);
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e.message : "Save not confirmed.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const locked =
    busy || Boolean(pending) || !ready || order?.status !== "open" || !editing;
  const quantities = order ? orderQuantities(order) : null,
    total =
      order?.lines.reduce(
        (sum, item) => sum + item.quantity * item.estimatedRate,
        0,
      ) || 0;
  const location =
    boot.data?.locations.find((l) => l.company_entity_id === entity)?.id || "";
  const readyLines = order?.lines.filter((l) => l.kind === "ready") || [],
    readyQuantity = readyLines.reduce((n, l) => n + l.quantity, 0);
  const mixedEditor = Boolean(
    order &&
    !order.revision &&
    editing &&
    order.lines.some((line) => isMixedCustomOrder(order, line)),
  );
  async function reviewRevision() {
    if (!order || lock.current || pending) return;
    let direct: SalesOrder["productionImpactReview"] | undefined;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      validateSalesOrder(order);
      const response = await fetch("/api/sales/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity,
          operation: crypto.randomUUID(),
          action: "preview",
          order,
        }),
      });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.impacts))
        throw Error(
          body.error || "Could not check the work for this order. Nothing saved.",
        );
      const impacts = body.impacts as OrderProductionImpact[];
      setProductionImpacts(impacts);
      // Only work that is already with a karigar needs a second look before saving.
      if (
        impacts.some((impact) =>
          (impact.issues || []).some((issue) => issue.status === "active"),
        )
      ) {
        setRevisionStage("review");
        return;
      }
      direct = {
        revision: order.revision,
        allocationIds: impacts.map((impact) => impact.allocationId),
      };
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
    if (direct) await submit("save", direct);
  }
  if (order && (params.get("cancel") === "1" || pending?.action === "cancel"))
    return (
      <SalesOrderCancellation
        order={order}
        ready={ready}
        pending={Boolean(pending)}
        busy={busy}
        error={error}
        confirm={() => void submit("cancel")}
        recover={() => void submit("cancel")}
        back={() => {
          setError("");
          router.replace(`/sales/orders?id=${order.id}`);
        }}
      />
    );
  if (revisionSource && order)
    return (
      <>
        <SalesOrderRevisionFlow
          source={revisionSource}
          order={order}
          stage={revisionStage}
          impacts={productionImpacts}
          busy={busy}
          pending={Boolean(pending)}
          error={error}
          update={(id, instructions) =>
            change((d) => {
              const item = d.lines.find((l) => l.id === id);
              if (item) item.instructions = instructions;
            })
          }
          media={(line) => setLine(structuredClone(line))}
          review={() => void reviewRevision()}
          confirm={() =>
            void submit("save", {
              revision: order.revision,
              allocationIds: productionImpacts.map((i) => i.allocationId),
            })
          }
          recover={() => void submit(pending?.action || "save")}
          back={() => {
            if (revisionStage === "review") setRevisionStage("edit");
            else {
              setOrder(structuredClone(revisionSource));
              localStorage.removeItem(key);
              setEditing(false);
              setRevisionSource(null);
              setError("");
            }
          }}
          discard={() => {
            setOrder(structuredClone(revisionSource));
            localStorage.removeItem(key);
            setEditing(false);
            setRevisionSource(null);
            setError("");
          }}
        />
        {line ? (
          <OrderCustomItemSheet
            entity={entity}
            order={order.id}
            line={line}
            setLine={setLine}
            onClose={() => setLine(null)}
            onSave={() => {
              change((d) => {
                const i = d.lines.findIndex((l) => l.id === line.id);
                if (i >= 0) d.lines[i] = line;
              });
              setLine(null);
            }}
          />
        ) : null}
      </>
    );
  return (
    <section
      className={
        "so-screen sales-v2-order-editor" +
        (mixedEditor ? " so-mixed-source" : "")
      }
      data-figma-node={
        mixedEditor
          ? order?.lines.some((line) => line.fulfilment === "Source")
            ? "2957:28234"
            : "2957:28163"
          : fromVisit
            ? "2464:13787"
            : "2464:13734"
      }
    >
      <TaskHeader
        title={
          order?.revision && !editing
            ? "Sales Order"
            : fromVisit && !id
              ? "New Sales Order"
              : id ? "Sales Order" : "New Sales Order"
        }
        backIcon={mixedEditor ? undefined : "invoice"}
        back={
          params.get("actions") === "1"
            ? `/sales/orders/fulfilment?id=${id}&entity=${entity}`
            : "/sales/orders"
        }
      />
      {order && ready && !editing && !pending && !error ? (
        params.get("actions") === "1" ? (
          <SalesOrderActions
            order={order}
            overview={overview}
            onEdit={() => {
              setRevisionSource(structuredClone(order));
              setRevisionStage("edit");
              setProductionImpacts([]);
              setEditing(true);
            }}
            onCancel={() =>
              router.replace(`/sales/orders?id=${order.id}&cancel=1`)
            }
          />
        ) : overview && !overview.custodyId ? (
          // One Sales Order page: the saved order opens on the order page itself.
          <OpenSalesOrder href={`/sales/orders/fulfilment?id=${order.id}&entity=${entity}`} />
        ) : (
          <SalesOrderDetails
            order={order}
            overview={overview}
            justSaved={params.get("saved") === "1"}
          />
        )
      ) : (
        <div className="so-body">
          {error ? (
            <div role="alert">
              {error}
              <Button disabled={busy} onClick={() => setAttempt((n) => n + 1)}>
                Reload saved order
              </Button>
            </div>
          ) : null}
          {!ready && !error ? <p role="status">Opening Sales Order…</p> : null}
          {pending ? (
            <div role="status">
              <p>
                Save status is uncertain. Check the original request before
                editing.
              </p>
              <Button
                disabled={busy}
                onClick={() => void submit(pending.action)}
              >
                Check original order save
              </Button>
            </div>
          ) : null}
          {order ? (
            <>
              {order.revision > 0 ? (
                <p className="so-caption">
                  {shortRefs(order.reference)} · revision {order.revision} · {order.status}
                </p>
              ) : null}
              {order.revision > 0 && !editing ? (
                <div className="wf-order-actions">
                  <Link
                    className="tf-button tf-primary"
                    href={`/sales/orders/fulfilment?id=${order.id}&entity=${entity}`}
                  >
                    Order fulfillment
                  </Link>
                  {order.status === "open" &&
                  order.lines.some(
                    (line) =>
                      line.kind === "custom" &&
                      line.fulfilment === "Make" &&
                      line.quantity > line.invoiced + line.cancelled,
                  ) ? (
                    <Link
                      className="tf-button tf-primary"
                      href={`/production?section=orders&sourceOrder=${order.id}&entity=${entity}`}
                    >
                      Start production
                    </Link>
                  ) : null}
                  <Button
                    disabled={
                      busy || Boolean(pending) || order.status !== "open"
                    }
                    onClick={() => setEditing(true)}
                  >
                    Edit sales order
                  </Button>
                </div>
              ) : null}
              {mixedEditor ? (
                <>
                  <div className="so-mixed-heading">
                    <h2>Customer</h2>
                    <button
                      disabled={locked}
                      onClick={() => setSheet("customer")}
                    >
                      Change
                    </button>
                  </div>
                  <DirectoryRecord
                    name={order.customer.name || "Choose customer"}
                    detail={
                      order.customer.phone
                        ? "Phone · •••• " + order.customer.phone.slice(-4)
                        : "Phone optional"
                    }
                    disabled={locked}
                    onClick={() => setSheet("customer")}
                  />
                </>
              ) : (
                <div className="so-customer">
                  <div>
                    <small>CUSTOMER</small>
                    <strong>
                      {order.customer.name ||
                        (fromVisit ? "Walk-in" : "Choose customer")}
                    </strong>
                    <span>
                      {order.customer.phone
                        ? `${fromVisit ? "Phone · " : ""}•••• ${order.customer.phone.slice(-4)}`
                        : fromVisit && !order.customer.id
                          ? "No customer selected"
                          : "Phone optional"}
                    </span>
                  </div>
                  <button
                    disabled={locked}
                    onClick={() => setSheet("customer")}
                  >
                    Change ›
                  </button>
                </div>
              )}
              <label className="so-date">
                <span>{mixedEditor ? "Needed by" : "NEEDED BY"}</span>
                <span className="so-date-value">
                  {invoiceDate(order.neededBy) || "Choose date"}
                </span>
                <input
                  type="date"
                  aria-label="Needed by"
                  disabled={locked}
                  value={order.neededBy}
                  onChange={(e) =>
                    change((d) => {
                      d.neededBy = e.target.value;
                    })
                  }
                />
              </label>
              <div className="so-section-heading">
                <h2>Items</h2>
                {!mixedEditor && <span>{quantities?.ordered || 0} pieces</span>}
              </div>
              {mixedEditor ? (
                <DirectoryRecord
                  name="Ready-made"
                  detail={readyOrderGroupLabel(readyLines)}
                  value={money(
                    readyLines.reduce(
                      (n, l) => n + l.quantity * l.estimatedRate,
                      0,
                    ),
                  )}
                  expanded={readyExpanded}
                  label={
                    readyExpanded
                      ? "Collapse ready-made items"
                      : "Expand ready-made items"
                  }
                  disabled={locked}
                  onClick={() => setReadyExpanded(!readyExpanded)}
                />
              ) : readyLines.length ? (
                <button
                  className="so-line so-ready-group"
                  disabled={locked}
                  aria-expanded={readyExpanded}
                  onClick={() => setReadyExpanded(!readyExpanded)}
                >
                  <span className="so-neutral-preview">{readyQuantity}</span>
                  <span className="so-line-description">
                    <strong>Ready-made</strong>
                    <small>
                      {new Set(readyLines.map((l) => l.productId)).size}{" "}
                      {new Set(readyLines.map((l) => l.productId)).size === 1
                        ? "design"
                        : "designs"}{" "}
                      · {readyQuantity} pieces
                    </small>
                  </span>
                  <span>
                    <strong>
                      {money(
                        readyLines.reduce(
                          (n, l) => n + l.quantity * l.estimatedRate,
                          0,
                        ),
                      )}
                    </strong>
                    <small>{readyExpanded ? "Done" : "Edit ›"}</small>
                  </span>
                </button>
              ) : null}
              {order.lines
                .filter((item) => item.kind !== "ready" || readyExpanded)
                .map((item) =>
                  mixedEditor ? (
                    <DirectoryRecord
                      key={item.id}
                      name={item.name}
                      detail={[
                        item.colour,
                        item.quantity + (item.quantity === 1 ? " pc" : " pcs"),
                        { Make: "to make", Source: "to buy", Later: "decide later" }[
                          item.fulfilment as string
                        ] || item.fulfilment,
                        item.code,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      value={money(item.quantity * item.estimatedRate)}
                      disabled={locked}
                      onClick={() => setLine(structuredClone(item))}
                    />
                  ) : (
                    <button
                      className="so-line"
                      key={item.id}
                      disabled={locked}
                      onClick={() => setLine(structuredClone(item))}
                    >
                      <span className="so-neutral-preview">
                        {item.kind === "ready" ? item.quantity : "REF"}
                      </span>
                      <span className="so-line-description">
                        <strong>{item.name}</strong>
                        <small>
                          {item.colour ? `${item.colour} · ` : ""}
                          {item.quantity}{" "}
                          {["pcs", "pc", "piece", "pieces"].includes(
                            item.unit.toLowerCase(),
                          )
                            ? item.quantity === 1
                              ? "piece"
                              : "pieces"
                            : item.unit}
                        </small>
                        <small>
                          {item.fulfilment}
                          {item.code ? ` · ${item.code}` : ""}
                        </small>
                      </span>
                      <span>
                        <strong>
                          {money(item.quantity * item.estimatedRate)}
                        </strong>
                        <small>
                          {editing
                            ? "Edit ›"
                            : `${item.invoiced} invoiced · ${item.quantity - item.invoiced - item.cancelled} remaining`}
                        </small>
                      </span>
                    </button>
                  ),
                )}
              {editing ? (
                <div className="so-add-row">
                  <button
                    disabled={locked || !location}
                    onClick={() => setSheet("catalogue")}
                  >
                    + Catalogue
                  </button>
                  <button
                    disabled={locked}
                    onClick={() =>
                      setLine({
                        id: crypto.randomUUID(),
                        kind: "custom",
                        name: "",
                        code: "",
                        colour: "",
                        quantity: 1,
                        unit: "pcs",
                        estimatedRate: 0,
                        fulfilment: "Later",
                        instructions: "",
                        instructionVersion: 1,
                        invoiced: 0,
                        cancelled: 0,
                      })
                    }
                  >
                    + Custom
                  </button>
                  <button
                    disabled={locked}
                    onClick={() => router.push("/sales/services?new=1")}
                  >
                    + Alteration
                  </button>
                </div>
              ) : null}
              {mixedEditor ? (
                <>
                  <DirectoryRecord
                    name="Advance"
                    detail={
                      order.initialAdvance
                        ? money(order.initialAdvance.amount) +
                          " · " +
                          order.initialAdvance.method
                        : "None · Add"
                    }
                    disabled={locked}
                    onClick={() => setSheet("advance")}
                  />
                  <div className="so-mixed-quote">
                    <span>Order total</span>
                    <span>{money(total)}</span>
                  </div>
                </>
              ) : order.revision === 0 ? (
                <button
                  className="so-advance-row"
                  disabled={locked}
                  onClick={() => setSheet("advance")}
                >
                  <span>Advance</span>
                  <span>
                    {order.initialAdvance
                      ? `${money(order.initialAdvance.amount)} · ${order.initialAdvance.method}`
                      : "None · Add ›"}
                  </span>
                </button>
              ) : null}
              {order.revision > 0 && order.status === "open" ? (
                <Button
                  variant="danger"
                  disabled={busy || Boolean(pending) || !ready}
                  onClick={() =>
                    router.replace(`/sales/orders?id=${order.id}&cancel=1`)
                  }
                >
                  Cancel these items
                </Button>
              ) : null}
              {history.length ? (
                <details>
                  <summary>Order revision history</summary>
                  {history.map((revision) => (
                    <p key={revision.revision}>
                      Revision {revision.revision} · {revision.action} ·{" "}
                      {revision.document.lines
                        .map(
                          (item) =>
                            `${item.name}: instructions v${item.instructionVersion}`,
                        )
                        .join("; ")}
                    </p>
                  ))}
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      )}
      {order?.status === "open" && editing ? (
        <footer className="so-footer">
          <strong>
            {quantities?.ordered || 0} {mixedEditor ? "pcs" : "pieces"} ·{" "}
            {money(total)}
          </strong>
          <Button
            variant="primary"
            disabled={locked}
            onClick={() =>
              order.customer.id ? void submit("save") : setSheet("customer")
            }
          >
            {busy
              ? "Saving…"
              : order.customer.id
                ? "Save Sales Order"
                : "Choose customer"}
          </Button>
          {!mixedEditor && (
            <small>
              {fromWhatsapp &&
              order.lines.some((line) => line.estimatedRate === 0)
                ? "No price was read from WhatsApp. Add one, or it is saved as ₹0. "
                : ""}
              {!order.customer.id
                ? "Choose a customer before saving a committed Sales Order."
                : order.lines.some((line) => line.fulfilment === "Source")
                  ? "Supplier purchase is separate; stock enters on receipt"
                  : order.initialAdvance
                    ? `Saves demand and one verified ${money(order.initialAdvance.amount)} advance; no inventory is sold`
                    : fromVisit
                      ? "Saving confirms customer demand; no inventory is sold yet"
                      : "Production can be started from the saved order"}
            </small>
          )}
        </footer>
      ) : null}
      {sheet === "advance" && order ? (
        <InitialOrderAdvance
          value={order.initialAdvance}
          busy={busy}
          close={() => setSheet(null)}
          stage={(value) =>
            change((d) => {
              if (value) d.initialAdvance = value;
              else delete d.initialAdvance;
            })
          }
        />
      ) : null}
      {sheet === "customer" ? (
        <SalesCustomer
          entity={entity}
          current={order?.customer.id}
          close={() => setSheet(null)}
          select={(customer) => {
            change((d) => {
              d.customer = customer;
            });
            setSheet(null);
          }}
        />
      ) : null}
      {sheet === "catalogue" ? (
        <Sheet title="Catalogue" onClose={() => setSheet(null)}>
          <OrderCatalogue
            entity={entity}
            location={location}
            select={(item) => {
              change((d) => {
                d.lines.push({
                  id: crypto.randomUUID(),
                  kind: "ready",
                  productId: item.product.id,
                  name: item.line.name,
                  code: item.line.code,
                  colour: item.line.variant || "",
                  quantity: 1,
                  unit: item.line.unit,
                  estimatedRate: item.line.rate,
                  fulfilment: "Ready",
                  instructions: "",
                  instructionVersion: 1,
                  invoiced: 0,
                  cancelled: 0,
                });
              });
              setSheet(null);
            }}
          />
        </Sheet>
      ) : null}
      {line?.kind === "custom" && order ? (
        <OrderCustomItemSheet
          entity={entity}
          order={order.id}
          line={line}
          setLine={setLine}
          onClose={() => setLine(null)}
          onSave={() => {
            change((d) => {
              const index = d.lines.findIndex((item) => item.id === line.id);
              if (index < 0) d.lines.push(line);
              else d.lines[index] = line;
            });
            setLine(null);
          }}
        />
      ) : line ? (
        <Sheet
          title={line.kind === "custom" ? "Custom item" : "Ready-made item"}
          onClose={() => setLine(null)}
        >
          <div className="so-edit-fields">
            {(["name", "code", "colour"] as const).map((field) => (
              <label key={field}>
                {field === "name"
                  ? "Item name"
                  : field === "code"
                    ? "Reference code"
                    : "Colour"}
                <input
                  value={line[field]}
                  maxLength={field === "name" ? 500 : 100}
                  onChange={(e) =>
                    setLine({ ...line, [field]: e.target.value })
                  }
                />
              </label>
            ))}
            <label>
              Quantity
              <input
                type="number"
                min="0.001"
                step="any"
                value={line.quantity}
                onChange={(e) =>
                  setLine({ ...line, quantity: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Unit
              <select
                value={line.unit}
                onChange={(e) => setLine({ ...line, unit: e.target.value })}
              >
                {["pcs", "set", "m", "mtr", "kg"].map((unit) => (
                  <option key={unit}>{unit}</option>
                ))}
              </select>
            </label>
            <label>
              Price
              <input
                type="number"
                min="0"
                step="0.01"
                value={line.estimatedRate}
                onChange={(e) =>
                  setLine({ ...line, estimatedRate: Number(e.target.value) })
                }
              />
            </label>
            {line.kind === "custom" ? (
              <label>
                How will you get it?
                <select
                  aria-label="Fulfilment"
                  value={line.fulfilment}
                  onChange={(e) =>
                    setLine({
                      ...line,
                      fulfilment: e.target
                        .value as SalesOrderLine["fulfilment"],
                    })
                  }
                >
                  {["Make", "Source", "Later"].map((option) => (
                    <option key={option} value={option}>{{ Make: "Make it", Source: "Buy it", Later: "Decide later" }[option]}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label>
              Instructions
              <textarea
                value={line.instructions}
                maxLength={10000}
                onChange={(e) =>
                  setLine({ ...line, instructions: e.target.value })
                }
              />
            </label>
            {error ? <p role="alert">{error}</p> : null}
            <Button
              variant="primary"
              onClick={() => {
                if (!order) return;
                try {
                  validateSalesOrderLine(line);
                  change((d) => {
                    const index = d.lines.findIndex(
                      (item) => item.id === line.id,
                    );
                    if (index < 0) d.lines.push(line);
                    else d.lines[index] = line;
                  });
                  setLine(null);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Use item
            </Button>
          </div>
        </Sheet>
      ) : null}
      {reviewImpact && order ? (
        <Sheet
          title="Change order"
          paused={busy}
          onClose={() => setReviewImpact(false)}
        >
          <p>
            These saved Production allocations keep their original instructions.
            Existing Job Issues will not be changed. Production must review the
            new customer request separately.
          </p>
          {productionImpacts.map((impact) => (
            <div key={impact.allocationId}>
              <strong>
                {order.lines.find((l) => l.id === impact.lineId)?.name}
              </strong>
              <small>Production plan {impact.productionOrderId}</small>
              <p>
                Original: {impact.original.instructions || "No text recorded"}
              </p>
              <p>
                Requested: {impact.requested.instructions || "No text recorded"}
              </p>
            </div>
          ))}
          <Button
            variant="primary"
            disabled={busy || Boolean(pending)}
            onClick={() =>
              void submit("save", {
                revision: order.revision,
                allocationIds: productionImpacts.map((i) => i.allocationId),
              })
            }
          >
            Save change
          </Button>
        </Sheet>
      ) : null}
    </section>
  );
}
function OrderCatalogue({
  entity,
  location,
  select,
}: {
  entity: string;
  location: string;
  select: (item: CatalogueItem) => void;
}) {
  const [items, setItems] = useState<CatalogueItem[]>([]),
    [q, setQ] = useState(""),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    setBusy(true);
    setError("");
    const timer = setTimeout(
      () =>
        void readJSON(
          `/api/sales/catalogue?${new URLSearchParams({ entity, location, q, cursor: String(offset) })}`,
          c.signal,
        )
          .then((body) => {
            if (c.signal.aborted) return;
            setItems((old) => (offset ? [...old, ...body.items] : body.items));
            setNext(body.next);
          })
          .catch((e) => {
            if (!c.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!c.signal.aborted) setBusy(false);
          }),
      200,
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [entity, location, q, offset]);
  return (
    <div className="so-edit-fields">
      <input
        aria-label="Search catalogue"
        placeholder="Search catalogue"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOffset(0);
          setItems([]);
        }}
      />
      {error ? <p role="alert">{error}</p> : null}
      {items.map((item) => (
        <button
          className="so-catalogue-row"
          key={item.product.id}
          onClick={() => select(item)}
        >
          <strong>{item.line.name}</strong>
          <small>
            {item.line.code} · {variantLabel(item.line.variant)}
          </small>
          <span>{money(item.line.rate)}</span>
        </button>
      ))}
      {busy ? <p role="status">Loading catalogue…</p> : null}
      {next !== null ? (
        <Button disabled={busy} onClick={() => setOffset(next)}>
          Load more items
        </Button>
      ) : null}
    </div>
  );
}

function OpenSalesOrder({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(href);
  }, [router, href]);
  return <p role="status">Opening the Sales Order…</p>;
}
