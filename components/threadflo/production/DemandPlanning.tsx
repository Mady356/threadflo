"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ApprovedIcon } from "../ApprovedIcon";
import { Button, Sheet, TaskHeader, TertiaryAction } from "../ui";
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
import "./demand-planning.css";

/** Operational O25–31 planning. Selection is not a reservation or Job Issue.
 * The command retains separate source allocations and snapshots for a batch. */
export function DemandPlanning({
  entity,
  user,
  orders,
  open,
  initialOrder = "",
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
  canWrite: boolean;
  onOpen: () => void;
  onClose: () => void;
  onCreated: () => void;
  onIssue: (order: ProductionOrder) => void;
}) {
  const cache = `threadflo:demand-plan:v1:${user}:${entity}`;
  const [stage, setStage] = useState<"select" | "edit" | "created">("select"),
    [selected, setSelected] = useState<Record<string, number>>({}),
    [name, setName] = useState(""),
    [workType, setWorkType] = useState(""),
    [due, setDue] = useState(""),
    [overrides, setOverrides] = useState<
      Record<string, { description: string; instructions: string }>
    >({}),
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
        setOverrides(retained.overrides || {});
        setStage("edit");
        onOpen();
      }
    } catch {
      setError(
        "The retained planning request could not be read. Keep this device and resolve the original request before creating another.",
      );
      onOpen();
      lock.current = true;
      corrupt.current = true;
    }
    booted.current = true;
  }, [cache, entity, onOpen]);
  const rows = selectedDemand(orders, selected),
    sources = [
      ...new Map(rows.map((row) => [row.order.id, row.order])).values(),
    ],
    quantity = rows.reduce((n, row) => n + row.quantity, 0),
    unit = rows[0]?.line.unit || "pcs";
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
    if (source.lines.length === 1) {
      const line = source.lines[0];
      setSelected({ [demandLineKey(source.id, line.id)]: line.quantity });
      setName(`${source.customer} · ${line.name}`.slice(0, 200));
      setDue(source.neededBy || "");
      setStage("edit");
    }
  }, [open, initialOrder, orders, pending, created, stage]);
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
    if (lock.current || busy || !canWrite) return;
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
    setOverrides({});
    setStage("select");
    sourceOpened.current = "";
    onClose();
  }
  function close() {
    if (busy) return;
    if (created) {
      finish();
      return;
    }
    if (stage === "select" && !rows.length && !pending) {
      onClose();
      return;
    }
    retain();
  }
  const filtered = orders
    .filter((order) => order.sourceKind === "order")
    .flatMap((order) => order.lines.map((line) => ({ order, line })))
    .filter(({ order, line }) =>
      `${order.reference} ${order.customer} ${line.name} ${line.code} ${line.colour} ${line.size}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  const title =
    stage === "select"
      ? "Select Sales Orders"
      : stage === "created"
        ? "Production Order created"
        : sources.length > 1
          ? "Batch Production Order"
          : "Production Order";
  if (!open) return null;
  return (
    <ProductionFlow
      consolidated
      className="demand-planning"
      label={title}
      onClose={close}
      locked={busy}
    >
      <TaskHeader
        title={title}
        onBack={
          stage === "select"
            ? undefined
            : () => {
                if (pending || created) close();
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
        className={`demand-planning-content ${stage === "select" ? "demand-selection" : ""}`}
        data-figma-node={
          stage === "select"
            ? rows.length > 1
              ? "2464:14982"
              : rows.length
                ? "2464:15100"
                : "2464:14959"
            : stage === "created"
              ? "2464:15042"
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
        {stage === "select" ? (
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
                {rows
                  .map(
                    (row) =>
                      `${row.order.reference} · ${row.quantity} ${row.line.unit}`,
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
            {rows.map(({ order, line, quantity }, index) => {
              const key = demandLineKey(order.id, line.id),
                value = overrides[key] || {
                  description: line.name,
                  instructions: line.instructions || "",
                };
              return (
                <section className="demand-card demand-planned-item" key={key}>
                  <strong>{line.name}</strong>
                  <small>
                    Linked to {order.reference} · line{" "}
                    {order.lines.indexOf(line) + 1}
                  </small>
                  <div className="demand-planned-fields">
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
                    <label className="demand-text-field">
                      <span>Intended output</span>
                      <input
                        value={value.description}
                        maxLength={500}
                        disabled={Boolean(pending)}
                        onChange={(event) =>
                          setOverrides((current) => ({
                            ...current,
                            [key]: {
                              ...value,
                              description: event.target.value,
                            },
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
                      onClick={() => setSheet(key)}
                    >
                      Edit ›
                    </Button>
                  </div>
                  <p>{value.instructions || "No additional instructions"}</p>
                  <div className="demand-instruction-row">
                    <span>Photos / video / voice</span>
                    <Button variant="navigation" onClick={() => setSheet(key)}>
                      View / add ›
                    </Button>
                  </div>
                  {index === 0 && rows.length > 1 ? (
                    <small>
                      Source allocations and customer instructions remain
                      separate.
                    </small>
                  ) : null}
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
            <section className="demand-card demand-source-card">
              <div>
                <span>{created.name}</span>
                <small>{created.reference}</small>
              </div>
              <p>
                {created.sourceAllocations
                  ?.map(
                    (row) =>
                      `${row.reference}: ${row.quantity} ${created.items.find((item) => item.id === row.itemId)?.unit || ""}`,
                  )
                  .join(" · ")}
              </p>
            </section>
            {created.items.map((item) => (
              <section
                className="demand-card demand-created-item"
                key={item.id}
              >
                <strong>{item.description}</strong>
                <p>
                  {item.quantity} {item.unit} ·{" "}
                  {String(item.instructions.sourceSnapshot?.code || "")}
                </p>
                <p>{item.instructions.text || "No additional instructions"}</p>
                <details>
                  <summary>Photos &amp; instructions ›</summary>
                  <ProductionSourceEvidence
                    entity={entity}
                    plan={created.id}
                    item={item}
                  />
                </details>
              </section>
            ))}
            <section className="demand-card demand-created-work">
              <span>No Job Issue created by this plan</span>
              <p>
                {created.items.reduce((n, item) => n + item.quantity, 0)}{" "}
                {created.items[0]?.unit} planned · confirm physical handover
                separately
              </p>
            </section>
            <p className="demand-planning-caption">
              {(created.sourceAllocations?.length || 0) > 1
                ? "Batch created; original customer allocations stay traceable."
                : "Production Order created."}{" "}
              No stock moved.
            </p>
          </>
        ) : null}
      </div>
      <PrimaryActionBar
        className={`demand-planning-dock ${stage === "select" ? "demand-selection-dock" : ""}`}
      >
        <Button
          variant="primary"
          loading={busy}
          disabled={
            corrupt.current ||
            !canWrite ||
            Boolean(pending) ||
            (stage !== "created" && !rows.length) ||
            (stage === "edit" && (!name.trim() || !workType.trim()))
          }
          onClick={() =>
            stage === "select"
              ? edit()
              : stage === "created" && created
                ? (finish(), onIssue(created))
                : void commit()
          }
        >
          {stage === "select"
            ? `Continue with ${rows.length} line${rows.length === 1 ? "" : "s"}`
            : stage === "created"
              ? "Create Job Issue"
              : "Create Production Order"}
        </Button>
        {stage !== "select" ? (
          <Button
            variant="navigation"
            disabled={busy}
            onClick={() => (stage === "created" ? finish() : retain())}
          >
            {stage === "created" ? "Back to Production Orders" : "Save draft"}
          </Button>
        ) : null}
      </PrimaryActionBar>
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
          title={sheet === "sources" ? "Source Sales Orders" : "Instructions"}
          onClose={() => setSheet(null)}
        >
          {sheet === "sources"
            ? sources.map((source) => (
                <Link key={source.id} href={`/sales/orders?id=${source.id}`}>
                  {source.reference} · {source.customer} ›
                </Link>
              ))
            : rows
                .filter(
                  ({ order, line }) =>
                    demandLineKey(order.id, line.id) === sheet,
                )
                .map(({ order, line }) => {
                  const value = overrides[sheet] || {
                    description: line.name,
                    instructions: line.instructions || "",
                  };
                  return (
                    <div key={sheet} className="demand-instructions-editor">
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
                              [sheet]: {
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
          <Button variant="primary" onClick={() => setSheet(null)}>
            Done
          </Button>
        </Sheet>
      ) : null}
    </ProductionFlow>
  );
}
