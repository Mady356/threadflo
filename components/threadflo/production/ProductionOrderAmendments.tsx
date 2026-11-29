"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ActionLink, Button, DirectoryRecord, RecordIdentity, SearchInput } from "../ui";
import dynamic from "next/dynamic";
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

const PieceScanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (m) => m.ProductCodeScannerDialog,
  ),
);

type View =
  "overview" | "edit" | "request" | "pending" | "response" | "recorded";
const frames: Record<View, string> = {
  overview: "2774:6085",
  edit: "2941:25185",
  request: "2941:25240",
  pending: "2941:25322",
  response: "2941:25366",
  recorded: "2941:25413",
};
const titles: Record<View, string> = {
  overview: "Production Order",
  edit: "Edit order",
  request: "Request change",
  pending: "Change request",
  response: "Record response",
  recorded: "Amendment",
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
  onIssue,
  salesSummary,
  initialView = "overview",
}: {
  entity: string;
  orderId: string;
  user: string;
  canWrite: boolean;
  onBack: () => void;
  onSaved?: () => void;
  onIssue?: (order: AmendmentContext["order"]) => void;
  salesSummary?: string;
  initialView?: "overview" | "edit";
}) {
  const [responseHint, setResponseHint] = useState("");
  const [fullPlan, setFullPlan] = useState(false);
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
  const [search, setSearch] = useState("");
  const [scanning, setScanning] = useState(false);
  const previousPieces = useRef<string[]>([]);
  const previousItems = useRef<ProductionEditItem[]>([]);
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
    setSelectionOpen(false);
  }
  function startRequest(issueId?: string) {
    if (requestId) {
      setRequestId("");
      setPieces([]);
      setInstructions("");
      setReason("");
    }
    if (issueId) chooseJob(issueId);
    setSelectionOpen(false);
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
        setEditItems(false);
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
    if (!context || !request || blocked || !method.trim() || !note.trim()) return;
    if (accepted !== answer) {
      setResponseHint(answer ? "Choose Yes · Karigar agreed before recording acceptance." : "Choose No · Return pieces to boutique before recording a refusal.");
      return;
    }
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
    if (view === "edit" && editItems) {
      setItems(previousItems.current);
      setEditItems(false);
      return;
    }
    if (view === "request" && selectionOpen) {
      setPieces(previousPieces.current);
      setSelectionOpen(false);
      return;
    }
    if (view === "overview") onBack();
    else if (view === "response") setView("pending");
    else setView("overview");
  };
  const activeRecord = view === "overview" && context?.order.status === "planned" &&
    context.issues.some(issue => issue.status === "active");
  const canRequestChange = context?.issues.some(issue => issue.pieces.some(piece => !piece.changeBlocked));
  const requestRows = context?.requests.map(record => (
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
  ));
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
        ? [context?.order.reference, context?.order.name]
            .filter(Boolean)
            .join(" · ")
        : `${requestJob?.reference || job?.reference || "Choose issued work"} · ${view === "pending" ? "pending confirmation" : view === "recorded" && request?.response?.accepted ? `amendment ${request.revision}` : requestJob?.workerName || job?.workerName || ""}`;
  const allocation = context?.order.sourceAllocations?.[0];
  const summaryItem = context?.order.items[0];
  const singleIssue = context?.issues.length === 1 ? context.issues[0] : undefined;
  if (activeRecord && context && singleIssue && allocation && summaryItem &&
      salesSummary === allocation.orderId && context.order.sourceAllocations?.length === 1 &&
      context.order.items.length === 1 && summaryItem.unit === "pcs" &&
      !fullPlan && ready && !loading && !error && !pending && !quarantined && !context.requests.length) {
    return (
      <ProductionTask title="Production Order" context={headerContext} node="2960:32952"
        className="checkout-native-task" onBack={onBack}
        footer={<>
          <ActionLink variant="primary" href={"/production/job-receive?" + new URLSearchParams({entity, job: singleIssue.id})}>
            View Job Receive
          </ActionLink>
          <Button onClick={onBack}>Done</Button>
        </>}>
        <p className="demand-confirmed-status">Planned · {summaryItem.quantity} custom {summaryItem.quantity === 1 ? "piece" : "pieces"}</p>
        <DirectoryRecord name={summaryItem.description} detail={summaryItem.instructions.sourceSnapshot?.code ? "Reference " + summaryItem.instructions.sourceSnapshot.code : context.order.name}
          value={summaryItem.quantity + " " + summaryItem.unit} label={"View full Production Order for " + summaryItem.description} onClick={() => setFullPlan(true)}/>
        <DirectoryRecord name="Job Issue" detail={[singleIssue.reference, singleIssue.workerName].filter(Boolean).join(" · ")}
          href={"/production?" + new URLSearchParams({entity, job: singleIssue.id})}/>
        <p className="source-mixed-note">Record actual output through Job Receive.</p>
        {context.items.some(row => row.ambiguous) && <details className="demand-confirmed-detail">
          <summary>Issued quantity details</summary>
          <p>The issue contains material. Finished piece quantities become known at Job Receive.</p>
        </details>}
      </ProductionTask>
    );
  }
  const openIds = new Set(context?.items.filter(item => item.unissued > 0).map(item => item.id));
  const openLines = items.filter(item => openIds.has(item.id));
  const otherLines = items.filter(item => !openIds.has(item.id));

  function renderUnissuedLine(row: ProductionEditItem) {
    const original = context?.order.items.find(item => item.id === row.id);
    const boundary = context?.items.find(item => item.id === row.id);
    const unit = original?.unit === "pcs" ? "pieces" : original?.unit || "";
    function updateLine(change: Partial<Pick<ProductionEditItem, "description" | "quantity" | "instructions">>) {
      setItems(current => current.map(item => item.id === row.id ? { ...item, ...change } : item));
    }
    return (
      <fieldset key={row.id} aria-label={original?.description} disabled={blocked || boundary?.ambiguous}>
        <details className="amendment-line-identity">
          <summary aria-label={"Edit description for " + (original?.description || row.description)}>
            <RecordIdentity name={row.description || original?.description || "Item"} detail={(boundary?.unissued ?? 0) + " unissued " + unit} />
          </summary>
          <Field label="Item" value={row.description} maxLength={500} onChange={description => updateLine({ description })} />
        </details>
        <Field label="Planned quantity" type="number" value={String(row.quantity)} onChange={value => updateLine({ quantity: Number(value) })} />
        <Field label="Instructions" value={row.instructions} onChange={instructions => updateLine({ instructions })} />
      </fieldset>
    );
  }

  return (
    <ProductionTask
      title={
        view === "edit" && editItems
          ? "Edit unissued items"
          : view === "request" && selectionOpen
            ? "Select pieces"
            : titles[view]
      }
      context={
        view === "edit" && editItems
          ? context?.order.reference
          : view === "request" && selectionOpen
            ? [job?.reference, "Request change"].filter(Boolean).join(" · ")
            : headerContext
      }
      node={
        view === "edit" && editItems
          ? "2941:25545"
          : view === "request" && selectionOpen
            ? "2941:25457"
            : activeRecord ? "2941:26054" : frames[view]
      }
      className={`production-amendment-task ${activeRecord ? "production-active-record production-amendment-v3" : view === "overview" ? "" : "production-amendment-v3"}`}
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
            {activeRecord && onIssue && <Button variant="primary"
              disabled={blocked || context.items.some(row => row.ambiguous) || !context.items.some(row => row.unissued > 0)}
              onClick={() => onIssue(context.order)}>Create Job Issue</Button>}
            <Button disabled={blocked} onClick={() => setView("edit")}>
              Edit order
            </Button>
            {!activeRecord && <Button variant="primary" disabled={blocked || !canRequestChange}
              onClick={() => startRequest()}>Request change</Button>}
          </>
        ) : view === "request" && selectionOpen ? (
          <>
            <Button
              variant="primary"
              disabled={blocked}
              onClick={() => setSelectionOpen(false)}
            >
              Done · {selected.length}{" "}
              {selected.length === 1 ? "piece" : "pieces"}
            </Button>
            <Button onClick={back}>Cancel</Button>
          </>
        ) : view === "edit" ? (
          <>
            <Button
              variant="primary"
              disabled={blocked}
              loading={busy}
              onClick={() => void commit()}
            >
              {editItems ? "Save unissued items" : "Save changes"}
            </Button>
            <Button disabled={busy} onClick={back}>
              Cancel
            </Button>
          </>
        ) : view === "request" ? (
          <>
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
            <Button disabled={busy} onClick={back}>
              Cancel
            </Button>
          </>
        ) : view === "pending" ? (
          <>
            <Button
              variant="primary"
              disabled={blocked || !request || Boolean(request.response)}
              onClick={() => {
                setAccepted(null);
                setResponseHint("");
                setMethod("");
                setNote("");
                setView("response");
              }}
            >
              Record karigar response
            </Button>
            <Button onClick={back}>Back</Button>
          </>
        ) : view === "response" ? (
          <>
            <Button
              variant="primary"
              disabled={
                blocked || !method.trim() || !note.trim()
              }
              onClick={() => recordResponse(true)}
            >
              Record acceptance
            </Button>
            <Button
              disabled={
                blocked || !method.trim() || !note.trim()
              }
              onClick={() => recordResponse(false)}
            >
              Record cannot accommodate
            </Button>
          </>
        ) : (
          <>
            {canWrite && request && request.response?.accepted === false && requestJob?.status === "active" ? (
              <ActionLink variant="primary" href={"/production/job-receive?" + new URLSearchParams({
                entity, job:request.jobId, order:orderId, change:request.id,
              })}>Receive affected pieces</ActionLink>
            ) : (
            <Button
              variant="primary"
              disabled={!request?.response?.accepted}
              onClick={() => setSharing(true)}
            >
              Share amended instructions
            </Button>
            )}
            <Button onClick={() => setView("overview")}>Done</Button>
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
          {activeRecord ? <>
            <p className="demand-confirmed-status">In progress{context.order.due && " · due " + date(context.order.due)}</p>
            <DirectoryRecord name={context.order.name || context.order.reference}
              detail={context.order.items.map(row => row.quantity + " " + row.unit + " " + row.description).join(" · ")}
              disabled={blocked} onClick={() => { setEditItems(false); setView("edit"); }} />
            <h2>Issued work</h2>
            {context.issues.map(issue => <DirectoryRecord key={issue.id} name={[issue.reference, issue.workerName].filter(Boolean).join(" · ")}
              detail={[...issue.items.map(row => {
                const count = issue.pieces.filter(piece => piece.itemId === row.id).length;
                return count ? count + " pcs " + row.description : row.description;
              }), issue.process, issue.status === "active" ? "" : "Issue closed"].filter(Boolean).join(" · ")}
              href={"/production?" + new URLSearchParams({ entity, job: issue.id })} />)}
            <h2>Unissued work</h2>
            {context.items.filter(row => row.ambiguous || row.unissued > 0).map(row => {
              const item = context.order.items.find(item => item.id === row.id);
              return <DirectoryRecord key={row.id} name={item?.description || "Planned item"}
                detail={row.ambiguous ? "Issued quantity needs review" : row.unissued + " " + (item?.unit || "") + " remaining to issue"}
                disabled={blocked} onClick={() => { setEditItems(true); setView("edit"); }} />;
            })}
            {context.items.every(row => !row.ambiguous && row.unissued === 0) && <p>No unissued quantities</p>}
            <details className="demand-confirmed-detail">
              <summary><RecordIdentity name="Change requests" detail="Pending and accepted revisions" /></summary>
              {requestRows}
              <small>Issued instructions are locked.</small>
              <Button disabled={blocked || !canRequestChange} onClick={() => startRequest()}>Request change</Button>
            </details>
          </> : <>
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
          </>}
          {context.items.some((row) => row.ambiguous) ? (
            <small>
              Material-only work has no issued garment identities. Quantities
              cannot be inferred from fabric; original issued work stays
              protected.
            </small>
          ) : null}
          {!activeRecord && requestRows}
        </>
      ) : view === "edit" && editItems ? (
        <>
          <h2>Unissued items only</h2>
          {openLines.map(renderUnissuedLine)}
          {otherLines.length > 0 && (
            <details className="amendment-other-lines">
              <summary>Other planned items ({otherLines.length})</summary>
              {otherLines.map(renderUnissuedLine)}
            </details>
          )}
          <small>Items already issued are protected.</small>
        </>
      ) : view === "request" && selectionOpen ? (
        <>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search or scan barcode"
            onScan={() => setScanning(true)}
            scanLabel="Scan piece barcode"
          />
          <div className="amendment-picker-list">
            {availablePieces
              .filter((piece) =>
                [piece.barcode, piece.code]
                  .join(" ")
                  .toLowerCase()
                  .includes(search.trim().toLowerCase()),
              )
              .map((piece) => (
                <label key={piece.stockId} className="amendment-picker-row">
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
                    <strong>{piece.barcode}</strong>
                    <small>
                      {piece.changeBlocked
                        ? piece.changeBlocked === "return_required"
                          ? "Return to boutique required"
                          : "Change pending"
                        : [
                            item?.description,
                            job?.workerName && "With " + job.workerName,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                    </small>
                  </span>
                  <span>1 pc</span>
                </label>
              ))}
          </div>
          {search &&
            !availablePieces.some((piece) =>
              [piece.barcode, piece.code]
                .join(" ")
                .toLowerCase()
                .includes(search.trim().toLowerCase()),
            ) && <p role="status">No matching issued pieces.</p>}
          <small>Only pieces already on this Job Issue can be selected.</small>
          {scanning && (
            <PieceScanner
              open
              title="Scan piece barcode"
              onClose={() => setScanning(false)}
              onScanValue={async (code) => {
                setSearch(code);
                setScanning(false);
                return true;
              }}
            />
          )}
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
          <h2>Unissued work</h2>
          <DirectoryRecord
            name={context.items.filter(row => row.unissued > 0).map(row => {
              const item = context.order.items.find(item => item.id === row.id);
              return row.unissued + " " + (item?.description || "items");
            }).join(" · ") || "Unissued items"}
            detail="Items and instructions can be edited"
            label="Edit unissued items"
            disabled={blocked}
            onClick={() => {
              previousItems.current = items;
              setEditItems(true);
            }}
          />
          {context.issues.length > 0 && <h2>Issued work · protected</h2>}
          {context.issues.map(issue => (
            <section className="amendment-issued-row" key={issue.id}>
              <DirectoryRecord
                name={[issue.reference, issue.workerName].filter(Boolean).join(" · ")}
                detail={issue.items.map(item => item.quantity + " " + item.description).join(" · ") + " · issued " + date(issue.issuedAt)}
                href={"/production?" + new URLSearchParams({ entity, job: issue.id })}
                label={"Open " + issue.reference + " in a new tab"}
                newTab
              />
              <button
                type="button"
                className="production-amendment-link"
                disabled={blocked || !issue.pieces.some(piece => !piece.changeBlocked)}
                onClick={() => startRequest(issue.id)}
              >
                Request change
              </button>
              <small>Issued identities, quantities and instructions cannot be changed directly.</small>
            </section>
          ))}
        </>
      ) : view === "request" ? (
        <>
          <h2>Affected pieces</h2>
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
                    setSelectionOpen(false);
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
              onClick={() => {
                previousPieces.current = pieces;
                setSearch("");
                setSelectionOpen(true);
              }}
            >
              Change selection ›
            </button>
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
          <h2>Original instructions</h2>
          <p>{item?.instructions || "Choose original issued instructions"}</p>
          <small>
            Original issued instructions remain effective until the karigar
            explicitly agrees.
          </small>
        </>
      ) : request ? (
        view === "pending" ? (
          <>
            <p className="amendment-state-note">Pending karigar confirmation</p>
            <h2>Affected pieces</h2>
            <div className="amendment-fact">
              <span>Selected</span>
              <strong>{request.pieces.length} pcs</strong>
            </div>
            <small>
              {request.pieces.map((piece) => piece.barcode).join(" · ")}
            </small>
            <h2>Requested revision</h2>
            <p>{request.instructions}</p>
            <small>
              Requested {date(request.requestedAt)} · Staff: {request.staffName}
            </small>
            <button
              className="amendment-share-row"
              onClick={() => setSharing(true)}
            >
              <span>
                <strong>Contact / share instructions</strong>
                <small>{requestJob?.workerName} · work is with karigar</small>
              </span>
              <span aria-hidden="true">›</span>
            </button>
            <small>
              Original Job Issue remains in effect until acceptance is recorded.
            </small>
          </>
        ) : view === "response" ? (
          <>
            <h2>Did {requestJob?.workerName} accept this change?</h2>
            <div role="radiogroup" aria-label="Karigar response">
              {[true, false].map((answer) => (
                <label key={String(answer)} className="amendment-picker-row">
                  <input
                    type="radio"
                    name="karigar-response"
                    disabled={blocked}
                    checked={accepted === answer}
                    onChange={() => { setAccepted(answer); setResponseHint(""); }}
                  />
                  <span>
                    <strong>
                      {answer
                        ? "Yes · Karigar agreed"
                        : "No · Return pieces to boutique"}
                    </strong>
                    <small>
                      {answer
                        ? "Create a linked amendment; custody stays unchanged"
                        : "Receive affected pieces before issuing a new job"}
                    </small>
                  </span>
                </label>
              ))}
            </div>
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
            {responseHint && <p role="alert">{responseHint}</p>}
            <small>Choose one response. A declined request does not change the original instructions.</small>
          </>
        ) : (
          <>
            <p className="amendment-state-note">
              {request.response?.accepted
                ? "Accepted"
                : "Declined · return required"}{" "}
              · {date(request.response?.recordedAt || "")}
            </p>
            <h2>Original revision · {date(requestJob?.issuedAt || "")}</h2>
            <p>Original issued instructions preserved.</p>
            <h2>
              Revised instructions · {date(request.response?.recordedAt || "")}
            </h2>
            <p>{request.instructions}</p>
            <div className="amendment-fact">
              <span>Pieces</span>
              <strong>
                {request.pieces.map((piece) => piece.barcode).join(", ")}
              </strong>
            </div>
            <div className="amendment-fact">
              <span>
                {request.response?.accepted ? "Confirmed by" : "Response from"}
              </span>
              <strong>{requestJob?.workerName}</strong>
            </div>
            <div className="amendment-fact">
              <span>Recorded by</span>
              <strong>{request.response?.staffName}</strong>
            </div>
            <small>
              {request.response?.accepted
                ? `Piece identities and custody remain unchanged. Amendment is linked to ${requestJob?.reference}.`
                : "Original instructions remain effective. Receive affected pieces at the boutique before creating a new linked Job Issue."}
            </small>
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
