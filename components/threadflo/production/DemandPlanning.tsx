"use client";
import { productionDetailHref } from "@/lib/production/detail-navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { ApprovedIcon } from "../ApprovedIcon";
import { Button, DirectoryRecord, RecordIdentity, Sheet, TaskHeader, TertiaryAction } from "../ui";
import { PrimaryActionBar, QuantityInput } from "../foundation";
import { ProductionFlow } from "./ProductionFlow";
import {
  ProductionSourceEvidence,
  PlanningSourceEvidence,
} from "../sales/ProductionSourceEvidence";
import {
  demandCompatibility,
  demandLineKey,
  selectedDemand,
  validateDemandPlan,
  type DemandPlanRequest,
  type UnplannedOrder,
} from "@/lib/production/demand-planning";
import type { ProductionOrder } from "@/lib/production/orders";
import {
  createdDemandGroups,
  demandPresentationGroups,
  type DemandExecution,
} from "@/lib/production/demand-presentation";
import {
  validPlanExecutionAttachments,
  readPendingPlanOriginal,
} from "@/lib/production/pending-plan-media";
import { PendingPlanMedia } from "./PendingPlanMedia";
import { DirectDemandPlan } from "./DirectDemandPlan";
import { FulfilmentDemandPlan } from "./FulfilmentDemandPlan";
import {
  fulfilmentPlanningSource,
  type FulfilmentPlanningSource,
} from "@/lib/production/fulfilment-plan";
import "./demand-planning.css";

/** Operational O25–31 planning. Selection is not a reservation or Job Issue.
 * The command retains separate source allocations and snapshots for a batch. */
