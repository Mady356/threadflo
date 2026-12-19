"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useAuth } from "@/lib/auth";
import type { Bootstrap } from "@/lib/workspace-bootstrap";
import type { SalesVisit, VisitRecord } from "@/lib/threadflo/sales-visit";
import { visitTotals } from "@/lib/threadflo/sales-visit";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import { stagePiece } from "@/lib/threadflo/retail-workflow";
import { lookupLabel } from "@/lib/scanner/identity";
import { loadSalePieces } from "@/lib/threadflo/sales-piece-source";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { saleTax } from "@/lib/tax/sales";
import {
  exchangeFormNode,
  exchangeSelectionValue,
  exchangeVariant,
  newExchangeVisit,
  type ExchangeReturnLine,
} from "@/lib/threadflo/sales-exchange-draft";
import { Button, DirectoryRecord, EditableField, RecordIdentity, Sheet, TaskHeader, money } from "../ui";
import { FullScreenTask } from "../FullScreenTask";
import { ApprovedIcon } from "../ApprovedIcon";
import { PiecePicker } from "../retail/PiecePicker";
import { useSalesVisit } from "./useSalesVisit";
import {
  catalogueLine,
  useSalesCatalogue,
  useSalesWorkspace,
  type CatalogueItem,
} from "./useSalesCatalogue";
import { CheckoutRateEditor } from "./SalesCheckoutEditors";
import "./sales-v2.css";
import "./exchange.css";

const ProductCodeScannerDialog = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const originalIdentity = (line: VoucherLine) =>
  (typeof line.stockBarcode === "string" && line.stockBarcode) || line.code || line.name;
const methodLabel = (method: string) =>
  method === "Bank transfer" ? "Bank" : method;

/** The operational mode=exchange route. The original return and replacement
 * SI remain one existing atomic command, never two separate UI submissions. */
export function SalesExchange() {
  const auth = useAuth(),
    workspace = useSalesWorkspace(),
    params = useSearchParams(),
    sourceId = params.get("visit") || "";
  const scope = `${auth.user?.businessId}:${auth.user?.id}:${workspace.data?.activeEntityId}`;
  if (!auth.user || !workspace.data)
    return (
      <section className="tf-exchange">
        <TaskHeader title="Exchange item" back="/sales" />
        <div className="tf-exchange-scroll">
          <p role="status">Opening selling workspace…</p>
          {workspace.error ? (
            <>
              <p role="alert">{workspace.error}</p>
              <Button onClick={workspace.retry}>Reload workspace</Button>
            </>
          ) : null}
        </div>
      </section>
    );
  return (
    <ExchangeForScope
      key={`${scope}:${sourceId}`}
      sourceId={sourceId}
      scope={scope}
      workspace={workspace.data}
      userId={auth.user.id}
      canReturn={["owner", "admin", "manager"].includes(auth.user.role || "")}
    />
  );
}

