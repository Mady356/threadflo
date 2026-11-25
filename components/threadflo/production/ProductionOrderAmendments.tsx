"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "../ui";
import { ShareSheet } from "@/components/share/ShareSheet";
import { productionAmendmentShareAdapter } from "@/lib/share/adapters/production";
import { ProductionTask } from "./ProductionTask";
import { operationHash } from "@/lib/production/operation-hash";
import type {
  AmendmentCommand,
  AmendmentContext,
  ProductionAmendment,
  ProductionEditItem,
} from "@/lib/production/amendments";
import "./production-amendments.css";

type View =
  "overview" | "edit" | "request" | "pending" | "response" | "recorded";
const frames: Record<View, string> = {
  overview: "2774:6085",
  edit: "2774:6116",
  request: "2774:6150",
  pending: "2774:6181",
  response: "2774:6209",
  recorded: "2774:6239",
};
const titles: Record<View, string> = {
  overview: "Production Order",
  edit: "Edit order",
  request: "Request change",
  pending: "Change pending",
  response: "Record response",
  recorded: "Change recorded",
};
const date = (value: string) =>
  value
    ? new Date(
        value.length === 10 ? `${value}T12:00:00` : value,
      ).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
    : "Not set";
function Card({ children }: { children: ReactNode }) {
  return <section className="production-amendment-card">{children}</section>;
}
function Field({
  label,
  value,
  onChange,
  type = "text",
  maxLength = 10000,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  maxLength?: number;
  disabled?: boolean;
}) {
  return (
    <label
      className={`production-amendment-field ${type === "date" ? "production-amendment-date" : ""}`}
      data-figma-component="370:121"
    >
      <span>{label}</span>
      {type === "date" ? (
        <span className="production-amendment-date-value" aria-hidden="true">
          {value
            ? new Date(`${value}T12:00:00`).toLocaleDateString("en-GB", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })
            : "Set delivery date"}
        </span>
      ) : null}
      <input
        type={type}
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
    </label>
  );
}
async function json(url: string, command?: AmendmentCommand) {
  const response = await fetch(
    url,
    command
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(command),
        }
      : { cache: "no-store" },
  );
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(
      Error(data.error || "Production amendment unavailable."),
      { code: data.code, status: response.status },
    );
  return data;
}
/** Six approved native frames; conditionally expanded selectors reuse the same
 * card/field grammar. No worker response, barcode or revised charge is inferred. */