export function DemandPlanning({
  entity,
  user,
  orders,
  open,
  initialOrder = "",
  orderEntry = false,
  fulfilmentEntry = false,
  canWrite,
  onOpen,
  onClose,
  onCreated,
  onIssue,
}: {
  entity: string;
  user: string;
  orders: UnplannedOrder[];
  open: boolean;
  initialOrder?: string;
  orderEntry?: boolean;
  fulfilmentEntry?: boolean;
  canWrite: boolean;
  onOpen: () => void;
  onClose: () => void;
  onCreated: () => void;
  onIssue: (order: ProductionOrder) => void;
}) {
  const router = useRouter();
  const cache = `threadflo:demand-plan:v1:${user}:${entity}`;
  const [stage, setStage] = useState<"select" | "edit" | "created">("select"),
    [selected, setSelected] = useState<Record<string, number>>({}),
    [name, setName] = useState(""),
    [workType, setWorkType] = useState(""),
    [due, setDue] = useState(""),
    [preferredWorker, setPreferredWorker] = useState<{
      id: string;
      name: string;
    } | null>(null),
    [direct, setDirect] = useState(false),
    [overrides, setOverrides] = useState<Record<string, DemandExecution>>({}),
    [pending, setPending] = useState<DemandPlanRequest | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [created, setCreated] = useState<ProductionOrder | null>(null),
    [sheet, setSheet] = useState<"sources" | "quantities" | string | null>(
      null,
    ),
    [barcode, setBarcode] = useState(""),
    [scanning, setScanning] = useState(false),
    [query, setQuery] = useState("");
  const [fulfilmentSource, setFulfilmentSource] =
      useState<FulfilmentPlanningSource | null>(null),
    [sourceError, setSourceError] = useState(""),
    [sourceAttempt, setSourceAttempt] = useState(0),
    [workConfirmation, setWorkConfirmation] = useState(false);
  const [mediaBlocked, setMediaBlocked] = useState<Record<string, boolean>>({});
  const [mediaUploading, setMediaUploading] = useState<Record<string, boolean>>(
    {},
  );
  const mediaStatus = useCallback(
    (key: string, blocked: boolean) =>
      setMediaBlocked((old) =>
        old[key] === blocked ? old : { ...old, [key]: blocked },
      ),
    [],
  );
  const mediaUnavailable = Object.values(mediaBlocked).some(Boolean);
  const mediaUploadStatus = useCallback(
    (key: string, uploading: boolean) =>
      setMediaUploading((old) =>
        old[key] === uploading ? old : { ...old, [key]: uploading },
      ),
    [],
  );
  const lock = useRef(false),
    booted = useRef(false),
    sourceOpened = useRef(""),
    alive = useRef(true),
    uncertain = useRef(false),
    corrupt = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    try {
      const retained = JSON.parse(localStorage.getItem(cache) || "null");
      if (retained) {
        if (
          retained.entity !== entity ||
          !retained.selected ||
          typeof retained.selected !== "object" ||
          typeof retained.name !== "string" ||
          typeof retained.workType !== "string" ||
          typeof retained.due !== "string"
        )
          throw Error("Invalid planning recovery");
        if (retained.pending) {
          validateDemandPlan(retained.pending);
          if (retained.pending.entity !== entity)
            throw Error("Invalid planning store");
          setPending(retained.pending);
          uncertain.current = true;
        }
        setSelected(retained.selected);
        setName(retained.name);
        setWorkType(retained.workType);
        setDue(retained.due);
        if (
          retained.preferredWorker !== undefined &&
          retained.preferredWorker !== null &&
          (typeof retained.preferredWorker !== "object" ||
            typeof retained.preferredWorker.id !== "string" ||
            typeof retained.preferredWorker.name !== "string")
        )
          throw Error("Invalid preferred worker recovery");
        setPreferredWorker(retained.preferredWorker || null);
        setDirect(retained.direct === true);
        const execution = retained.overrides || {};
        if (
          !execution ||
          typeof execution !== "object" ||
          Array.isArray(execution) ||
          Object.values(execution).some((value) => {
            if (!value || typeof value !== "object") return true;
            const row = value as DemandExecution;
            return (
              typeof row.description !== "string" ||
              !row.description.trim() ||
              row.description.length > 500 ||
              typeof row.instructions !== "string" ||
              row.instructions.length > 10000 ||
              (row.executionAttachments !== undefined &&
                !validPlanExecutionAttachments(row.executionAttachments))
            );
          })
        )
          throw Error("Invalid execution recovery");
        setOverrides(execution);
        setStage("edit");
        onOpen();
      }
      const mediaPrefix = `threadflo:pending-plan-media:v1:${user}:${entity}:`;
      const blocked: Record<string, boolean> = {};
      for (const key of Object.keys(localStorage).filter((key) =>
        key.startsWith(mediaPrefix),
      )) {
        const value = JSON.parse(localStorage.getItem(key) || "null");
        const original = readPendingPlanOriginal(value, {
          entity,
          order: value?.order,
          line: value?.line,
          revision: value?.revision,
        });
        if (key !== mediaPrefix + demandLineKey(original.order, original.line))
          throw Error("Invalid media recovery scope");
        blocked[demandLineKey(original.order, original.line)] = true;
      }
      setMediaBlocked(blocked);
    } catch {
      setError(
        "The retained planning request could not be read. Keep this device and resolve the original request before creating another.",
      );
      onOpen();
      lock.current = true;
      corrupt.current = true;
    }
    booted.current = true;
  }, [cache, entity, onOpen, user]);
  const rows = selectedDemand(orders, selected),
    sources = [
      ...new Map(rows.map((row) => [row.order.id, row.order])).values(),
    ],
    quantity = rows.reduce((n, row) => n + row.quantity, 0),
    unit = rows[0]?.line.unit || "pcs",
    groups = demandPresentationGroups(rows, overrides),
    directEdit = direct && stage === "edit" && rows.length === 1,
    requestedSource = orders.find(
      (order) => order.id === initialOrder && order.sourceKind === "order",
    ),
    fulfilmentEdit =
      fulfilmentEntry &&
      Boolean(initialOrder) &&
      stage === "edit" &&
      sources.length === 1 &&
      sources[0].id === initialOrder,
    remainingPlan = fulfilmentEdit && directEdit && ["pc", "pcs"].includes(unit) &&
      Boolean(fulfilmentSource?.state.order.lines.some(line => line.kind === "ready" && line.invoiced > 0)),
    // One custom item from a Sales Order uses the approved Production Order page,
    // whichever page it was opened from.
    orderPlan = remainingPlan || (directEdit && (orderEntry || fulfilmentEntry) && sources[0]?.id === initialOrder && ["pc", "pcs"].includes(unit)),
    fulfilmentMode = fulfilmentEdit && !orderPlan,
    fulfilmentHref = `/sales/orders/fulfilment?id=${initialOrder}&entity=${entity}`;
  useEffect(() => {
    if (!open || !fulfilmentEntry || !requestedSource) return;
    const controller = new AbortController();
    setFulfilmentSource(null);
    setSourceError("");
    void fetch(
      `/api/sales/fulfilment?${new URLSearchParams({ entity, order: requestedSource.id })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body: unknown = await response.json();
        if (!response.ok)
          throw Error(
            "The original Sales Order could not be read. Retry before creating its plan.",
          );
        const verified = fulfilmentPlanningSource(
          body,
          requestedSource,
          entity,
        );
        if (!controller.signal.aborted) setFulfilmentSource(verified);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setSourceError(
            reason instanceof Error
              ? reason.message
              : "The source could not be verified.",
          );
      });
    return () => controller.abort();
  }, [entity, open, fulfilmentEntry, requestedSource, sourceAttempt]);
  useEffect(() => {
    if (
      !booted.current ||
      !open ||
      !initialOrder ||
      sourceOpened.current === initialOrder ||
      pending ||
      created ||
      stage !== "select"
    )
      return;
    const source = orders.find(
      (order) => order.id === initialOrder && order.sourceKind === "order",
    );
    if (!source) return;
    sourceOpened.current = initialOrder;
    if (
      source.lines.length === 1 ||
      (fulfilmentEntry &&
        source.lines.length > 0 &&
        source.lines.every(
          (line) =>
            demandCompatibility(line) === demandCompatibility(source.lines[0]),
        ))
    ) {
      const line = source.lines[0];
      setSelected(
        Object.fromEntries(
          source.lines.map((row) => [
            demandLineKey(source.id, row.id),
            row.quantity,
          ]),
        ),
      );
      setName(`${source.customer} · ${line.name}`.slice(0, 200));
      setDue(source.neededBy || "");
      setDirect(true);
      setStage("edit");
    }
  }, [open, initialOrder, orders, pending, created, stage, fulfilmentEntry]);
  function toggle(
    order: UnplannedOrder,
    line: UnplannedOrder["lines"][number],
  ) {
    if (pending || busy) return;
    const key = demandLineKey(order.id, line.id);
    if (selected[key] !== undefined) {
      setSelected((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      setError("");
      return;
    }
    if (
      rows.length &&
      demandCompatibility(rows[0].line) !== demandCompatibility(line)
    ) {
      setError(
        "Choose compatible reference items and units for one batch. The existing selection is unchanged.",
      );
      return;
    }
    setSelected((current) => ({ ...current, [key]: line.quantity }));
    setError("");
  }
  function edit() {
    if (!rows.length) return;
    if (!name)
      setName(
        (sources.length > 1
          ? `Batch · ${rows[0].line.name}`
          : `${sources[0].customer} · ${rows[0].line.name}`
        ).slice(0, 200),
      );
    if (!due)
      setDue(
        sources
          .map((source) => source.neededBy || "")
          .filter(Boolean)
          .sort()[0] || "",
      );
    setStage("edit");
    setError("");
  }
  function retain(close = true) {
    if (corrupt.current) {
      if (close) onClose();
      return false;
    }
    try {
      localStorage.setItem(
        cache,
        JSON.stringify({
          entity,
          selected,
          name,
          workType,
          due,
          preferredWorker,
          direct,
          overrides,
          pending,
        }),
      );
      if (close) onClose();
      return true;
    } catch {
      setError(
        "Could not retain this plan on this device. Keep it open; nothing new was submitted.",
      );
      return false;
    }
  }
  async function commit(original?: DemandPlanRequest) {
    if (lock.current || busy || !canWrite || (!original && mediaUnavailable))
      return;
    let body: DemandPlanRequest;
    try {
      body =
        original ||
        validateDemandPlan(
          {
            entity,
            operationId: crypto.randomUUID(),
            name: name.trim(),
            workType: workType.trim(),
            due,
            ...(preferredWorker
              ? { preferredWorkerId: preferredWorker.id }
              : {}),
            planLines: rows.map(({ order, line, quantity }) => ({
              orderId: order.id,
              lineId: line.id,
              revision: order.revision,
              quantity,
              ...(overrides[demandLineKey(order.id, line.id)] || {}),
            })),
          },
          orders,
        );
      localStorage.setItem(
        cache,
        JSON.stringify({
          entity,
          selected,
          name,
          workType,
          due,
          preferredWorker,
          direct,
          overrides,
          pending: body,
        }),
      );
    } catch (reason) {
      setError((reason as Error).message);
      return;
    }
    const wasUncertain = uncertain.current;
    lock.current = true;
    setBusy(true);
    setError("");
    setPending(body);
    uncertain.current = true;
    try {
      const response = await fetch("/api/production/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        result = await response.json();
      if (!response.ok) {
        if (!wasUncertain && [400, 409].includes(response.status)) {
          setPending(null);
          uncertain.current = false;
          localStorage.setItem(
            cache,
            JSON.stringify({
              entity,
              selected,
              name,
              workType,
              due,
              preferredWorker,
              direct,
              overrides,
            }),
          );
        }
        throw Error(
          result.error ||
            "Planning was not confirmed. Retry the original request.",
        );
      }
      if (!result.order?.id || result.order.entity !== entity)
        throw Error(
          "The saved plan could not be verified. Retry the original request.",
        );
      try {
        localStorage.removeItem(cache);
      } catch {
        /* Exact original request may safely replay after recovery. */
      }
      if (alive.current) {
        setPending(null);
        setCreated(result.order);
        setStage("created");
        setSheet(null);
        onCreated();
        if (
          fulfilmentEntry && !orderPlan &&
          initialOrder &&
          body.planLines.every((row) => row.orderId === initialOrder)
        )
          router.push(fulfilmentHref);
      }
    } catch (reason) {
      if (alive.current) setError((reason as Error).message);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function finish() {
    setCreated(null);
    setSelected({});
    setName("");
    setWorkType("");
    setDue("");
    setPreferredWorker(null);
    setDirect(false);
    setOverrides({});
    setStage("select");
    sourceOpened.current = "";
    onClose();
  }
  function close() {
    if (busy) return;
    if (created) {
      finish();
      if (fulfilmentEntry && initialOrder) router.push(fulfilmentHref);
      return;
    }
    if (stage === "select" && !rows.length && !pending) {
      onClose();
      if (fulfilmentEntry && initialOrder) router.push(fulfilmentHref);
      return;
    }
    if (retain() && fulfilmentEntry && initialOrder)
      router.push(fulfilmentHref);
  }
  const filtered = orders
    .filter((order) => order.sourceKind === "order")
    .flatMap((order) => order.lines.map((line) => ({ order, line })))
    .filter(({ order, line }) =>
      `${order.reference} ${order.customer} ${line.name} ${line.code} ${line.colour} ${line.size}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  const confirmed = stage === "created" && created;
  const allocations = created?.sourceAllocations || [];
  const sourceRefs = [...new Set(allocations.map(row => row.reference))];
  const batch = sourceRefs.length > 1;
  const singleSalesSource = confirmed && (orderEntry || fulfilmentEntry) && !batch && initialOrder &&
    (created.sourceOrderId === initialOrder || allocations.some(row => row.orderId === initialOrder))
    ? sourceRefs[0] || created.sourceReference : undefined;
  function openCreatedOrder() {
    if (!created) return;
    const href = productionDetailHref(created, entity, initialOrder, fulfilmentMode);
    finish();
    router.push(href);
  }
  const title = orderPlan ? "Production Order" : fulfilmentMode
    ? "Plan production"
    : stage === "select"
      ? "Select Sales Orders"
      : stage === "created"
        ? "Production Order"
        : directEdit
          ? "New production"
          : sources.length > 1
            ? "Batch Production Order"
            : "Production Order";
  if (!open) return null;
  return (
    <ProductionFlow
      consolidated
      className={`demand-planning${orderPlan ? " demand-order-plan checkout-native-task" : ""}${fulfilmentMode ? " fulfilment-demand-plan" : directEdit ? " demand-direct" : ""}`}
      label={title}
      onClose={close}
      locked={busy}
    >
      <TaskHeader
        title={title}
        context={singleSalesSource ? "From " + singleSalesSource : orderPlan ? sources[0].reference + " · " + sources[0].customer : confirmed ? created.reference : undefined}
        backIcon={
          confirmed || fulfilmentMode || orderPlan ? undefined : directEdit ? "invoice" : "people"
        }
        onBack={
          fulfilmentMode
            ? close
            : stage === "select"
              ? undefined
              : () => {
                  if (pending || created) close();
                  else if (directEdit) close();
                  else setStage("select");
                }
        }
        disabled={busy}
        action={
          stage === "select" ? (
            <Button variant="contextual" onClick={close} disabled={busy}>
              Cancel
            </Button>
          ) : undefined
        }
      />
      <div
        className={`demand-planning-content ${stage === "select" ? "demand-selection" : confirmed ? "demand-confirmed" : ""}`}
        data-figma-node={
          fulfilmentMode
            ? "2471:10537"
            : stage === "select"
              ? rows.length > 1
                ? "2464:14982"
                : rows.length
                  ? "2464:15100"
                  : "2464:14959"
              : stage === "created"
                ? singleSalesSource ? "2957:28754" : batch
                  ? "2941:25125"
                  : "2941:25994"
                : remainingPlan ? "2960:32907" : orderPlan ? "2957:28688" : directEdit
                  ? "2464:14170"
                  : sources.length > 1
                    ? "2464:15005"
                    : "2464:15123"
        }
      >
        {error ? (
          <p role="alert" className="production-error">
            {error}
          </p>
        ) : null}
        {pending ? (
          <section className="demand-card" role="status">
            <strong>Planning result not confirmed</strong>
            <p>
              The original request is retained. Check it before changing
              quantities or creating another plan.
            </p>
            <Button
              variant="navigation"
              disabled={busy || !canWrite}
              onClick={() => void commit(pending)}
            >
              Check / retry original plan
            </Button>
          </section>
        ) : null}
        {mediaUnavailable && !pending ? (
          <div role="status">
            An execution attachment needs recovery before this plan can be
            created. Its original identity is retained.
            {Object.entries(mediaBlocked)
              .filter(([, blocked]) => blocked)
              .map(([key]) => (
                <Button
                  key={key}
                  variant="navigation"
                  onClick={() => setSheet(`media:${key}`)}
                >
                  Review retained execution attachment
                </Button>
              ))}
          </div>
        ) : null}
        {fulfilmentMode ? (
          sourceError ? (
            <div role="alert">
              <p>{sourceError}</p>
              <Button
                variant="secondary"
                onClick={() => setSourceAttempt((value) => value + 1)}
              >
                Retry source
              </Button>
            </div>
          ) : !fulfilmentSource ? (
            <p role="status">Reading original fulfilment…</p>
          ) : (
            <FulfilmentDemandPlan
              rows={rows}
              source={fulfilmentSource}
              locked={Boolean(pending) || busy}
              onQuantity={(row, value) =>
                setSelected((current) => ({
                  ...current,
                  [demandLineKey(row.order.id, row.line.id)]: value,
                }))
              }
            />
          )
        ) : stage === "select" ? (
          <>
            <div className="tf-approved-context-search">
              <ApprovedIcon name="search" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search Sales Orders or customer"
                aria-label="Search Sales Orders or customer"
              />
              <button
                aria-label="Scan Sales Order reference"
                onClick={() => setScanning(true)}
              >
                <ApprovedIcon name="scan" />
              </button>
            </div>
            {!orders.length ? (
              <p role="status">No unplanned Sales Order lines in this store.</p>
            ) : !filtered.length ? (
              <p role="status">No matching Sales Orders.</p>
            ) : null}
            {filtered.map(({ order, line }) => {
              const key = demandLineKey(order.id, line.id),
                checked = selected[key] !== undefined;
              return (
                <article
                  className={`demand-select-card${!line.instructions && !order.neededBy ? " compact" : ""}`}
                  key={key}
                >
                  <button
                    type="button"
                    className="demand-select-toggle"
                    aria-label={`Select ${order.reference} · ${line.name}`}
                    aria-pressed={checked}
                    disabled={busy || Boolean(pending)}
                    onClick={() => toggle(order, line)}
                  >
                    <Image
                      unoptimized
                      src="/approved/icons/selection-circle.svg"
                      width="24"
                      height="24"
                      alt=""
                    />
                    {checked ? <span aria-hidden="true">✓</span> : null}
                  </button>
                  <div>
                    <span>
                      {order.reference} · {order.customer}
                    </span>
                    <Link href={`/sales/orders?id=${order.id}`}>
                      View order ›
                    </Link>
                  </div>
                  <p>
                    {line.name} ·{" "}
                    {[line.colour, line.size].filter(Boolean).join(" ")} ·{" "}
                    {line.quantity} {line.unit} to plan
                  </p>
                  {line.instructions ? <p>{line.instructions}</p> : null}
                  {order.neededBy ? (
                    <span>
                      Due{" "}
                      {new Date(
                        `${order.neededBy}T12:00:00Z`,
                      ).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        timeZone: "UTC",
                      })}
                    </span>
                  ) : null}
                </article>
              );
            })}
            <p className="demand-planning-caption">
              {rows.length
                ? `${sources.length} Sales Order${sources.length === 1 ? "" : "s"} selected · ${quantity} ${unit} to plan. ${rows.length === 1 ? "Add another compatible line or continue." : "Keep source allocations separate."}`
                : "Select compatible Sales Order lines to plan work."}
            </p>
          </>
        ) : directEdit ? (
          <DirectDemandPlan
            entity={entity}
            row={rows[0]}
            workType={workType}
            due={due}
            worker={preferredWorker}
            locked={Boolean(pending) || busy}
            onWorkType={setWorkType}
            onDue={setDue}
            onWorker={setPreferredWorker}
            details={orderPlan ? {remaining: remainingPlan, name, onName:setName, onQuantity:(value:number) => setSelected(current=>({...current,[demandLineKey(rows[0].order.id,rows[0].line.id)]:value}))} : undefined}
          />
        ) : stage === "edit" ? (
          <>
            <section className="demand-card demand-source-card">
              <div>
                <span>
                  {sources.length === 1
                    ? `From ${sources[0].reference} · ${sources[0].customer}`
                    : `From ${sources.length} Sales Orders`}
                </span>
                <Button
                  variant="navigation"
                  disabled={Boolean(pending)}
                  onClick={() => setSheet("sources")}
                >
                  {sources.length === 1 ? "View ›" : "View sources ›"}
                </Button>
              </div>
              <p>
                {sources.length === 1
                  ? `${rows[0].line.name} · ${quantity} ${unit}`
                  : rows
                      .map(
                        (row) =>
                          `${row.order.reference}: ${row.quantity} ${row.line.unit}`,
                      )
                      .join(" · ")}
              </p>
            </section>
            <label className="demand-text-field">
              <span>Order name</span>
              <input
                value={name}
                maxLength={200}
                disabled={Boolean(pending)}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="demand-text-field">
              <span>Work type</span>
              <input
                value={workType}
                placeholder="Choose work type"
                maxLength={120}
                disabled={Boolean(pending)}
                onChange={(event) => setWorkType(event.target.value)}
              />
            </label>
            {groups.map((group) => {
              const { order, line } = group.rows[0],
                key = group.key,
                value = group.execution,
                quantity = group.quantity;
              return (
                <section className="demand-card demand-planned-item" key={key}>
                  <strong>{line.name}</strong>
                  <small>
                    {group.rows.length > 1
                      ? group.rows
                          .map(
                            (row) =>
                              `${row.order.reference} (${row.quantity} ${row.line.unit})`,
                          )
                          .join(" · ")
                      : `Linked to ${order.reference} · ${line.planned ? `remaining ${quantity}` : `${quantity} ${unit}`}`}
                  </small>
                  <div className="demand-planned-fields">
                    {group.rows.length === 1 ? (
                      <QuantityInput
                        label={`Make · ${line.unit}`}
                        aria-label={`Make ${order.reference} ${line.name}`}
                        value={quantity}
                        max={line.quantity}
                        step={
                          ["m", "mtr", "kg", "g", "l"].includes(line.unit)
                            ? "0.001"
                            : "1"
                        }
                        disabled={Boolean(pending)}
                        onChange={(event) =>
                          setSelected((current) => ({
                            ...current,
                            [key]: Number(event.target.value),
                          }))
                        }
                      />
                    ) : (
                      <label className="demand-text-field demand-group-quantity">
                        <span>Make · {line.unit}</span>
                        <Button
                          variant="navigation"
                          disabled={Boolean(pending)}
                          aria-label={`Edit source quantities for ${line.name}`}
                          onClick={() => setSheet(`quantities:${key}`)}
                        >
                          {quantity}
                        </Button>
                      </label>
                    )}
                    <label className="demand-text-field">
                      <span>Intended output</span>
                      <input
                        value={value.description}
                        maxLength={500}
                        disabled={Boolean(pending)}
                        onChange={(event) =>
                          setOverrides((current) => ({
                            ...current,
                            ...Object.fromEntries(
                              group.rows.map((row) => [
                                demandLineKey(row.order.id, row.line.id),
                                { ...value, description: event.target.value },
                              ]),
                            ),
                          }))
                        }
                      />
                    </label>
                  </div>
                  <div className="demand-instruction-row">
                    <span>Instructions</span>
                    <Button
                      variant="navigation"
                      disabled={Boolean(pending)}
                      onClick={() => setSheet(`instructions:${key}`)}
                    >
                      Edit ›
                    </Button>
                  </div>
                  <p>{value.instructions || "No additional instructions"}</p>
                  <div className="demand-instruction-row">
                    <span>Photos / video / voice</span>
                    <Button
                      variant="navigation"
                      disabled={Boolean(pending) || busy}
                      onClick={() => setSheet(`media:${key}`)}
                    >
                      {value.executionAttachments?.length
                        ? `${value.executionAttachments.length} attached ›`
                        : "Add ›"}
                    </Button>
                  </div>
                </section>
              );
            })}
            <TertiaryAction
              disabled={Boolean(pending)}
              onClick={() => setStage("select")}
            >
              Add item
            </TertiaryAction>
            <p className="demand-planning-caption">
              Production Order is a plan; no stock is moved until work is
              actually issued or received.
            </p>
          </>
        ) : created ? (
          <>
            <p className="demand-confirmed-status">Planned · {batch || singleSalesSource ? "no Job Issue yet" : "from " + (sourceRefs[0] || created.sourceReference || "Sales Order")}</p>
            <DirectoryRecord name={created.name || created.reference} label="View Production Order"
              detail={batch ? allocations.map(row => {
                const unit = created.items.find(item => item.id === row.itemId)?.unit || "";
                return row.reference + ": " + row.quantity + " " + unit;
              }).join(" · ") : [sourceRefs[0] || created.sourceReference, created.workType].filter(Boolean).join(" · ")}
              onClick={openCreatedOrder} disabled={busy} />
            <h2>Planned items</h2>
            {createdDemandGroups(created.items).map(({ items, quantity }) => {
              const item = items[0];
              return <DirectoryRecord key={item.id} className="demand-created-item"
                name={item.description} detail={singleSalesSource ? item.instructions.text || "No additional instructions" : [quantity + " " + item.unit, item.instructions.sourceSnapshot?.code].filter(Boolean).join(" · ")}
                value={singleSalesSource ? quantity + " " + (quantity === 1 && item.unit === "pcs" ? "pc" : item.unit) : undefined}
                label={"Edit planned item " + item.description} onClick={openCreatedOrder} disabled={busy} />;
            })}
            {!singleSalesSource && <details className="demand-confirmed-detail">
              <summary><RecordIdentity name="Instructions" detail={[...new Set(created.items.map(item => item.instructions.text).filter(Boolean))].join(" · ") || "No additional instructions"} /></summary>
              {created.items.map(item => <p key={item.id}>{item.description} · {item.instructions.text || "No additional instructions"}</p>)}
            </details>}
            <details className="demand-confirmed-detail">
              <summary><RecordIdentity name="Reference files" detail={singleSalesSource ? [...new Set(created.items.map(item => item.instructions.sourceSnapshot?.code).filter(code => typeof code === "string"))].join(" · ") || "Photos and instructions" : "Photos and instructions"} /></summary>
              {created.items.map(item => <ProductionSourceEvidence key={item.id} entity={entity} plan={created.id} item={item} />)}
            </details>
            <p className="demand-planning-caption">{batch ? "No stock moved. Issue source materials to begin work." : "No Job Issue yet. No stock has moved."}</p>
          </>
        ) : null}
      </div>
      <PrimaryActionBar
        className={`demand-planning-dock ${stage === "select" ? "demand-selection-dock" : ""} ${directEdit && !fulfilmentMode ? "demand-direct-dock" : ""}`}
      >
        {fulfilmentMode ? (
          <strong>
            {sources[0].reference} · plan {quantity} custom{" "}
            {unit === "pcs" ? "pieces" : unit}
          </strong>
        ) : directEdit && !orderPlan ? (
          <strong>
            {quantity} {unit} · from {sources[0].reference}
          </strong>
        ) : null}
        <Button
          variant="primary"
          loading={busy}
          disabled={
            corrupt.current ||
            (orderPlan && (!Number.isInteger(quantity) || quantity < 1 || quantity > rows[0].line.quantity)) ||
            (stage !== "created" && mediaUnavailable) ||
            !canWrite ||
            Boolean(pending) ||
            (stage !== "created" && !rows.length) ||
            (stage === "edit" &&
              (!name.trim() || (!fulfilmentMode && !workType.trim()))) ||
            (fulfilmentMode && !fulfilmentSource)
          }
          onClick={() =>
            fulfilmentMode && !workType.trim()
              ? setWorkConfirmation(true)
              : stage === "select"
                ? edit()
                : stage === "created" && created
                  ? (finish(), onIssue(created))
                  : void commit()
          }
        >
          {fulfilmentMode || remainingPlan
            ? "Create Production Order"
            : stage === "select"
              ? `Continue with ${rows.length} line${rows.length === 1 ? "" : "s"}`
              : stage === "created"
                ? "Create Job Issue"
                : directEdit
                  ? "Create production order"
                  : "Create Production Order"}
        </Button>
        {fulfilmentMode ? (
          <small>
            {fulfilmentSource?.excluded
              ? `${fulfilmentSource.excluded} ready-made pieces excluded · `
              : ""}
            no stock movement
          </small>
        ) : orderPlan ? (
          <Button disabled={busy || Boolean(pending)} onClick={() => remainingPlan ? close() : retain()}>Save draft</Button>
        ) : directEdit ? (
          <p>Production remains linked to this Sales Order</p>
        ) : stage !== "select" ? (
          <Button
            variant={stage === "created" ? "secondary" : "navigation"}
            disabled={busy}
            onClick={() => (stage === "created" ? finish() : retain())}
          >
            {stage === "created" ? "Done" : "Save draft"}
          </Button>
        ) : null}
      </PrimaryActionBar>
      {workConfirmation ? (
        <Sheet title="Work type" onClose={() => setWorkConfirmation(false)}>
          <p className="fulfilment-plan-work-note">
            Choose the actual work before creating this Production Order. No
            work type is inferred from the Sales Order.
          </p>
          <label>
            Work type
            <input
              aria-label="Work type"
              value={workType}
              maxLength={120}
              onChange={(event) => setWorkType(event.target.value)}
            />
          </label>
          <Button
            variant="primary"
            disabled={!workType.trim()}
            onClick={() => {
              setWorkConfirmation(false);
              void commit();
            }}
          >
            Create Production Order
          </Button>
        </Sheet>
      ) : null}
      {scanning ? (
        <Sheet
          title="Find Sales Order reference"
          onClose={() => setScanning(false)}
        >
          <p>
            Scanning narrows eligible demand. It does not plan or move stock.
          </p>
          <label>
            Sales Order reference
            <input
              value={barcode}
              onChange={(event) => setBarcode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  setQuery(barcode);
                  setScanning(false);
                }
              }}
            />
          </label>
          <Button
            variant="primary"
            onClick={() => {
              setQuery(barcode);
              setScanning(false);
            }}
          >
            Find Sales Order
          </Button>
        </Sheet>
      ) : null}
      {sheet ? (
        <Sheet
          paused={
            sheet.startsWith("media:") &&
            Object.values(mediaUploading).some(Boolean)
          }
          title={
            sheet === "sources"
              ? "Source Sales Orders"
              : sheet.startsWith("quantities:")
                ? "Source quantities"
                : sheet.startsWith("media:")
                  ? "Instructions"
                  : "Instructions"
          }
          onClose={() => setSheet(null)}
        >
          {sheet === "sources"
            ? sources.map((source) => (
                <Link key={source.id} href={`/sales/orders?id=${source.id}`}>
                  {source.reference} · {source.customer} ›
                </Link>
              ))
            : sheet.startsWith("media:")
              ? rows
                  .filter(
                    ({ order, line }) =>
                      sheet === `media:${demandLineKey(order.id, line.id)}` ||
                      groups
                        .find((group) => `media:${group.key}` === sheet)
                        ?.rows.some(
                          (row) =>
                            row.order.id === order.id &&
                            row.line.id === line.id,
                        ),
                  )
                  .map(({ order, line }) => {
                    const key = demandLineKey(order.id, line.id),
                      value = overrides[key] || {
                        description: line.name,
                        instructions: line.instructions || "",
                      };
                    return (
                      <PendingPlanMedia
                        key={key}
                        entity={entity}
                        user={user}
                        order={order.id}
                        revision={order.revision}
                        line={line}
                        attachments={value.executionAttachments || []}
                        onBlockedChange={mediaStatus}
                        onBusyChange={mediaUploadStatus}
                        onBeforeUpload={() => {
                          if (!retain(false))
                            throw Error(
                              "Could not retain this plan. No original was submitted.",
                            );
                        }}
                        onChange={(attachments) => {
                          const next = {
                            ...overrides,
                            [key]: {
                              ...value,
                              executionAttachments: attachments,
                            },
                          };
                          localStorage.setItem(
                            cache,
                            JSON.stringify({
                              entity,
                              selected,
                              name,
                              workType,
                              due,
                              preferredWorker,
                              direct,
                              overrides: next,
                              pending,
                            }),
                          );
                          setOverrides(next);
                        }}
                      />
                    );
                  })
              : sheet.startsWith("quantities:")
                ? groups
                    .filter((group) => `quantities:${group.key}` === sheet)
                    .flatMap((group) => group.rows)
                    .map(({ order, line, quantity }) => (
                      <QuantityInput
                        key={demandLineKey(order.id, line.id)}
                        label={`${order.reference} · ${order.customer} · ${line.unit}`}
                        aria-label={`Make ${order.reference} ${line.name}`}
                        value={quantity}
                        max={line.quantity}
                        min={1}
                        disabled={Boolean(pending)}
                        onChange={(event) =>
                          setSelected((current) => ({
                            ...current,
                            [demandLineKey(order.id, line.id)]: Number(
                              event.target.value,
                            ),
                          }))
                        }
                      />
                    ))
                : rows
                    .filter(
                      ({ order, line }) =>
                        `instructions:${demandLineKey(order.id, line.id)}` ===
                          sheet ||
                        groups
                          .find(
                            (group) => `instructions:${group.key}` === sheet,
                          )
                          ?.rows.some(
                            (row) =>
                              row.order.id === order.id &&
                              row.line.id === line.id,
                          ),
                    )
                    .map(({ order, line }) => {
                      const key = demandLineKey(order.id, line.id),
                        value = overrides[key] || {
                          description: line.name,
                          instructions: line.instructions || "",
                        };
                      return (
                        <div key={key} className="demand-instructions-editor">
                          <p>
                            {order.reference} · {order.customer}
                          </p>
                          <label>
                            Execution instructions
                            <textarea
                              aria-label="Execution instructions"
                              value={value.instructions}
                              maxLength={10000}
                              disabled={Boolean(pending)}
                              onChange={(event) =>
                                setOverrides((current) => ({
                                  ...current,
                                  [key]: {
                                    ...value,
                                    instructions: event.target.value,
                                  },
                                }))
                              }
                            />
                          </label>
                          <p>
                            The customer’s original instructions and photos stay
                            attached to the saved source.
                          </p>
                          <PlanningSourceEvidence
                            entity={entity}
                            order={order.id}
                            line={line}
                          />
                          <Link href={`/sales/orders?id=${order.id}&actions=1`}>
                            Open {order.reference} to review or add original
                            evidence ›
                          </Link>
                        </div>
                      );
                    })}
          <Button
            variant="primary"
            disabled={sheet.startsWith("media:") && mediaUnavailable}
            onClick={() => setSheet(null)}
          >
            Done
          </Button>
        </Sheet>
      ) : null}
    </ProductionFlow>
  );
}