function ExchangeForScope({
  sourceId,
  scope,
  workspace,
  userId,
  canReturn,
}: {
  sourceId: string;
  scope: string;
  workspace: Bootstrap;
  userId: string;
  canReturn: boolean;
}) {
  const [source, setSource] = useState<VisitRecord | null>(null),
    [initial, setInitial] = useState<SalesVisit | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const pointer = `threadflo:sales:exchange:v1:${scope}:${sourceId}`,
    live = useRef(true),
    workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const retainedReturn = useCallback(() => {
    // The old return cache contains submitted, unresolved commands only. Never
    // start a second financial path while that original operation is unknown.
    const [business, user] = scope.split(":");
    for (const key of [
      `threadflo:sales:return:${business}:${user}:${sourceId}`,
      `threadflo:sales:return:${business}:${user}`,
    ]) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const saved = JSON.parse(raw);
        if (
          !saved ||
          typeof saved !== "object" ||
          !uuid.test(saved.id) ||
          saved.action !== "return" ||
          !uuid.test(saved.eventId) ||
          !Number.isSafeInteger(saved.revision) ||
          saved.revision < 0 ||
          !saved.payload ||
          !Array.isArray(saved.payload.lines)
        )
          return true;
        if (key.endsWith(`:${sourceId}`) || saved.id === sourceId) return true;
      } catch {
        return true;
      }
    }
    return false;
  }, [scope, sourceId]);
  const reload = useCallback(async () => {
    if (!uuid.test(sourceId))
      throw Error("Choose an original issued invoice before exchanging goods.");
    const response = await fetch(`/api/sales/visits?id=${sourceId}`, {
        cache: "no-store",
      }),
      body = await response.json();
    if (!response.ok)
      throw Error(body.error || "The original invoice could not be loaded.");
    if (
      body.id !== sourceId ||
      body.company_entity_id !== workspace.activeEntityId ||
      body.status !== "confirmed" ||
      !Array.isArray(body.lines)
    )
      throw Error("The original invoice could not be verified in this branch.");
    if (live.current) setSource(body);
    return body as VisitRecord;
  }, [sourceId, workspace.activeEntityId]);
  useEffect(() => {
    live.current = true;
    setLoading(true);
    setError("");
    void reload()
      .then((record) => {
        if (!live.current) return;
        if (retainedReturn())
          throw Error(
            "A previous return for this invoice needs reconciliation. Open its original recovery before starting an exchange; the saved request has been retained.",
          );
        const retained = localStorage.getItem(pointer);
        if (retained && !uuid.test(retained))
          throw Error(
            "The original exchange draft identity could not be recovered. Keep this device data; no new exchange was submitted.",
          );
        const id = retained || crypto.randomUUID();
        localStorage.setItem(pointer, id);
        if (live.current)
          setInitial(
            newExchangeVisit(workspaceRef.current, userId, id, record),
          );
      })
      .catch((reason) => {
        if (live.current) {
          setSource(null);
          setError(reason.message);
        }
      })
      .finally(() => {
        if (live.current) setLoading(false);
      });
    return () => {
      live.current = false;
    };
  }, [reload, pointer, userId, retainedReturn]);
  if (!source || !initial)
    return (
      <section className="tf-exchange">
        <TaskHeader
          title="Exchange item"
          back={`/sales?visit=${sourceId}&context=exchange`}
        />
        <div className="tf-exchange-scroll">
          {loading ? (
            <p role="status">Loading original invoice…</p>
          ) : (
            <>
              <p className="tf-exchange-notice" role="alert">
                {error ||
                  "Original invoice unavailable. No exchange was submitted."}
              </p>
              <Link href={`/sales/sales-returns?visit=${sourceId}`}>
                Open original return recovery
              </Link>
              <Button
                onClick={() => {
                  setLoading(true);
                  void reload()
                    .then((record) => {
                      if (retainedReturn())
                        throw Error(
                          "The original return still needs reconciliation. Its saved request has been retained.",
                        );
                      const retained = localStorage.getItem(pointer);
                      if (retained && !uuid.test(retained))
                        throw Error(
                          "The original exchange identity could not be recovered.",
                        );
                      const id = retained || crypto.randomUUID();
                      localStorage.setItem(pointer, id);
                      setInitial(
                        newExchangeVisit(workspace, userId, id, record),
                      );
                      setError("");
                    })
                    .catch((reason) => setError(reason.message))
                    .finally(() => setLoading(false));
                }}
              >
                Reload original invoice
              </Button>
            </>
          )}
        </div>
      </section>
    );
  return (
    <ExchangeTask
      source={source}
      initial={initial}
      scope={scope}
      workspace={workspace}
      pointer={pointer}
      canReturn={canReturn}
      reload={reload}
    />
  );
}

