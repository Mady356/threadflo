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
  recorded: "Agreed change",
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
  requestJobId,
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
  /** Opened from a job's "Request a change". */
  requestJobId?: string;
}) {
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
      throw Error("This Production Order could not be read. Try again.");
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
            note: note.trim() || "No note added",
          };
      }
      if (!original)
        throw Error("Choose the job and the answer first.");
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
          "We could not confirm this was saved. Check again.",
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
    if (!context || !request || blocked || !method.trim()) return;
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
      note: note.trim() || "No note added",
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
  const requested = useRef("");
  useEffect(() => {
    if (!requestJobId || !context || !ready || pending || requested.current === requestJobId) return;
    requested.current = requestJobId;
    const issue = context.issues.find((row) => row.id === requestJobId);
    if (canWrite && issue?.pieces.some((piece) => !piece.changeBlocked)) startRequest(requestJobId);
    else setError("This job has no pieces with barcodes that can be changed now.");
    // One opening per job link; staff can go back to the order afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestJobId, context, ready, pending, canWrite]);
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
                    ? "Agreed"
                    : "Take pieces back first"
                  : `Waiting for ${context?.issues.find((row) => row.id === record.jobId)?.workerName || "karigar"}`}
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
        : `${requestJob?.reference || job?.reference || "Choose the job"} · ${requestJob?.workerName || job?.workerName || ""}`;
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
            <RecordIdentity name={row.description || original?.description || "Item"} detail={(boundary?.unissued ?? 0) + " " + unit} />
          </summary>
          <Field label="Item" value={row.description} maxLength={500} onChange={description => updateLine({ description })} />
        </details>
        <Field label={`Quantity · ${unit}`} type="number" value={String(row.quantity)} onChange={value => updateLine({ quantity: Number(value) })} />
        <Field label="Instructions" value={row.instructions} onChange={instructions => updateLine({ instructions })} />
      </fieldset>
    );
  }

  return (
    <ProductionTask
      title={
        view === "edit" && editItems
          ? "Edit items"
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
            Check again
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
              {editItems ? "Save items" : "Save changes"}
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
               
                setMethod("");
                setNote("");
                setView("response");
              }}
            >
              Record response
            </Button>
            <Button onClick={back}>Back</Button>
          </>
        ) : view === "response" ? (
          <>
            <Button variant="primary" loading={busy} disabled={blocked || accepted === null || !method.trim()}
              onClick={() => { if (accepted !== null) recordResponse(accepted); }}>
              Record response
            </Button>
            <Button disabled={busy} onClick={back}>Cancel</Button>
          </>
        ) : (
          <>
            {canWrite && request && request.response?.accepted === false && requestJob?.status === "active" ? (
              <ActionLink variant="primary" href={"/production/job-receive?" + new URLSearchParams({
                entity, job:request.jobId, order:orderId, change:request.id,
              })}>Take pieces back</ActionLink>
            ) : (
            <Button
              variant="primary"
              disabled={!request?.response?.accepted}
              onClick={() => setSharing(true)}
            >
              Share new instructions
            </Button>
            )}
            <Button onClick={() => setView("overview")}>Done</Button>
          </>
        )
      }
    >
      {error && !(pending && /failed to fetch|load failed|networkerror/i.test(error)) ? <p role="alert">{error}</p> : null}
      {error && context && !pending ? (
        <Button
          disabled={busy}
          onClick={() => setLoadAttempt((value) => value + 1)}
        >
          Try again
        </Button>
      ) : null}
      {pending ? (
        <p role="status">
          We could not confirm this was saved. Check it before making another
          change.
        </p>
      ) : null}
      {loading ? (
        <p role="status">Loading…</p>
      ) : !context ? (
        <Button onClick={() => setLoadAttempt((value) => value + 1)}>
          Try again
        </Button>
      ) : view === "overview" ? (
        <>
          {activeRecord ? <>
            <p className="demand-confirmed-status">In progress{context.order.due && " · due " + date(context.order.due)}</p>
            <DirectoryRecord name={context.order.name || context.order.reference}
              detail={context.order.items.map(row => row.quantity + " " + row.unit + " " + row.description).join(" · ")}
              disabled={blocked} onClick={() => { setEditItems(false); setView("edit"); }} />
            <h2>With karigars</h2>
            {context.issues.map(issue => <DirectoryRecord key={issue.id} name={[issue.reference, issue.workerName].filter(Boolean).join(" · ")}
              detail={[...issue.items.map(row => {
                const count = issue.pieces.filter(piece => piece.itemId === row.id).length;
                return count ? count + " pcs " + row.description : row.description;
              }), issue.process, issue.status === "active" ? "" : "Complete"].filter(Boolean).join(" · ")}
              href={"/production?" + new URLSearchParams({ entity, job: issue.id })} />)}
            <h2>Not given out yet</h2>
            {context.items.filter(row => row.ambiguous || row.unissued > 0).map(row => {
              const item = context.order.items.find(item => item.id === row.id);
              return <DirectoryRecord key={row.id} name={item?.description || "Planned item"}
                detail={row.ambiguous ? "Check how much was given out" : row.unissued + " " + (item?.unit || "")}
                disabled={blocked} onClick={() => { setEditItems(true); setView("edit"); }} />;
            })}
            {context.items.every(row => !row.ambiguous && row.unissued === 0) && <p>Everything has been given out</p>}
            <details className="demand-confirmed-detail">
              <summary><RecordIdentity name="Change requests" detail="Waiting and agreed changes" /></summary>
              {requestRows}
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
                    return `${row.description} · ${boundary?.ambiguous ? "check how much was given out" : `${boundary?.issued || 0} of ${context.order.items.find((i) => i.id === row.id)?.quantity || row.quantity} given out`}`;
                  })
                  .join(" · ")}
              </strong>
              <p>
                {issue.reference} · {issue.workerName} · {issue.process}
              </p>
              <span className="production-amendment-status">
                {issue.status === "active" ? "With karigar" : "Complete"}
              </span>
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
                .join(" · ") || "Everything has been given out"}
            </strong>
            <small>You can still change these.</small>
          </Card>
          </>}
          {context.items.some((row) => row.ambiguous) ? (
            <small>
              Only material was given out, so finished pieces are counted when
              the work comes back.
            </small>
          ) : null}
          {!activeRecord && requestRows}
        </>
      ) : view === "edit" && editItems ? (
        <>
          <h2>Not given out yet</h2>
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
          <h2>Not given out yet</h2>
          <DirectoryRecord
            name={context.items.filter(row => row.unissued > 0).map(row => {
              const item = context.order.items.find(item => item.id === row.id);
              return row.unissued + " " + (item?.description || "items");
            }).join(" · ") || "Nothing left"}
            detail="Change quantity or instructions"
            label="Edit items not given out yet"
            disabled={blocked}
            onClick={() => {
              previousItems.current = items;
              setEditItems(true);
            }}
          />
          {context.issues.length > 0 && <h2>With karigar</h2>}
          {context.issues.map(issue => (
            <section className="amendment-issued-row" key={issue.id}>
              <DirectoryRecord
                name={[issue.reference, issue.workerName].filter(Boolean).join(" · ")}
                detail={issue.items.map(item => {
                  const count = issue.pieces.filter(piece => piece.itemId === item.id).length;
                  return (count ? count + " " : "") + item.description;
                }).join(" · ") + " · given " + date(issue.issuedAt)}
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
              <small>Work already given out can change only if the karigar agrees.</small>
            </section>
          ))}
        </>
      ) : view === "request" ? (
        <>
          <h2>Pieces to change</h2>
          <Card>
            {context.issues.length > 1 || !job ? (
              <label>
                Job
                <select
                  aria-label="Job"
                  value={jobId}
                  disabled={blocked}
                  onChange={(e) => chooseJob(e.target.value)}
                >
                  <option value="">Choose the job</option>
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
                Item
                <select
                  aria-label="Item"
                  value={itemId}
                  disabled={blocked}
                  onChange={(e) => {
                    setItemId(e.target.value);
                    setPieces([]);
                    setSelectionOpen(false);
                  }}
                >
                  <option value="">Choose the item</option>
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
              {item?.description || "Choose the item"} ·{" "}
              {availablePieces.length} pieces with karigar
            </strong>
            <p>
              <span className="production-amendment-selected">
                Selected · {selected.length} of {availablePieces.length}
              </span>
            </p>
            <small>
              Barcodes:{" "}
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
            label="New instructions"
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
          <h2>First instructions</h2>
          <p>{item?.instructions || "Choose the item to see them"}</p>
          <small>
            The first instructions stay until {job?.workerName || "the karigar"} agrees.
          </small>
        </>
      ) : request ? (
        view === "pending" ? (
          <>
            <p className="amendment-state-note">Waiting for {requestJob?.workerName || "the karigar"}</p>
            <h2>Pieces to change</h2>
            <div className="amendment-fact">
              <span>Selected</span>
              <strong>{request.pieces.length} pcs</strong>
            </div>
            <small>
              {request.pieces.map((piece) => piece.barcode).join(" · ")}
            </small>
            <h2>Change asked for</h2>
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
              The first instructions stay until {requestJob?.workerName || "the karigar"} agrees.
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
                    onChange={() => { setAccepted(answer); }}
                  />
                  <span>
                    <strong>
                      {answer
                        ? "Yes, he agreed"
                        : "No, he cannot do it"}
                    </strong>
                    <small>
                      {answer
                        ? "The pieces stay with him"
                        : `Take ${request.pieces.length === 1 ? "this piece" : `these ${request.pieces.length} pieces`} back first`}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            <Field
              label="How he told you"
              value={method}
              onChange={setMethod}
              maxLength={120}
              disabled={blocked}
            />
            <Field
              label="Note · optional"
              value={note}
              onChange={setNote}
              maxLength={2000}
              disabled={blocked}
            />
          </>
        ) : (
          <>
            <p className="amendment-state-note">
              {request.response?.accepted
                ? "Agreed"
                : "Not agreed · take the pieces back"}{" "}
              · {date(request.response?.recordedAt || "")}
            </p>
            <h2>First instructions · {date(requestJob?.issuedAt || "")}</h2>
            <p>{requestJob?.items.find((row) => row.id === request.itemId)?.instructions || "No written instructions."}</p>
            <h2>
              {request.response?.accepted ? "New instructions" : "Change asked for"} · {date(request.response?.recordedAt || "")}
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
                ? `The pieces stay with ${requestJob?.workerName || "the karigar"}. This change is saved with ${requestJob?.reference}.`
                : "The first instructions still apply. Take these pieces back before giving them out again."}
            </small>
          </>
        )
      ) : (
        <p role="alert">
          Open the change from its Production Order.
        </p>
      )}
      {sharing && shareAdapter ? (
        <ShareSheet adapter={shareAdapter} onClose={() => setSharing(false)} />
      ) : null}
    </ProductionTask>
  );
}