export function ProductionOrderAmendments({
  entity,
  orderId,
  user,
  canWrite,
  onBack,
  onSaved,
  initialView = "overview",
}: {
  entity: string;
  orderId: string;
  user: string;
  canWrite: boolean;
  onBack: () => void;
  onSaved?: () => void;
  initialView?: "overview" | "edit";
}) {
  const [context, setContext] = useState<AmendmentContext | null>(null),
    [view, setView] = useState<View>(initialView),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pending, setPending] = useState<AmendmentCommand | null>(null),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [quarantined, setQuarantined] = useState(false);
  const [due, setDue] = useState(""),
    [contact, setContact] = useState(""),
    [notes, setNotes] = useState(""),
    [items, setItems] = useState<ProductionEditItem[]>([]),
    [editItems, setEditItems] = useState(false);
  const [jobId, setJobId] = useState(""),
    [itemId, setItemId] = useState(""),
    [pieces, setPieces] = useState<string[]>([]),
    [selectionOpen, setSelectionOpen] = useState(false);
  const [instructions, setInstructions] = useState(""),
    [reason, setReason] = useState(""),
    [requestId, setRequestId] = useState(""),
    [accepted, setAccepted] = useState<boolean | null>(null),
    [method, setMethod] = useState(""),
    [note, setNote] = useState("");
  const [sharing, setSharing] = useState(false);
  const lock = useRef(false),
    initialized = useRef(false),
    cache = `threadflo:production-amendment:v1:${user}:${entity}:${orderId}`;
  const reload = useCallback(async () => {
    const value: AmendmentContext = await json(
      `/api/production/orders/amendments?entity=${entity}&order=${orderId}`,
    );
    if (
      value.version !== 1 ||
      value.order?.id !== orderId ||
      value.order.entity !== entity ||
      !Array.isArray(value.issues) ||
      !Array.isArray(value.items) ||
      !Array.isArray(value.requests)
    )
      throw Error("Original Production context could not be verified.");
    setContext(value);
    return value;
  }, [entity, orderId]);
  useEffect(() => {
    let current = true;
    initialized.current = false;
    setLoading(true);
    setReady(false);
    setError("");
    void reload()
      .then((value) => {
        if (!current) return;
        setDue(value.order.due);
        setContact(value.order.contact ?? value.order.customer?.phone ?? "");
        setNotes(value.order.internalNotes || "");
        setItems(
          value.order.items.map((item) => ({
            id: item.id,
            description: item.description,
            quantity:
              value.items.find((row) => row.id === item.id)?.unissued ?? 0,
            instructions: item.instructions.text,
          })),
        );
        const eligible = value.issues.filter((issue) =>
          issue.pieces.some((piece) => !piece.changeBlocked),
        );
        if (eligible.length === 1) {
          setJobId(eligible[0].id);
          const ids = [
            ...new Set(eligible[0].pieces.map((piece) => piece.itemId)),
          ];
          if (ids.length === 1) setItemId(ids[0]);
        }
        try {
          const original = JSON.parse(
            localStorage.getItem(cache + ":pending") || "null",
          );
          if (original) {
            if (
              original.version !== 1 ||
              original.entity !== entity ||
              original.orderId !== orderId ||
              !original.operationId ||
              !["edit", "request", "respond"].includes(original.action)
            )
              throw Error(
                "Retained operation needs review; it was not discarded.",
              );
            setPending(original);
          }
          const draft = JSON.parse(
            localStorage.getItem(cache + ":draft") || "null",
          );
          if (
            draft?.version === 1 &&
            draft.orderId === orderId &&
            draft.revision === value.order.revision
          ) {
            if (
              ![
                draft.due,
                draft.contact,
                draft.notes,
                draft.jobId,
                draft.itemId,
                draft.instructions,
                draft.reason,
                draft.requestId,
                draft.method,
                draft.note,
              ].every((field) => typeof field === "string") ||
              !Array.isArray(draft.pieces) ||
              !draft.pieces.every((id: unknown) => typeof id === "string") ||
              !Array.isArray(draft.items) ||
              draft.items.length !== value.order.items.length ||
              !draft.items.every(
                (row: ProductionEditItem) =>
                  value.order.items.some((item) => item.id === row.id) &&
                  typeof row.description === "string" &&
                  typeof row.instructions === "string" &&
                  Number.isFinite(row.quantity),
              ) ||
              (draft.accepted !== null && typeof draft.accepted !== "boolean")
            )
              throw Error(
                "Retained draft could not be verified; it was not discarded.",
              );
            if (draft.view in frames) setView(draft.view);
            setDue(draft.due);
            setContact(draft.contact);
            setNotes(draft.notes);
            setItems(draft.items);
            setJobId(draft.jobId);
            setItemId(draft.itemId);
            setPieces(draft.pieces);
            setInstructions(draft.instructions);
            setReason(draft.reason);
            setRequestId(draft.requestId);
            setMethod(draft.method);
            setNote(draft.note);
            setAccepted(draft.accepted);
          }
        } catch (e) {
          setQuarantined(true);
          setError((e as Error).message);
        }
        initialized.current = true;
        setReady(true);
      })
      .catch((e) => {
        if (current) setError(e.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [cache, entity, orderId, reload, loadAttempt]);
  useEffect(() => {
    if (!ready || !initialized.current || !context || pending || quarantined)
      return;
    try {
      localStorage.setItem(
        cache + ":draft",
        JSON.stringify({
          version: 1,
          orderId,
          revision: context.order.revision,
          view,
          due,
          contact,
          notes,
          items,
          jobId,
          itemId,
          pieces,
          instructions,
          reason,
          requestId,
          method,
          note,
          accepted,
        }),
      );
    } catch {
      setError(
        "Draft could not be retained on this device. Keep this screen open.",
      );
    }
  }, [
    ready,
    context,
    pending,
    quarantined,
    cache,
    orderId,
    view,
    due,
    contact,
    notes,
    items,
    jobId,
    itemId,
    pieces,
    instructions,
    reason,
    requestId,
    method,
    note,
    accepted,
  ]);
  const blocked =
    busy || Boolean(pending) || loading || !canWrite || quarantined;
  const job = context?.issues.find((issue) => issue.id === jobId),
    item = job?.items.find((item) => item.id === itemId),
    availablePieces =
      job?.pieces.filter((piece) => piece.itemId === itemId) || [];
  const selected = availablePieces.filter(
    (piece) => pieces.includes(piece.stockId) && !piece.changeBlocked,
  );
  const request = context?.requests.find((request) => request.id === requestId),
    requestJob = context?.issues.find((issue) => issue.id === request?.jobId);
  function openRequest(record: ProductionAmendment) {
    setRequestId(record.id);
    setJobId(record.jobId);
    setItemId(record.itemId);
    setView(record.response ? "recorded" : "pending");
  }
  function chooseJob(id: string) {
    setJobId(id);
    setItemId("");
    setPieces([]);
    setSelectionOpen(true);
  }
  function startRequest(issueId?: string) {
    if (requestId) {
      setRequestId("");
      setPieces([]);
      setInstructions("");
      setReason("");
    }
    if (issueId) chooseJob(issueId);
    setView("request");
  }
  async function commit(command?: AmendmentCommand) {
    if (lock.current || (!pending && blocked) || !context) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      let original = command || pending;
      if (!original) {
        const base = {
          version: 1 as const,
          entity,
          orderId,
          operationId: crypto.randomUUID(),
          revision: context.order.revision,
        };
        if (view === "edit")
          original = {
            ...base,
            action: "edit",
            due,
            contact,
            internalNotes: notes,
            items,
          };
        else if (view === "request")
          original = {
            ...base,
            action: "request",
            jobId,
            itemId,
            pieces: selected.map((piece) => piece.stockId),
            instructions,
            reason,
          };
        else if (view === "response" && request && accepted !== null)
          original = {
            ...base,
            action: "respond",
            requestId: request.id,
            accepted,
            method,
            note,
          };
      }
      if (!original)
        throw Error("Choose the original work and record the actual response.");
      const hash = await operationHash(original);
      localStorage.setItem(cache + ":pending", JSON.stringify(original));
      setPending(original);
      const result = await json("/api/production/orders/amendments", original);
      if (
        result.version !== 1 ||
        result.entity !== entity ||
        result.orderId !== orderId ||
        result.operationId !== original.operationId ||
        result.requestHash !== hash ||
        result.action !== original.action ||
        (original.action !== "edit" && !result.requestId)
      )
        throw Error(
          "Original acknowledgement could not be verified. Retry this exact operation.",
        );
      localStorage.removeItem(cache + ":pending");
      localStorage.removeItem(cache + ":draft");
      setPending(null);
      if (original.action === "edit") {
        setView("overview");
        onSaved?.();
      } else {
        setRequestId(result.requestId);
        setView(original.action === "request" ? "pending" : "recorded");
      }
      await reload();
    } catch (e) {
      setError((e as Error).message);
      if ((e as { code?: string }).code === "amendment_not_committed") {
        // Only the SQL committer, after its original-operation ledger check,
        // can prove this exact operation rolled back. A timeout/403 cannot.
        localStorage.removeItem(cache + ":pending");
        setPending(null);
        setView("overview");
        try {
          const latest = await reload();
          setDue(latest.order.due);
          setContact(
            latest.order.contact ?? latest.order.customer?.phone ?? "",
          );
          setNotes(latest.order.internalNotes || "");
          setItems(
            latest.order.items.map((item) => ({
              id: item.id,
              description: item.description,
              instructions: item.instructions.text,
              quantity:
                latest.items.find((row) => row.id === item.id)?.unissued ?? 0,
            })),
          );
          setPieces([]);
        } catch (reason) {
          setError((reason as Error).message);
        }
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const shareAdapter = useMemo(
    () =>
      request && requestJob
        ? productionAmendmentShareAdapter(entity, requestJob.reference, request)
        : null,
    [entity, request, requestJob],
  );
  function recordResponse(answer: boolean) {
    if (!context || !request) return;
    void commit({
      version: 1,
      entity,
      orderId,
      operationId: crypto.randomUUID(),
      revision: context.order.revision,
      action: "respond",
      requestId: request.id,
      accepted: answer,
      method,
      note,
    });
  }
  const back = () => {
    if (busy) return;
    if (view === "overview") onBack();
    else if (view === "response") setView("pending");
    else setView("overview");
  };
  const headerContext =
    view === "overview"
      ? [
          context?.order.reference,
          context?.order.sourceReference ||
            [
              ...new Set(
                context?.order.sourceAllocations?.map((row) => row.reference),
              ),
            ].join(" · "),
        ]
          .filter(Boolean)
          .join(" · ")
      : view === "edit"
        ? `${context?.order.reference || ""} · issued work protected`
        : `${requestJob?.reference || job?.reference || "Choose issued work"} · ${view === "pending" ? "pending confirmation" : view === "recorded" && request?.response?.accepted ? `amendment ${request.revision}` : requestJob?.workerName || job?.workerName || ""}`;
  return (
    <ProductionTask
      title={titles[view]}
      context={headerContext}
      node={frames[view]}
      className="production-amendment-task"
      locked={busy}
      onBack={back}
      footer={
        pending ? (
          <Button
            variant="primary"
            loading={busy}
            disabled={quarantined}
            onClick={() => void commit()}
          >
            Retry original{" "}
            {pending.action === "edit"
              ? "edit"
              : pending.action === "request"
                ? "change request"
                : "response"}
          </Button>
        ) : loading || !context ? undefined : view === "overview" ? (
          <>
            <Button disabled={blocked} onClick={() => setView("edit")}>
              Edit order
            </Button>
            <Button
              variant="primary"
              disabled={
                blocked ||
                !context.issues.some((issue) =>
                  issue.pieces.some((piece) => !piece.changeBlocked),
                )
              }
              onClick={() => startRequest()}
            >
              Request change
            </Button>
          </>
        ) : view === "edit" ? (
          <Button
            variant="primary"
            disabled={blocked}
            loading={busy}
            onClick={() => void commit()}
          >
            Save changes
          </Button>
        ) : view === "request" ? (
          <Button
            variant="primary"
            disabled={
              blocked ||
              !selected.length ||
              !instructions.trim() ||
              !reason.trim()
            }
            onClick={() => void commit()}
          >
            Save change request
          </Button>
        ) : view === "pending" ? (
          <Button
            variant="primary"
            disabled={blocked || !request || Boolean(request.response)}
            onClick={() => {
              setAccepted(null);
              setMethod("");
              setNote("");
              setView("response");
            }}
          >
            Record karigar response
          </Button>
        ) : view === "response" ? (
          <>
            <Button
              variant="primary"
              disabled={blocked || !method.trim() || !note.trim()}
              onClick={() => recordResponse(true)}
            >
              Record acceptance
            </Button>
            <Button
              disabled={blocked || !method.trim() || !note.trim()}
              onClick={() => recordResponse(false)}
            >
              Record cannot accommodate
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="primary"
              disabled={!request?.response?.accepted}
              onClick={() => setSharing(true)}
            >
              Share amended instructions
            </Button>
            <Button onClick={() => setView("overview")}>
              Back to Production Order
            </Button>
          </>
        )
      }
    >
      {error ? <p role="alert">{error}</p> : null}
      {error && context && !pending ? (
        <Button
          disabled={busy}
          onClick={() => setLoadAttempt((value) => value + 1)}
        >
          Reload original context
        </Button>
      ) : null}
      {pending ? (
        <p role="status">
          Outcome not confirmed. The original command is retained; no different
          edit or response can be submitted until it is acknowledged.
        </p>
      ) : null}
      {loading ? (
        <p role="status">Loading original issued work…</p>
      ) : !context ? (
        <Button onClick={() => setLoadAttempt((value) => value + 1)}>
          Retry original context
        </Button>
      ) : view === "overview" ? (
        <>
          <Card>
            <strong className="production-amendment-order-name">
              {context.order.name}
            </strong>
            <p>
              {context.order.items
                .map((row) => `${row.quantity} ${row.unit} ${row.description}`)
                .join(" · ")}
            </p>
            <small>
              Due {date(context.order.due)} · Notes available to edit
            </small>
          </Card>
          {context.issues.map((issue) => (
            <Card key={issue.id}>
              <strong>
                {issue.items
                  .map((row) => {
                    const boundary = context.items.find((b) => b.id === row.id);
                    return `${row.description} · ${boundary?.ambiguous ? "issued quantity needs review" : `${boundary?.issued || 0} of ${context.order.items.find((i) => i.id === row.id)?.quantity || row.quantity} issued`}`;
                  })
                  .join(" · ")}
              </strong>
              <p>
                {issue.reference} · {issue.workerName} · {issue.process}
              </p>
              <span className="production-amendment-status">
                {issue.status === "active" ? "At karigar" : "Issue closed"}
              </span>
              <small>Issued instructions are locked.</small>
              <small>Change requested? Use Request change below.</small>
            </Card>
          ))}
          <Card>
            <strong>
              {context.items
                .filter((row) => row.unissued > 0)
                .map(
                  (row) =>
                    `${row.unissued} ${context.order.items.find((i) => i.id === row.id)?.description}`,
                )
                .join(" · ") || "No unissued quantities"}
            </strong>
            <small>These quantities can still be adjusted.</small>
          </Card>
          {context.items.some((row) => row.ambiguous) ? (
            <small>
              Material-only work has no issued garment identities. Quantities
              cannot be inferred from fabric; original issued work stays
              protected.
            </small>
          ) : null}
          {context.requests.map((record) => (
            <button
              type="button"
              className="production-amendment-card production-amendment-history"
              key={record.id}
              onClick={() => openRequest(record)}
            >
              <strong>
                Change {record.revision} ·{" "}
                {record.response
                  ? record.response.accepted
                    ? "Accepted"
                    : "Return to boutique required"
                  : "Pending confirmation"}
              </strong>
              <small>
                {record.pieces.map((piece) => piece.barcode).join(", ")}
              </small>
            </button>
          ))}
        </>
      ) : view === "edit" ? (
        <>
          <h2>Order information</h2>
          <Field
            label="Promised delivery"
            type="date"
            value={due}
            onChange={setDue}
            disabled={blocked}
          />
          <Field
            label="Customer contact"
            value={contact}
            onChange={setContact}
            maxLength={200}
            disabled={blocked}
          />
          <Field
            label="Internal notes"
            value={notes}
            onChange={setNotes}
            disabled={blocked}
          />
          <Card>
            <strong>
              {context.items
                .filter((row) => row.unissued > 0)
                .map(
                  (row) =>
                    `${row.unissued} unissued ${context.order.items.find((i) => i.id === row.id)?.description}`,
                )
                .join(" · ") || "Unissued items"}
            </strong>
            <small>Items, quantities and instructions can be edited.</small>
            <button
              className="production-amendment-link"
              type="button"
              disabled={blocked}
              onClick={() => setEditItems((v) => !v)}
            >
              Edit unissued items ›
            </button>
            {editItems
              ? items.map((row, index) => {
                  const original = context.order.items.find(
                      (i) => i.id === row.id,
                    ),
                    boundary = context.items.find((i) => i.id === row.id);
                  return (
                    <fieldset
                      key={row.id}
                      disabled={blocked || boundary?.ambiguous}
                    >
                      <legend>{original?.description}</legend>
                      <Field
                        label="Item"
                        value={row.description}
                        onChange={(value) =>
                          setItems((rows) =>
                            rows.map((r, n) =>
                              n === index ? { ...r, description: value } : r,
                            ),
                          )
                        }
                        maxLength={500}
                      />
                      <Field
                        label={`Unissued quantity (${original?.unit})`}
                        type="number"
                        value={String(row.quantity)}
                        onChange={(value) =>
                          setItems((rows) =>
                            rows.map((r, n) =>
                              n === index
                                ? { ...r, quantity: Number(value) }
                                : r,
                            ),
                          )
                        }
                      />
                      <Field
                        label="Unissued instructions"
                        value={row.instructions}
                        onChange={(value) =>
                          setItems((rows) =>
                            rows.map((r, n) =>
                              n === index ? { ...r, instructions: value } : r,
                            ),
                          )
                        }
                      />
                    </fieldset>
                  );
                })
              : null}
          </Card>
          {context.issues.map((issue) => (
            <Card key={issue.id}>
              <strong>
                {issue.reference} · {issue.workerName}
              </strong>
              <p>
                {issue.items.map((row) => row.description).join(" · ")} · issued{" "}
                {date(issue.issuedAt)}
              </p>
              <small>
                Karigar, identity, quantity and issued instructions cannot
                change here.
              </small>
              <button
                type="button"
                className="production-amendment-link"
                disabled={
                  blocked || !issue.pieces.some((piece) => !piece.changeBlocked)
                }
                onClick={() => {
                  startRequest(issue.id);
                }}
              >
                Request change ›
              </button>
            </Card>
          ))}
        </>
      ) : view === "request" ? (
        <>
          <h2>Affected items</h2>
          <Card>
            {context.issues.length > 1 || !job ? (
              <label>
                Original Job Issue
                <select
                  aria-label="Original Job Issue"
                  value={jobId}
                  disabled={blocked}
                  onChange={(e) => chooseJob(e.target.value)}
                >
                  <option value="">Choose issued work</option>
                  {context.issues
                    .filter((issue) =>
                      issue.pieces.some((piece) => !piece.changeBlocked),
                    )
                    .map((issue) => (
                      <option key={issue.id} value={issue.id}>
                        {issue.reference} · {issue.workerName}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}
            {!item && job ? (
              <label>
                Issued item
                <select
                  aria-label="Issued item"
                  value={itemId}
                  disabled={blocked}
                  onChange={(e) => {
                    setItemId(e.target.value);
                    setPieces([]);
                    setSelectionOpen(true);
                  }}
                >
                  <option value="">Choose original item</option>
                  {job.items
                    .filter((row) =>
                      job.pieces.some((piece) => piece.itemId === row.id),
                    )
                    .map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.description}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}
            <strong>
              {item?.description || "Choose an issued garment"} ·{" "}
              {availablePieces.length} pieces at karigar
            </strong>
            <p>
              <span className="production-amendment-selected">
                Selected · {selected.length} of {availablePieces.length}
              </span>
            </p>
            <small>
              Piece identities:{" "}
              {selected.map((piece) => piece.barcode).join(", ") ||
                "None selected"}
            </small>
            <button
              type="button"
              className="production-amendment-link"
              disabled={blocked || !item}
              onClick={() => setSelectionOpen((v) => !v)}
            >
              Change selection ›
            </button>
            {selectionOpen
              ? availablePieces.map((piece) => (
                  <label
                    key={piece.stockId}
                    className="production-amendment-piece"
                  >
                    <input
                      type="checkbox"
                      checked={pieces.includes(piece.stockId)}
                      disabled={blocked || Boolean(piece.changeBlocked)}
                      onChange={(e) =>
                        setPieces((rows) =>
                          e.target.checked
                            ? [...rows, piece.stockId]
                            : rows.filter((id) => id !== piece.stockId),
                        )
                      }
                    />
                    <span>
                      {piece.barcode}
                      {piece.changeBlocked ? (
                        <small>
                          {" "}
                          ·{" "}
                          {piece.changeBlocked === "return_required"
                            ? "Return to boutique required"
                            : "Change pending"}
                        </small>
                      ) : null}
                    </span>
                  </label>
                ))
              : null}
          </Card>
          <Field
            label="Revised instructions"
            value={instructions}
            onChange={setInstructions}
            disabled={blocked}
          />
          <Field
            label="Reason"
            value={reason}
            onChange={setReason}
            disabled={blocked}
            maxLength={2000}
          />
          <Card>
            <p>{item?.instructions || "Choose original issued instructions"}</p>
            <small>Original issue version remains unchanged.</small>
          </Card>
          <small>
            The karigar must confirm before this request becomes an amendment.
          </small>
        </>
      ) : request ? (
        view === "pending" ? (
          <>
            <span className="production-amendment-status production-amendment-attention">
              Pending confirmation
            </span>
            <Card>
              <strong>
                {request.pieces.length}{" "}
                {
                  requestJob?.items.find((i) => i.id === request.itemId)
                    ?.description
                }{" "}
                · {request.pieces.map((piece) => piece.barcode).join(", ")}
              </strong>
              <p>{request.instructions}</p>
              <small>
                Requested {date(request.requestedAt)} · Staff:{" "}
                {request.staffName}
              </small>
            </Card>
            <Card>
              <strong>{requestJob?.workerName} · work is with karigar</strong>
              <small>
                Contact {requestJob?.workerName} by phone or share updated
                instructions.
              </small>
              <button
                type="button"
                className="production-amendment-link"
                onClick={() => setSharing(true)}
              >
                Contact / share instructions ›
              </button>
            </Card>
            <Card>
              <strong>No automatic work change</strong>
              <small>
                Original Job Issue remains in effect until acceptance is
                explicitly recorded.
              </small>
            </Card>
          </>
        ) : view === "response" ? (
          <>
            <h2>Did {requestJob?.workerName} accept this change?</h2>
            <Card>
              <strong>Yes · Karigar agreed to revised work</strong>
              <small>Save an amendment linked to the issued job.</small>
            </Card>
            <Card>
              <strong>No · Return pieces to boutique</strong>
              <small>
                Receive affected pieces before creating a new linked Job Issue.
              </small>
            </Card>
            <Field
              label="Confirmation method"
              value={method}
              onChange={setMethod}
              maxLength={120}
              disabled={blocked}
            />
            <Field
              label="Staff note"
              value={note}
              onChange={setNote}
              maxLength={2000}
              disabled={blocked}
            />
          </>
        ) : (
          <>
            <span
              className={`production-amendment-status ${request.response?.accepted ? "" : "production-amendment-attention"}`}
            >
              {request.response?.accepted
                ? "Accepted · amendment recorded"
                : "Declined · return required"}
            </span>
            <Card>
              <strong className="production-amendment-revision">
                Revision 1 · issued {date(requestJob?.issuedAt || "")}
              </strong>
              <small>Original instructions preserved.</small>
              <strong className="production-amendment-revision">
                Revision {request.revision} ·{" "}
                {request.response?.accepted ? "accepted" : "declined"}{" "}
                {date(request.response?.recordedAt || "")}
              </strong>
              <small className="production-amendment-ink">
                {request.pieces.length} selected pieces · {request.instructions}
              </small>
              <small>
                {request.response?.accepted ? "Confirmed by" : "Response from"}{" "}
                {requestJob?.workerName} · recorded by{" "}
                {request.response?.staffName}
              </small>
            </Card>
            <Card>
              <strong>
                {request.response?.accepted
                  ? "Share the amended job slip"
                  : "Receive affected pieces at boutique"}
              </strong>
              <small>
                {request.response?.accepted
                  ? `The amendment is linked to ${requestJob?.reference}. Original piece identities and custody remain unchanged.`
                  : "Original instructions remain effective. Record the physical return before creating a new linked Job Issue."}
              </small>
            </Card>
            <Card>
              <strong>If change was declined</strong>
              <small>
                Record refusal, receive affected pieces at boutique, then create
                a new linked Job Issue. Never transfer directly between
                karigars.
              </small>
            </Card>
          </>
        )
      ) : (
        <p role="alert">
          Choose the original recorded request from the Production Order.
        </p>
      )}
      {sharing && shareAdapter ? (
        <ShareSheet adapter={shareAdapter} onClose={() => setSharing(false)} />
      ) : null}
    </ProductionTask>
  );
}
