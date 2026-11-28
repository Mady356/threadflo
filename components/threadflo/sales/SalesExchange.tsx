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
import { Button, RecordIdentity, Sheet, TaskHeader, money } from "../ui";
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
  const unavailable = (source.lines || []).filter(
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
  const footer = picking
    ? "Select a replacement to continue"
    : !selected.length
      ? "Choose an item to exchange"
      : !chosen
        ? `${quantity} ${quantity === 1 ? "piece" : "pieces"} · choose condition`
        : !replacement
          ? `${quantity} ${quantity === 1 ? "piece" : "pieces"} · choose replacement`
          : difference > 0
            ? selectedMethod
              ? `${money(difference)} received · ${methodLabel(selectedMethod)}`
              : `${money(difference)} difference · choose payment`
            : quantity === 1 && replacement.qty === 1
              ? "1 for 1 · no price difference"
              : `${quantity} returned · ${replacement.qty} replacement`;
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
        <div className="tf-exchange-scroll">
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
          <h2>
            {selected.length
              ? selected.length === 1
                ? "Item being exchanged"
                : "Items being exchanged"
              : "Items on invoice"}
          </h2>
          {!selected.length ? (
            unavailable.length ? (
              unavailable.map((line) => (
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
          ) : (
            selected.map((selection) => {
              const line = source.lines?.find(
                (line) => line.id === selection.id,
              );
              if (!line)
                return (
                  <p role="alert" key={selection.id}>
                    The selected original item is no longer available. Reload
                    the original invoice.
                  </p>
                );
              return (
                <article
                  className="tf-exchange-source-card tf-exchange-selected"
                  key={line.id}
                >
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
                  <label>
                    Return
                    <input
                      aria-label={`Exchange return quantity ${line.snapshot.name}`}
                      type="number"
                      min="1"
                      step="1"
                      max={Math.min(
                        line.quantity - line.returned,
                        line.handed - line.returned,
                      )}
                      value={selection.quantity}
                      disabled={locked}
                      onChange={(event) =>
                        chooseLines(
                          selected.map((current) =>
                            current.id === selection.id
                              ? {
                                  ...current,
                                  quantity: Number(event.target.value),
                                }
                              : current,
                          ),
                        )
                      }
                    />
                  </label>
                  <button
                    className="tf-exchange-remove"
                    disabled={locked}
                    onClick={() => {
                      chooseLines(
                        selected.filter(
                          (current) => current.id !== selection.id,
                        ),
                      );
                      update((draft) => {
                        draft.document.lines = [];
                      });
                    }}
                  >
                    Remove
                  </button>
                </article>
              );
            })
          )}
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
              <div
                className={`tf-exchange-location${chosen ? "" : " tf-exchange-location-empty"}`}
              >
                {chosen ? (
                  <>
                    <span>Location</span>
                    <strong>
                      {held ? `QC hold · ${locationName}` : locationName}
                    </strong>
                  </>
                ) : null}
              </div>
              {chosen ? (
                replacement ? (
                  <>
                    <div className="tf-exchange-replacement">
                      <span>Replacement</span>
                      <div>
                        <strong>
                          {replacement.name}
                          {exchangeVariant(replacement)
                            ? ` · ${exchangeVariant(replacement)}`
                            : ""}
                        </strong>
                        <strong>
                          {replacement.priceKnown === false
                            ? "Price pending"
                            : money(total)}
                        </strong>
                      </div>
                      <button
                        disabled={locked}
                        onClick={() => setPicking(true)}
                      >
                        Change replacement <span aria-hidden="true">›</span>
                      </button>
                    </div>
                    <div className="tf-exchange-difference">
                      <span>Difference to collect</span>
                      <strong>{money(Math.max(0, difference))}</strong>
                    </div>
                    {difference > 0 ? (
                      <>
                        <button
                          className="tf-exchange-payment-row"
                          disabled={locked}
                          onClick={() => setPayment(true)}
                        >
                          <span>Payment</span>
                          <span>
                            {selectedMethod
                              ? methodLabel(selectedMethod)
                              : "Choose method"}{" "}
                            <span aria-hidden="true">›</span>
                          </span>
                        </button>
                        {selectedMethod ? (
                          <label className="tf-exchange-reference">
                            <span>
                              {selectedMethod === "Cash"
                                ? "Cash receipt"
                                : selectedMethod === "UPI"
                                  ? "UPI reference"
                                  : "Bank reference"}
                            </span>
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
                          </label>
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
                  <button
                    className="tf-exchange-choose"
                    disabled={locked || Boolean(issue)}
                    onClick={() => {
                      if (held)
                        update((draft) => {
                          draft.filters.query =
                            source.lines?.find(
                              (line) => line.id === selected[0]?.id,
                            )?.snapshot.name || "";
                        });
                      setPicking(true);
                    }}
                  >
                    <span>Replacement</span>
                    <strong>
                      Choose item <span aria-hidden="true">›</span>
                    </strong>
                  </button>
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
          disabled={
            locked ||
            picking ||
            !chosen ||
            Boolean(issue) ||
            Boolean(
              replacement && !valid && (difference <= 0 || selectedMethod),
            )
          }
          onClick={() =>
            !replacement
              ? setPicking(true)
              : difference > 0 && !selectedMethod
                ? setPayment(true)
                : setReview(true)
          }
        >
          {replacement
            ? difference > 0 && !selectedMethod
              ? "Choose payment"
              : "Review exchange"
            : "Choose replacement"}
        </Button>
      </footer>}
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
      {review ? (
        <div
          className="tf-exchange-review"
          data-figma-node={
            held
              ? "2523:11737"
              : selectedMethod === "UPI"
                ? "2523:11628"
                : selectedMethod === "Cash"
                  ? "2523:11854"
                  : selectedMethod === "Bank transfer"
                    ? "2523:11900"
                    : "2523:11585"
          }
        >
          <Sheet
            title="Review exchange"
            onClose={() => setReview(false)}
            initialFocus="container"
            paused={locked}
            closeIcon="return-close"
          >
            <div className="tf-exchange-summary">
              <div>
                <strong>
                  Return ·{" "}
                  {selected
                    .map((line) => {
                      const original = source.lines?.find(
                        (source) => source.id === line.id,
                      )?.snapshot;
                      return original
                        ? `${original.name} ${exchangeVariant(original)}`.trim()
                        : "Original item";
                    })
                    .join(" / ")}
                </strong>
                <b>−{money(value.amount)}</b>
              </div>
              <div>
                <strong>
                  New · {replacement?.name}{" "}
                  {replacement ? exchangeVariant(replacement) : ""}
                </strong>
                <b>{money(total)}</b>
              </div>
              <dl>
                <dt>Returned piece</dt>
                <dd>{held ? "QC hold" : "Saleable"}</dd>
                <dt>
                  {difference > 0 ? "Extra received" : "Price difference"}
                </dt>
                <dd>{money(Math.max(0, difference))}</dd>
              </dl>
              <small>
                {difference > 0
                  ? [methodLabel(selectedMethod), reference]
                      .filter(Boolean)
                      .join(" · ")
                  : "No additional payment"}
              </small>
            </div>
            <Button
              variant="primary"
              loading={state.busy}
              disabled={locked || !valid}
              onClick={() => void state.command("exchange")}
            >
              Confirm exchange
            </Button>
            <small>The original invoice remains unchanged.</small>
          </Sheet>
        </div>
      ) : null}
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
  async function select(item: CatalogueItem, barcode?: string) {
    if (locked || busy || item.stock.here <= 0) return false;
    setBusy(true);
    setPending(null);
    setError("");
    try {
      const line = catalogueLine(item),
        result = await loadSalePieces(line, entity, location, { barcode });
      if (!alive.current) return false;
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
  async function scanValue(code: string) {
    const items = await catalogue.lookup({ code });
    if (items.length !== 1)
      throw Error(
        items.length
          ? "That code matches more than one design. Choose its exact variant."
          : "That label is not available in this selling location.",
      );
    return select(items[0], code);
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