function ExchangeTask({
  source,
  initial,
  scope,
  workspace,
  pointer,
  canReturn,
  reload,
}: {
  source: VisitRecord;
  initial: SalesVisit;
  scope: string;
  workspace: Bootstrap;
  pointer: string;
  canReturn: boolean;
  reload: () => Promise<VisitRecord>;
}) {
  const router = useRouter(),
    state = useSalesVisit(initial, scope),
    { visit, update } = state;
  const [picking, setPicking] = useState(false),
    [review, setReview] = useState(false),
    [payment, setPayment] = useState(false),
    [editingPieces, setEditingPieces] = useState(false),
    [rate, setRate] = useState(false),
    [message, setMessage] = useState("");
  const x = visit.exchange,
    selected = x?.lines || [],
    quantity = selected.reduce((sum, line) => sum + line.quantity, 0),
    held = selected.some((line) => line.disposition !== "Back to sale"),
    chosen =
      selected.length > 0 && selected.every((line) => Boolean(line.condition));
  const replacement = visit.document.lines[0],
    value = exchangeSelectionValue(source, selected),
    total = visitTotals(visit).net,
    difference = Math.round((total - value.amount) * 100) / 100;
  const selectedMethod = visit.payments[0]?.mode || "",
    reference = visit.payments[0]?.reference || "",
    received = visit.payments.reduce((sum, payment) => sum + payment.amount, 0);
  const mismatch = Boolean(x && x.sourceId !== source.id),
    sourceChanged = x?.sourceRevision !== source.revision,
    location = String(source.document.document.h.godown || ""),
    entity = String(source.document.document.h.company_entity_id || ""),
    sourceLabel = source.invoice_number || "Original invoice",
    customer = String(source.document.document.h.customer_name || "Walk-in");
  const originalLocation = workspace.locations.find(
      (row) => row.id === location && row.company_entity_id === entity,
    ),
    locationName = originalLocation?.name || "Original location unavailable",
    locked = state.busy || !state.ready || !canReturn || mismatch;
  const eligibleOriginals = (source.lines || []).filter(
    (line) =>
      line.snapshot.pid &&
      !line.snapshot.serviceOnly &&
      Math.min(line.quantity - line.returned, line.handed - line.returned) > 0,
  );
  const issue = mismatch
    ? "The retained replacement belongs to another original invoice. Keep its device data; no new exchange can be submitted."
    : !originalLocation
      ? "The original invoice location is not available in this branch. Reload the authorised workspace before exchanging."
      : value.issue ||
        (sourceChanged
          ? "The original invoice changed. Reload its current remaining quantities before confirming."
          : !source.customer_id
            ? "The original invoice has no identified customer. Review its customer record before exchanging."
            : invoiceBalance(source) > 0
              ? "The original invoice has an unpaid balance. Resolve its allocation before using return value for an exchange."
              : chosen && value.amount <= 0
                ? "These units have no remaining exchange value. Their physical return cannot create another credit."
                : replacement && difference < 0
                  ? "This replacement costs less than the original return. An explicit residual credit/refund resolution is required; nothing has been recorded."
                  : "");
  const taxIssues = replacement ? saleTax(visit.document).issues : [],
    valid =
      chosen &&
      Boolean(replacement?.stockId) &&
      replacement?.priceKnown !== false &&
      !issue &&
      !taxIssues.length &&
      (difference <= 0 ||
        (Boolean(selectedMethod) &&
          Math.round(received * 100) === Math.round(difference * 100)));
  const formNode = exchangeFormNode(
    selected,
    Boolean(replacement),
    difference,
    selectedMethod,
  );
  useEffect(() => {
    if (state.error || state.uncertain) setReview(false);
  }, [state.error, state.uncertain]);
  useEffect(() => {
    if (
      !state.ready ||
      visit.status !== "confirmed" ||
      visit.exchange?.sourceId !== source.id
    )
      return;
    try {
      if (localStorage.getItem(pointer) === visit.id)
        localStorage.removeItem(pointer);
    } catch {
      /* The verified issued identity is still retained in its normal visit cache. */
    }
    router.replace(`/sales?visit=${source.id}&context=exchange`);
  }, [
    state.ready,
    visit.status,
    visit.id,
    visit.exchange?.sourceId,
    source.id,
    pointer,
    router,
  ]);
  function chooseLines(next: ExchangeReturnLine[]) {
    if (locked) return;
    const amount = exchangeSelectionValue(source, next);
    update((draft) => {
      draft.exchange = {
        sourceId: source.id,
        sourceRevision: source.revision,
        location,
        value: amount.amount,
        lines: next,
      };
      draft.payments = [];
    });
    setMessage("");
  }
  function chooseCondition(saleable: boolean) {
    chooseLines(
      selected.map((line) => ({
        ...line,
        condition: saleable ? "Sellable" : "Damaged",
        disposition: saleable ? "Back to sale" : "Hold for check",
        checked: false,
      })),
    );
  }
  function applyPiece(line: VoucherLine) {
    if (locked) return;
    update((draft) => {
      draft.document.lines = [line];
      draft.payments = [];
    });
    state.acknowledgeKnownFailure();
    setPicking(false);
    setMessage("");
  }
  async function refreshOriginal() {
    if (locked) return;
    try {
      const fresh = await reload();
      update((draft) => {
        draft.exchange = {
          sourceId: fresh.id,
          sourceRevision: fresh.revision,
          location: String(fresh.document.document.h.godown),
          value: 0,
          lines: [],
        };
        draft.document.lines = [];
        draft.payments = [];
      });
      state.acknowledgeKnownFailure();
      setMessage("");
    } catch (reason) {
      setMessage((reason as Error).message);
    }
  }
  function chooseMethod(method: "Cash" | "UPI" | "Bank transfer") {
    if (locked || difference <= 0) return;
    // This explicitly labelled already-received choice is the staff attestation,
    // not a payment processor, and opening the picker creates no receipt.
    update((draft) => {
      draft.payments = [
        {
          id: crypto.randomUUID(),
          mode: method,
          amount: difference,
          reference: "",
        },
      ];
    });
    setPayment(false);
  }
  const footer = !quantity ? "Choose an item to exchange" : difference > 0 && selectedMethod
    ? money(received) + " received · " + methodLabel(selectedMethod)
    : replacement ? "Difference · " + money(Math.max(0, difference))
    : quantity + (quantity === 1 ? " returned piece" : " returned pieces");
  return (
    <section
      className={`tf-exchange${picking ? " tf-exchange-picking" : ""}${difference > 0 ? " tf-exchange-topup" : ""}`}
      data-figma-node={
        picking
          ? held && visit.filters.query
            ? "2524:12028"
            : "2523:11467"
          : formNode
      }
      aria-label="Exchange item"
    >
      <TaskHeader
        title={picking ? "Choose replacement" : "Exchange item"}
        context={picking ? `Exchange · ${sourceLabel}` : `${sourceLabel} · ${customer}`}
        disabled={state.busy}
        onBack={() =>
          picking
            ? setPicking(false)
            : router.push(`/sales?visit=${source.id}&context=exchange`)
        }
      />
      {picking ? (
        <ExchangeReplacementPicker
          key={`${scope}:${entity}:${location}:${visit.id}`}
          visit={visit}
          scope={scope}
          entity={entity}
          location={location}
          held={held}
          locked={locked}
          update={update}
          choose={applyPiece}
          onCancel={() => setPicking(false)}
          locationName={workspace.locations.find(row => row.id === location)?.name}
          report={setMessage}
        />
      ) : (
        <div className={"tf-exchange-scroll" + (selected.length ? " tf-exchange-form" : "")}>
          {!state.ready ? <p role="status">Opening saved exchange…</p> : null}
          {state.error || message || issue ? (
            <p className="tf-exchange-notice" role="alert">
              {state.error || message || issue}
            </p>
          ) : null}
          {!canReturn ? (
            <p role="status">A manager must authorise this exchange.</p>
          ) : null}
          {state.uncertain ? (
            <div className="tf-exchange-notice" role="status">
              <p>
                Check the original exchange before changing its return or
                replacement.
              </p>
              <Button onClick={() => void state.reconcile()}>
                Check saved exchange
              </Button>
              <Button onClick={() => void state.retry()}>
                Retry same exchange
              </Button>
            </div>
          ) : null}
          {sourceChanged && !state.uncertain ? (
            <Button disabled={locked} onClick={() => void refreshOriginal()}>
              Reload original invoice
            </Button>
          ) : null}
          {selected.length ? <header className="exchange-return-heading">
            <h2>{selected.length === 1 ? "Returned piece" : "Returned pieces"}</h2>
            <button type="button" disabled={locked} onClick={() => setEditingPieces(true)}>Add items</button>
          </header> : <h2>Items on invoice</h2>}
          {!selected.length ? (
            eligibleOriginals.length ? (
              eligibleOriginals.map((line) => (
                <div className="tf-exchange-source" key={line.id}>
                  <article className="tf-exchange-source-card">
                    <strong>{line.snapshot.name}</strong>
                    <small>
                      {[
                        exchangeVariant(line.snapshot),
                        `${line.quantity} sold`,
                        `${money(line.total / line.quantity)} each`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </article>
                  <Button
                    variant="navigation"
                    disabled={locked}
                    onClick={() =>
                      chooseLines([
                        {
                          id: line.id,
                          quantity: 1,
                          condition: "",
                          disposition: "Hold for check",
                          checked: false,
                        },
                      ])
                    }
                  >
                    + Add to exchange
                  </Button>
                </div>
              ))
            ) : (
              <p role="status">
                No delivered goods remain eligible for exchange on this invoice.
              </p>
            )

          ) : selected.map(selection => {
            const line = source.lines?.find(row => row.id === selection.id);
            if (!line) return <p role="alert" key={selection.id}>The original item is unavailable. Reload the original invoice.</p>;
            return <article className="tf-exchange-selected" key={line.id}>
              <DirectoryRecord name={originalIdentity(line.snapshot)}
                detail={[line.snapshot.name, exchangeVariant(line.snapshot), "sold at " + money(line.total / line.quantity)].filter(Boolean).join(" · ")}
                value={selection.quantity + (selection.quantity === 1 ? " pc" : " pcs")}
                label={"Edit returned quantity for " + line.snapshot.name}
                disabled={locked} onClick={() => setEditingPieces(true)} />
              <button type="button" className="exchange-remove-piece" disabled={locked} onClick={() => {
                chooseLines(selected.filter(row => row.id !== selection.id));
                update(draft => { draft.document.lines = []; });
              }}>Remove piece</button>
            </article>;
          })}
          {selected.length ? (
            <>
              <h3>Condition</h3>
              <div
                className="tf-exchange-condition"
                role="group"
                aria-label="Returned item condition"
              >
                <button
                  aria-pressed={chosen && !held}
                  disabled={locked}
                  onClick={() => chooseCondition(true)}
                >
                  Saleable
                </button>
                <button
                  aria-pressed={chosen && held}
                  disabled={locked}
                  onClick={() => chooseCondition(false)}
                >
                  Not saleable
                </button>
              </div>
              {chosen && <>
                <h3>Receive at</h3>
                <details className="exchange-receiving-location">
                  <summary>{held ? "QC hold · " + locationName : locationName}</summary>
                  <p>Returns are received at the original selling location.</p>
                </details>
                <h3>Replacement</h3>
              </>}
              {chosen ? (
                replacement ? (
                  <>
                    <DirectoryRecord name={[replacement.name, exchangeVariant(replacement)].filter(Boolean).join(" · ")}
                      detail={"Verified replacement piece · " + replacement.qty + (replacement.qty === 1 ? " pc" : " pcs")}
                      value={replacement.priceKnown === false ? "Price pending" : money(total)}
                      label="Change replacement" disabled={locked} onClick={() => setPicking(true)} />
                    <div className="tf-exchange-difference">
                      <span>Difference to collect</span>
                      <strong>{money(Math.max(0, difference))}</strong>
                    </div>
                    {difference > 0 ? (
                      <>
                        <DirectoryRecord name="Payment" detail={selectedMethod ? methodLabel(selectedMethod) : "Choose method"}
                          label="Choose payment" disabled={locked} onClick={() => setPayment(true)} />
                        {selectedMethod ? (
                          <EditableField label={selectedMethod === "Cash" ? "Cash receipt" : selectedMethod === "UPI" ? "UPI reference" : "Bank reference"}>
                            <input
                              aria-label="Exchange payment reference"
                              maxLength={200}
                              placeholder="Optional"
                              value={reference}
                              disabled={locked}
                              onChange={(event) =>
                                update((draft) => {
                                  if (draft.payments[0])
                                    draft.payments[0].reference =
                                      event.target.value;
                                })
                              }
                            />
                          </EditableField>
                        ) : null}
                      </>
                    ) : null}
                    {replacement.priceKnown === false ? (
                      <Button
                        variant="navigation"
                        disabled={locked}
                        onClick={() => setRate(true)}
                      >
                        Set replacement invoice price
                      </Button>
                    ) : null}
                    {taxIssues.length ? (
                      <p className="tf-exchange-notice" role="alert">
                        Review the replacement’s approved tax details before
                        confirming: {taxIssues.join(" ")}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <DirectoryRecord name="Choose replacement" detail="Select available item and barcode"
                    label="Choose replacement" disabled={locked || Boolean(issue)}
                    onClick={() => {
                      if (held) update(draft => {
                        draft.filters.query = source.lines?.find(row => row.id === selected[0]?.id)?.snapshot.name || "";
                      });
                      setPicking(true);
                    }} />
                )
              ) : null}
            </>
          ) : null}
        </div>
      )}
      {!picking && <footer className="tf-exchange-footer">
        <strong>{footer}</strong>
        <Button
          variant="primary"
          loading={state.busy && !state.uncertain}
          disabled={locked || !valid}
          onClick={() => setReview(true)}
        >
          Review exchange
        </Button>
      </footer>}
      {editingPieces && (
        <Sheet title="Returned pieces" onClose={() => setEditingPieces(false)} paused={locked}>
          {eligibleOriginals.map(line => {
            const current = selected.find(row => row.id === line.id);
            return current ? <label className="tf-editable-field" key={line.id}>
              <span>{line.snapshot.name} · Returned quantity</span>
              <input type="number" min={1} step={1}
                max={Math.min(line.quantity, line.handed) - line.returned}
                aria-label={"Exchange return quantity " + line.snapshot.name}
                value={current.quantity} disabled={locked}
                onChange={event => chooseLines(selected.map(row => row.id === line.id
                  ? {...row, quantity:Number(event.target.value)} : row))} />
            </label> : <DirectoryRecord key={line.id} name={line.snapshot.name} detail={exchangeVariant(line.snapshot)}
              value="Add" disabled={locked} onClick={() => chooseLines([...selected, {
                id:line.id, quantity:1, condition:"", disposition:"Hold for check", checked:false,
              }])} />;
          })}
          <Button variant="primary" disabled={locked} onClick={() => setEditingPieces(false)}>Done</Button>
        </Sheet>
      )}
      {rate && replacement ? (
        <CheckoutRateEditor
          visit={visit}
          lines={visit.document.lines}
          busy={locked}
          canOverride={canReturn}
          close={() => setRate(false)}
          update={(fn) => {
            update((draft) => {
              fn(draft);
              draft.payments = [];
            });
            setRate(false);
          }}
        />
      ) : null}
      {payment ? (
        <div className="tf-exchange-method" data-figma-node="2523:11530">
          <Sheet
            title={`Collect ${money(difference)}`}
            onClose={() => setPayment(false)}
            initialFocus="container"
            paused={locked}
            closeIcon="return-close"
          >
            <p>How was the difference paid?</p>
            <div className="tf-exchange-method-options">
              {(["Cash", "UPI", "Bank transfer"] as const).map((method) => (
                <button
                  disabled={locked}
                  key={method}
                  onClick={() => chooseMethod(method)}
                >
                  <strong>{methodLabel(method)}</strong>
                  <small>
                    {method === "Cash"
                      ? "Cash already received"
                      : method === "UPI"
                        ? "UPI payment already received"
                        : "Bank transfer already received"}
                  </small>
                </button>
              ))}
            </div>
            <small>
              Record payment only after it has actually been received.
            </small>
          </Sheet>
        </div>
      ) : null}
      {review && replacement && (
        <FullScreenTask
          title="Review exchange"
          context={[sourceLabel, customer].join(" · ")}
          node={held ? "2959:30613" : difference > 0 ? "2959:30556" : "2959:30499"}
          className="checkout-native-task"
          onBack={() => setReview(false)}
          locked={locked}
          footer={<>
            <Button variant="primary" loading={state.busy} disabled={locked || !valid}
              onClick={() => void state.command("exchange")}>Confirm exchange</Button>
            <Button variant="secondary" disabled={locked} onClick={() => setReview(false)}>Back to exchange</Button>
          </>}
        >
          <h2>{quantity === 1 ? "Original piece returned" : "Original pieces returned"}</h2>
          {selected.map(selection => {
            const line = source.lines?.find(row => row.id === selection.id);
            if (!line) return null;
            const item = line.snapshot;
            return <div key={line.id} className="tf-directory-row">
              <RecordIdentity name={originalIdentity(item)}
                detail={[item.name, exchangeVariant(item), selection.quantity > 1 ? selection.quantity + " pcs" : null].filter(Boolean).join(" · ")} />
              <span className="tf-directory-value">−{money(exchangeSelectionValue(source, [selection]).amount)}</span>
            </div>;
          })}
          <div className="tf-review-value"><span>Condition</span><span>{held ? "Not saleable · QC hold" : "Saleable"}</span></div>
          <h2>Replacement</h2>
          <div className="tf-directory-row">
            <RecordIdentity name={[replacement.name, exchangeVariant(replacement)].filter(Boolean).join(" · ")}
              detail={[replacement.qty + (replacement.qty === 1 ? " verified piece" : " verified pieces"), replacement.stockBarcode].filter(Boolean).join(" · ")} />
            <span className="tf-directory-value">{money(total)}</span>
          </div>
          <div className="tf-review-value"><span>Difference</span><span>{money(Math.max(0, difference))}</span></div>
          <div className="tf-review-value"><span>Additional payment</span><span>{difference > 0 ? methodLabel(selectedMethod) + " · " + money(received) + " received" : "None"}</span></div>
          {difference > 0 && reference && <details className="sold-piece-search"><summary>Payment reference</summary>{reference}</details>}
          <p className="checkout-note">Posts a linked return and new sale. Original invoice remains unchanged.</p>
        </FullScreenTask>
      )}
    </section>
  );
}

function ExchangeReplacementPicker({
  visit,
  scope,
  entity,
  location,
  held,
  locked,
  update,
  choose,
  onCancel,
  locationName,
  report,
}: {
  visit: SalesVisit;
  scope: string;
  entity: string;
  location: string;
  held: boolean;
  locked: boolean;
  update: (fn: (visit: SalesVisit) => void) => void;
  choose: (line: VoucherLine) => void;
  onCancel: () => void;
  locationName?: string;
  report: (message: string) => void;
}) {
  const catalogue = useSalesCatalogue(scope, entity, location, visit),
    [pending, setPending] = useState<{item: CatalogueItem; line: VoucherLine} | null>(null),
    [exact, setExact] = useState<{item: CatalogueItem; line: VoucherLine} | null>(null),
    [blocked, setBlocked] = useState<string[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [scan, setScan] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function select(item: CatalogueItem, barcode?: string, signal?: AbortSignal) {
    if (locked || busy || item.stock.here <= 0) return false;
    setBusy(true);
    setPending(null);
    setError("");
    try {
      const line = catalogueLine(item),
        result = await loadSalePieces(line, entity, location, { barcode,signal });
      if (!alive.current || signal?.aborted) return false;
      if (!result.pieces.length) {
        setBlocked((old) => [...new Set([...old, item.product.id])]);
        setError(
          `${item.line.name} is no longer available. Select another piece.`,
        );
        return false;
      }
      if (barcode) {
        const exact = result.pieces.find((piece) => piece.barcode === barcode);
        if (!exact)
          throw Error(
            "That exact label is not available in this selling location.",
          );
        setPending({ item, line: stagePiece(line, exact, []) });
        setScan(false);
        return true;
      }
      // Legacy aggregate stock has no individual label to invent. One actual,
      // eligible receipt lot is unambiguous; labelled pieces use the existing
      // exact-piece picker instead of selecting an unseen physical identity.
      if (
        result.pieces.length === 1 &&
        !result.pieces[0].serialized &&
        !result.hasMore
      )
        setPending({ item, line: stagePiece(line, result.pieces[0], []) });
      else setExact({ item, line });
      return true;
    } catch (reason) {
      if (alive.current) {
        setError((reason as Error).message);
        report("");
      }
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function scanValue(code: string,signal:AbortSignal) {
    const result=await lookupLabel("sales",entity,code,signal,location);
    if(result.kind==="ambiguous")throw Error("Several records match. Choose the exact replacement stock.");
    if(result.kind!=="match")throw Error("This label is unavailable for this exchange.");
    const {record}=result;
    if(record.reason)throw Error(record.reason);
    const matches=await catalogue.lookup({ids:[record.productId]});
    signal.throwIfAborted();
    if(matches.length!==1)throw Error("Choose a saleable replacement variant.");
    return select(matches[0],record.kind==="piece" || record.kind==="lot"?record.code:undefined,signal);
  }
  const items = pending && !catalogue.items.some(item => item.product.id === pending.item.product.id)
    ? [pending.item, ...catalogue.items] : catalogue.items;
  return (<>
    <div
      className="tf-exchange-scroll tf-exchange-catalogue"
      data-figma-node={
        error && blocked.length
          ? "2523:11785"
          : held && visit.filters.query
            ? "2524:12028"
            : "2523:11467"
      }
    >
      <div className="tf-approved-context-search tf-exchange-search">
        <ApprovedIcon name="search" />
        <input
          aria-label="Search replacement products"
          placeholder="Search or scan available piece"
          value={visit.filters.query}
          disabled={locked || busy}
          onChange={(event) => {
            setPending(null);
            update(draft => { draft.filters.query = event.target.value; });
          }}
        />
        <button
          aria-label="Scan replacement label"
          disabled={locked || busy}
          onClick={() => setScan(true)}
        >
          <ApprovedIcon name="scan" />
        </button>
      </div>
      <h2>{visit.filters.query ? "Matching replacements" : "Available now"}</h2>
      {catalogue.loading ? (
        <p role="status">Loading replacement inventory…</p>
      ) : null}
      {catalogue.error ? (
        <p className="tf-exchange-notice" role="alert">
          {catalogue.error}
          <Button onClick={catalogue.retry}>Reload replacements</Button>
        </p>
      ) : null}
      {!catalogue.loading && !catalogue.error && !items.length ? (
        <p role="status">
          No matching replacement products. Try another search.
        </p>
      ) : null}
      <div className="tf-exchange-replacements">
        {items.map(item => {
          const selected = pending && pending.item.product.id === item.product.id ? pending.line : null;
          const variant = item.variants?.length === 1
            ? [item.variants[0].colour, item.variants[0].size].filter(Boolean).join(" / ") : item.line.variant;
          const unavailable = item.stock.here <= 0 || blocked.includes(item.product.id);
          const price = selected || item.line;
          return <button type="button" className="tf-directory-row tf-exchange-piece-row" key={item.product.id}
            aria-pressed={Boolean(selected)} disabled={locked || busy || unavailable} onClick={() => void select(item)}>
            <span className="tf-selection-circle" aria-hidden="true" data-selected={Boolean(selected)} />
            <RecordIdentity name={[item.line.name, variant].filter(Boolean).join(" · ")}
              detail={[unavailable ? "Unavailable here" : selected?.stockBarcode || "Available here", locationName].filter(Boolean).join(" · ")} />
            <span>{price.priceKnown === false ? "Price pending" : money(Number(price.rate))}</span>
          </button>;
        })}
      </div>
      <p className="tf-exchange-picker-caption">Select a verified physical barcode before confirming.</p>
      {catalogue.hasMore ? (
        <Button
          disabled={locked || busy || catalogue.loadingMore}
          onClick={() => void catalogue.loadMore()}
        >
          Load more replacements
        </Button>
      ) : null}
      {error ? (
        <p className="tf-exchange-picker-note" role="alert">
          {error}
        </p>
      ) : (
        <button
          className="tf-exchange-picker-note"
          disabled={locked || busy}
          onClick={() => {
            setBlocked([]);
            setPending(null);
            setError("");
            catalogue.retry();
          }}
        >
          {held && visit.filters.query
            ? "Other designs can be found through a new search."
            : "Check availability ›"}
        </button>
      )}
      {exact && <PiecePicker line={exact.line} entity={entity} location={location} existing={[]}
        onClose={() => setExact(null)} onSelect={line => {
          setPending({ item: exact.item, line }); setExact(null);
        }} />}
      {scan ? (
        <ProductCodeScannerDialog
          open
          title="Scan replacement label"
          onClose={() => setScan(false)}
          onScanValue={scanValue}
        />
      ) : null}
    </div>
    <footer className="tf-exchange-footer tf-exchange-picker-footer">
      <Button variant="primary" disabled={locked || busy || !pending} onClick={() => pending && choose(pending.line)}>Use replacement</Button>
      <Button onClick={onCancel}>Cancel</Button>
    </footer>
  </>);
}
