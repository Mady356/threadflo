"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import { useState, type Dispatch, type SetStateAction } from "react";
import { FullScreenTask } from "../FullScreenTask";
import { Button, EditableField, RecordIdentity, Sheet, TaskHeader, money } from "../ui";
import { SoldPieceReturnTask } from "./SoldPieceReturnTask";
import { SoldPiecePicker } from "./SoldPiecePicker";
import { useRouter } from "next/navigation";
import { selectedReturnValue, returnFinancialAllocation } from "@/lib/threadflo/sales-return-value";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import "./minimal-return.css";
type Selection = Record<
  string,
  {
    quantity: number;
    condition: string;
    disposition?: string;
    checked?: boolean;
  }
>;
/** Canonical minimal Return V2. Selection is a draft only; its existing
 * source-invoice command owns stock, credit, actual refunds and replay. */
export function MinimalReturnForm(p: {
  accountReturn?: string | null;
  reason: string;
  setReason: (value: string) => void;
  record: VisitRecord;
  selected: Selection;
  setSelected: Dispatch<SetStateAction<Selection>>;
  locations: { id: string; name: string }[];
  location: string;
  setLocation: (id: string) => void;
  amount: number;
  outcome: string;
  setOutcome: (value: string) => void;
  method: string;
  setMethod: (value: string) => void;
  actualRefund: boolean;
  setActualRefund: (value: boolean) => void;
  refundReference: string;
  setRefundReference: (value: string) => void;
  refundSent: boolean;
  setRefundSent: (value: boolean) => void;
  busy: boolean;
  locked: boolean;
  recoveryBlocked?: boolean;
  canReturn: boolean;
  error: string;
  valueIssue?: string;
  recover: () => void;
  retry: () => void;
  review: boolean;
  setReview: (value: boolean) => void;
  confirm: () => void;
}) {
  const router = useRouter();
  const [payment, setPayment] = useState(false),
    [picking, setPicking] = useState(false),
    [settlement, setSettlement] = useState(false),
    [refundChosen, setRefundChosen] = useState(p.actualRefund || p.locked);
  const selected = Object.entries(p.selected).filter(([, v]) => v.quantity > 0);
  const allocation=returnFinancialAllocation(p.record,selected),settlementAmount=allocation.excess;
  const locked = p.busy || p.locked || !p.canReturn;
  const available = (p.record.lines || []).filter(
    (l) => (!p.accountReturn || !l.snapshot.serviceOnly) && Math.min(l.quantity - l.returned, l.handed - l.returned) > 0,
  );
  const remaining = available.filter((l) => !p.selected[l.id]?.quantity);
  const quantity = selected.reduce((n, [, v]) => n + v.quantity, 0);
  const chosen =
    selected.length > 0 && selected.every(([, v]) => Boolean(v.condition));
  const held = selected.some(([, v]) => v.disposition !== "Back to sale");
  const locationName =
    p.locations.find((l) => l.id === p.location)?.name || "Choose location";
  const paid =
    settlementAmount > 0 && p.outcome === "Refund" && p.actualRefund && p.refundSent;
  const label =
    p.outcome === "Store credit"
      ? "Store credit"
      : p.outcome === "Exchange"
        ? "Exchange"
        : p.actualRefund
          ? p.method
          : "Later";
  const valid =
    quantity > 0 &&
    !p.valueIssue && !allocation.issue &&
    !(p.amount === 0 && p.outcome === "Exchange") &&
    selected.every(([id, v]) => {
      const source = available.find((l) => l.id === id);
      return (
        source &&
        Number.isInteger(v.quantity) &&
        v.quantity <=
          Math.min(
            source.quantity - source.returned,
            source.handed - source.returned,
          ) &&
        v.condition
      );
    }) &&
    (settlementAmount === 0 ||
      !p.actualRefund ||
      p.outcome !== "Refund" ||
      p.refundSent);
  const method = p.method === "Bank transfer" ? "Bank" : p.method;
  const referenceLabel =
    p.method === "Cash"
      ? "Cash receipt"
      : p.method === "UPI"
        ? "UPI reference"
        : "UTR / bank reference";
  const mi = p.method === "Cash" ? 0 : p.method === "UPI" ? 1 : 2;
  const settlementEntry =
    settlementAmount > 0 &&
    p.outcome !== "Exchange" &&
    (!refundChosen || p.outcome === "Store credit");
  const node = !selected.length
    ? "2515:10684"
    : !chosen
      ? "2516:10926"
      : settlementEntry
        ? p.outcome === "Store credit"
          ? held
            ? "2529:12538"
            : "2527:12312"
          : held
            ? "2529:12479"
            : "2527:12260"
        : p.actualRefund
          ? (held
              ? ["2519:11047", "2519:11071", "2519:11095"]
              : ["2519:10975", "2519:10999", "2519:11023"])[mi]
          : held
            ? "2515:10734"
            : "2515:10709";
  const reviewNode =
    p.outcome === "Store credit"
      ? held
        ? "2529:12567"
        : "2527:12338"
      : paid
        ? (held
            ? ["2519:11248", "2519:11291", "2519:11334"]
            : ["2519:11119", "2519:11162", "2519:11205"])[mi]
        : held
          ? "2515:10784"
          : "2515:10759";
  const variant = (line: NonNullable<VisitRecord["lines"]>[number]) =>
    String(
      variantLabel(line.snapshot.variant) ||
        [line.snapshot.pieceColour, line.snapshot.pieceSize]
          .filter(Boolean)
          .join(" / "),
    );
  const description = (line: NonNullable<VisitRecord["lines"]>[number]) =>
    [
      line.snapshot.pieceSerialized ? line.snapshot.stockBarcode : "",
      variant(line),
      line.quantity + " sold",
      money(line.total / line.quantity) + " each",
    ]
      .filter(Boolean)
      .join(" · ");
  const serialized = remaining.length > 0 && remaining.every(line =>
    line.quantity === 1 && line.snapshot.pieceSerialized && line.snapshot.stockId && line.snapshot.stockBarcode);
  function add(...ids: string[]) {
    if (locked) return;
    p.setSelected(old => {
      const updated = { ...old };
      for (const id of ids) if (!old[id]?.quantity && remaining.some(line => line.id === id))
        updated[id] = {quantity:1,condition:"",disposition:"Hold for check",checked:false};
      return updated;
    });
    setPicking(false);
  }
  function choosePayment(option: string) {
    const sent = !["Later", "Store credit"].includes(option);
    p.setOutcome(option === "Store credit" ? "Store credit" : "Refund");
    p.setActualRefund(sent);
    // Deliberately choosing the explicitly labelled "already sent" option is
    // the attestation. Opening this sheet never records or sends money.
    p.setRefundSent(sent);
    if (sent) p.setMethod(option);
    if (!sent || option !== p.method) p.setRefundReference("");
    setPayment(false);
  }
  const [initialPickerClosed, setInitialPickerClosed] = useState(false);
  const [otherOptions, setOtherOptions] = useState(false);
  const [choosingMethod, setChoosingMethod] = useState(false);
  function selectCondition(id: string, saleable: boolean) {
    p.setSelected(old => ({
      ...old, [id]: { ...old[id], condition: saleable ? "Sellable" : "Damaged",
        disposition: saleable ? "Back to sale" : "Hold for check", checked: saleable }
    }));
  }
  const invoiceHref = "/sales?" + new URLSearchParams({ visit: p.record.id, ...(p.accountReturn ? {accountReturn:p.accountReturn} : {context:"return"}) });
  if ((p.accountReturn || p.outcome === "Refund") && serialized && !locked && !p.recoveryBlocked && !p.error && !p.valueIssue && !selected.length && !initialPickerClosed) {
    return <SoldPiecePicker record={p.record} lines={remaining} locked={locked} accountContext={Boolean(p.accountReturn)}
      close={() => router.push(invoiceHref)} add={ids => { add(...ids); setInitialPickerClosed(true); }}/>;
  }
  const onePiece = selected.length === 1 && selected[0][1].quantity === 1 && available.find(line => line.id === selected[0][0]);
  if (p.accountReturn && onePiece && onePiece.quantity === 1 && onePiece.snapshot.pieceSerialized &&
      p.outcome === "Refund" && !p.actualRefund && !otherOptions && !p.error && !p.valueIssue && !allocation.issue &&
      !p.recoveryBlocked && (!p.locked || p.busy) && p.canReturn && settlementAmount > 0 && allocation.balanceReduction === 0) {
    const line = onePiece.snapshot, choice = p.selected[onePiece.id];
    const context = [p.record.invoice_number, p.record.document.document.h.customer_name].filter(Boolean).join(" · ");
    const back = () => {
      if (p.review) p.setReview(false);
      else { p.setSelected({}); setInitialPickerClosed(false); }
    };
    const row = (label: string, value: string) => <div className="tf-review-value"><span>{label}</span><span>{value}</span></div>;
    const locationValid = p.locations.some(l => l.id === p.location);
    return <FullScreenTask title={p.review ? "Review return" : "Return goods"} context={context}
      node={p.review ? "2967:39374" : "2967:39302"} onBack={back} locked={p.busy}
      className="checkout-native-task more-original-return more-account-task"
      footer={<><Button variant="primary" disabled={locked || !valid || !locationValid}
        onClick={p.review ? p.confirm : () => p.setReview(true)}>{p.review ? "Confirm return" : "Review return"}</Button>
        <Button disabled={p.busy} onClick={back}>Back</Button></>}>
      <div className="tf-directory-row">
        <RecordIdentity name={p.review ? line.name : String(line.stockBarcode)} detail={(p.review ? [variant(onePiece), "1 piece"] : [line.name, variant(onePiece)]).filter(Boolean).join(" · ")} />
        <span className="tf-directory-value">{money(p.amount)}</span>
      </div>
      {p.review ? <>
        {row("Condition", choice.condition === "Sellable" ? "Good to sell" : "Not fit to sell")}
        {row("Receive at", locationName)}
        {row("Return value", money(p.amount))}
        {row("Refund payable", money(settlementAmount))}
        <p className="checkout-note">Refund is not yet paid. The invoice is not changed.</p>
      </> : <>
        <h2>Condition</h2>
        {["Good to sell", "Not fit to sell"].map((label, i) => <button type="button" className="tf-directory-row" key={label}
          aria-pressed={choice.condition === (i === 0 ? "Sellable" : "Damaged")} disabled={locked}
          onClick={() => selectCondition(onePiece.id, i === 0)}>
          <span aria-hidden="true" className="checkout-choice-dot" />
          <RecordIdentity name={label} detail={i === 0 ? "Restock as available" : "Unavailable for sale"} />
        </button>)}
        <h2>Receive at</h2>
        <select className="tf-directory-row" aria-label="Receiving location" value={p.location} disabled={locked} onChange={e => p.setLocation(e.target.value)}>
          {!locationValid && <option value="">Choose location</option>}
          {p.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <EditableField label="Reason"><input disabled={locked} value={p.reason} onChange={e => p.setReason(e.target.value)} /></EditableField>
        <button type="button" className="tf-directory-row" disabled={locked} onClick={() => setChoosingMethod(true)}>
          <RecordIdentity name="Settlement" detail={"Refund later · " + method} /><span className="tf-directory-value">{money(settlementAmount)} ›</span>
        </button>
        <details className="sold-piece-search"><summary>Other return options</summary>
          <Button disabled={locked} onClick={() => setOtherOptions(true)}>Change pieces or settlement</Button>
        </details>
        {choosingMethod && <Sheet title="Settlement" onClose={() => setChoosingMethod(false)}>
          {["Cash", "UPI", "Bank transfer"].map(m => <Button key={m} disabled={locked}
            onClick={() => {p.setMethod(m); setChoosingMethod(false);}}>Refund later · {m}</Button>)}
          <Button disabled={locked} onClick={() => {setChoosingMethod(false); setOtherOptions(true);}}>Other settlement options</Button>
        </Sheet>}
      </>}
    </FullScreenTask>;
  }
  const originalPieces = selected.flatMap(([id, choice]) => {
    const source = available.find(line => line.id === id);
    if (!source || choice.quantity !== 1 || source.quantity !== 1 || !source.snapshot.pieceSerialized ||
        typeof source.snapshot.stockBarcode !== "string" || !source.snapshot.stockBarcode || !source.snapshot.stockId) return [];
    return [{id, barcode: source.snapshot.stockBarcode, name: source.snapshot.name, variant: variant(source),
      soldAmount: source.total, amount: allocation.lines[id]?.excess ?? 0, condition: choice.condition}];
  });
  if (!p.accountReturn && p.outcome !== "Exchange" && originalPieces.length && originalPieces.length === selected.length &&
      (!remaining.length || serialized) && p.canReturn && (!p.locked || p.busy) && !p.recoveryBlocked &&
      !p.error && !p.valueIssue && !allocation.issue && allocation.balanceReduction === 0 && settlementAmount > 0) {
    if (picking) return <SoldPiecePicker record={p.record} lines={remaining} locked={locked}
      close={() => setPicking(false)} add={ids => add(...ids)} />;
    return <SoldPieceReturnTask pieces={originalPieces} context={[p.record.invoice_number,
      p.record.document.document.h.customer_name || "Walk-in"].filter(Boolean).join(" · ")}
      customer={p.record.customer_id ? String(p.record.document.document.h.customer_name || "the original customer") : undefined}
      locations={p.locations} location={p.location} amount={settlementAmount} outcome={p.outcome} paid={paid}
      method={p.method} reference={p.refundReference} busy={p.busy} valid={valid}
      close={() => router.push(invoiceHref)} addMore={remaining.length ? () => setPicking(true) : undefined}
      remove={id => {
        p.setSelected(old => { const next = {...old}; delete next[id]; return next; });
        setInitialPickerClosed(false);
      }}
      condition={selectCondition} receiveAt={p.setLocation} setReference={p.setRefundReference}
      settle={(option, reference) => { choosePayment(option); setRefundChosen(option !== "Store credit"); p.setRefundReference(reference); }}
      confirm={p.confirm} />;
  }
  return (
    <section className="tf-minimal-return" data-figma-node={node}>
      <TaskHeader
        title={p.outcome === "Exchange" ? "Exchange item" : "Return goods"}
        context={
          (p.record.invoice_number || "Original invoice") +
          " · " +
          String(p.record.document.document.h.customer_name || "Walk-in")
        }
        disabled={p.busy}
        onBack={() =>
          router.push(invoiceHref)
        }
      />
      <div className="tf-minimal-return-scroll">
        {p.error ? (
          <p className="tf-minimal-return-notice" role="alert">
            {p.error}
          </p>
        ) : null}
        {p.valueIssue ? (
          <p className="tf-minimal-return-notice" role="alert">
            {p.valueIssue}
          </p>
        ) : null}
        {p.locked ? (
          <div className="tf-minimal-return-notice" role="status">
            <p>Check whether the return was saved before making another.</p>
            <Button disabled={p.busy} onClick={p.recover}>
              Check saved return
            </Button>
            <Button disabled={p.busy || p.recoveryBlocked} onClick={p.retry}>
              Retry same return
            </Button>
          </div>
        ) : null}
        {!p.canReturn ? (
          <p role="status">A manager must authorise this return.</p>
        ) : null}
        {quantity > 0 && p.amount === 0 && !p.valueIssue ? (
          <p className="tf-minimal-return-notice" role="status">
            These units have already been credited. Their physical return
            creates no new refund or credit.
          </p>
        ) : null}
        {quantity > 0 && p.amount === 0 && p.outcome === "Exchange" ? (
          <Button disabled={locked} onClick={() => p.setOutcome("Refund")}>
            Record physical return without exchange credit
          </Button>
        ) : null}
        <h2>{selected.length ? "Items being returned" : "Items on invoice"}</h2>
        {!selected.length ? (
          <>
            {available.map((line) => (
              <div className="tf-minimal-return-available" key={line.id}>
                <strong>{line.snapshot.name}</strong>
                <small>{description(line)}</small>
              </div>
            ))}
            {available.length ? (
              <Button
                className="tf-minimal-return-add"
                disabled={locked}
                onClick={() =>
                  remaining.length === 1 && !serialized
                    ? add(remaining[0].id)
                    : setPicking(true)
                }
              >
                + Add to return
              </Button>
            ) : (
              <p className="tf-minimal-return-notice" role="status">
                No handed-over pieces remain eligible for return.
              </p>
            )}
          </>
        ) : (
          <>
            {selected.map(([id, value]) => {
              const source = p.record.lines?.find((l) => l.id === id);
              if (!source) return null;
              return (
                <div
                  className={
                    "tf-minimal-return-selected " +
                    (!value.condition
                      ? "tf-minimal-return-needs-condition"
                      : "")
                  }
                  key={id}
                >
                  <div className="tf-minimal-return-item">
                    <div className="tf-minimal-return-source">
                      <strong>{source.snapshot.name}</strong>
                      <small>{description(source)}</small>
                    </div>
                    <button
                      className="tf-minimal-return-remove"
                      type="button"
                      disabled={locked}
                      onClick={() =>
                        p.setSelected((old) => {
                          const next = { ...old };
                          delete next[id];
                          return next;
                        })
                      }
                    >
                      Remove
                    </button>
                    <label className="tf-minimal-return-quantity">
                      <span>Return</span>
                      <input
                        aria-label={"Return quantity · " + source.snapshot.name}
                        type="number"
                        inputMode="numeric"
                        min="1"
                        step="1"
                        max={Math.min(
                          source.quantity - source.returned,
                          source.handed - source.returned,
                        )}
                        value={value.quantity}
                        disabled={locked}
                        onChange={(event) =>
                          p.setSelected((old) => ({
                            ...old,
                            [id]: {
                              ...value,
                              quantity: Number(event.target.value),
                            },
                          }))
                        }
                      />
                    </label>
                  </div>
                  <div className="tf-minimal-return-condition-section">
                    <h3>Condition</h3>
                    <div
                      className="tf-minimal-return-condition"
                      role="group"
                      aria-label={"Condition · " + source.snapshot.name}
                    >
                      {["Good to sell", "Not fit to sell"].map((condition) => (
                        <button
                          type="button"
                          key={condition}
                          disabled={locked}
                          aria-pressed={
                            condition === "Good to sell"
                              ? value.condition === "Sellable"
                              : value.condition === "Damaged"
                          }
                          onClick={() => selectCondition(id, condition === "Good to sell")}
                        >
                          {condition}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
            {remaining.length ? (
              <Button
                className="tf-minimal-return-add tf-minimal-return-add-more"
                disabled={locked}
                onClick={() =>
                  remaining.length === 1 && !serialized
                    ? add(remaining[0].id)
                    : setPicking(true)
                }
              >
                + Add to return
              </Button>
            ) : null}
            {chosen ? (
              <div className="tf-minimal-return-details">
                <label className="tf-minimal-return-datum tf-minimal-return-location">
                  <span>Location</span>
                  <span className="tf-minimal-return-location-value">
                    {held ? <span>Kept aside · </span> : null}
                    <select
                      aria-label="Receiving location"
                      disabled={locked}
                      value={p.location}
                      onChange={(event) => p.setLocation(event.target.value)}
                    >
                      {!p.locations.some((l) => l.id === p.location) ? (
                        <option value="">Choose location</option>
                      ) : null}
                      {p.locations.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </span>
                </label>
                {allocation.balanceReduction>0?<p className="tf-minimal-return-datum"><span>Invoice balance reduced</span><strong>{money(allocation.balanceReduction)}</strong></p>:null}
                {settlementEntry ? (
                  <>
                    <button
                      type="button"
                      className="tf-minimal-return-datum tf-minimal-return-value"
                      disabled={locked}
                      onClick={() => setSettlement(true)}
                    >
                      <span>Settlement</span>
                      <strong>
                        {p.outcome === "Store credit"
                          ? "Store credit"
                          : "Refund"}{" "}
                        ›
                      </strong>
                    </button>
                    {p.outcome === "Store credit" ? (
                      <div className="tf-minimal-return-credit-details">
                        <p>
                          <span>Credit amount</span>
                          <strong>{money(settlementAmount)}</strong>
                        </p>
                        <p>
                          <span>Customer</span>
                          <strong>
                            {String(
                              p.record.document.document.h.customer_name ||
                                "Original customer",
                            )}
                          </strong>
                        </p>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <>
                    {" "}
                    <button
                      type="button"
                      aria-label="Change return settlement"
                      className="tf-minimal-return-datum tf-minimal-return-value"
                      disabled={
                        locked || p.outcome === "Exchange" || settlementAmount === 0
                      }
                      onClick={() => setSettlement(true)}
                    >
                      <span>
                        {settlementAmount === 0 || p.outcome === "Exchange"
                          ? "Return value"
                          : "Refund"}
                      </span>
                      <strong>{money(settlementAmount)}</strong>
                    </button>
                    <button
                      className="tf-minimal-return-datum tf-minimal-return-payment"
                      type="button"
                      disabled={
                        locked || settlementAmount === 0 || p.outcome === "Exchange"
                      }
                      onClick={() => setPayment(true)}
                    >
                      <span>Payment</span>
                      <strong>
                        {settlementAmount === 0 ? "Not applicable" : label + "  ›"}
                      </strong>
                    </button>
                    {settlementAmount > 0 &&
                    p.actualRefund &&
                    p.outcome === "Refund" ? (
                      <label className="tf-minimal-return-reference">
                        <span>{referenceLabel}</span>
                        <input
                          aria-label="Refund payment reference"
                          placeholder="Optional reference"
                          disabled={locked}
                          value={p.refundReference}
                          maxLength={200}
                          onChange={(event) =>
                            p.setRefundReference(event.target.value)
                          }
                        />
                      </label>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </>
        )}
      </div>
      <footer className="tf-minimal-return-footer">
        <strong>
          {!selected.length
            ? "Select an item to return"
            : !chosen
              ? quantity +
                " " +
                (quantity === 1 ? "piece" : "pieces") +
                " · choose condition"
              : quantity +
                " " +
                (quantity === 1 ? "piece" : "pieces") +
                " · " +
                money(allocation.balanceReduction>0?settlementAmount:p.amount) +
                (settlementAmount===0&&allocation.balanceReduction>0?" · balance reduced":p.outcome === "Store credit"
                  ? " store credit"
                  : p.actualRefund
                    ? " · " + p.method
                    : "")}
        </strong>
        <Button
          variant="primary"
          disabled={
            locked || !valid || !p.locations.some((l) => l.id === p.location)
          }
          onClick={() => p.setReview(true)}
        >
          {p.outcome === "Exchange"
            ? "Choose replacement"
            : p.outcome === "Store credit"
              ? "Review store credit"
              : "Review return"}
        </Button>
      </footer>
      {picking && serialized ? <SoldPiecePicker record={p.record} lines={remaining} locked={locked} accountContext={Boolean(p.accountReturn)} close={()=>setPicking(false)} add={ids=>add(...ids)}/> : picking ? (
        <div className="tf-minimal-return-picker">
          <Sheet
            title="Items on invoice"
            onClose={() => setPicking(false)}
          >
            {remaining.map((l) => (
              <Button key={l.id} disabled={locked} onClick={() => add(l.id)}>
                {l.snapshot.name} ·{" "}
                {Math.min(l.quantity - l.returned, l.handed - l.returned)}{" "}
                eligible
              </Button>
            ))}
          </Sheet>
        </div>
      ) : null}
      {payment ? (
        <div
          className="tf-minimal-return-sheet tf-minimal-return-methods"
          data-figma-node={held ? "2519:10951" : "2519:10927"}
        >
          <Sheet
            title={"Refund " + money(settlementAmount)}
            onClose={() => setPayment(false)}
            initialFocus="container"
          >
            <p className="tf-minimal-return-subtitle">
              Choose how the refund is being handled
            </p>
            <div className="tf-minimal-return-options">
              {[
                {
                  label: "Record for later",
                  method: "Later",
                  detail:
                    "Leave " +
                    money(settlementAmount) +
                    " refundable, record payment separately",
                },
                {
                  label: "Cash",
                  method: "Cash",
                  detail: "Money already returned at counter",
                },
                {
                  label: "UPI",
                  method: "UPI",
                  detail: "Money already sent using UPI",
                },
                {
                  label: "Bank",
                  method: "Bank transfer",
                  detail: "Money already transferred to bank",
                },
              ].map((choice) => (
                <button
                  type="button"
                  key={choice.method}
                  disabled={locked}
                  onClick={() => choosePayment(choice.method)}
                >
                  <strong>{choice.label}</strong>
                  <small>{choice.detail}</small>
                  <span aria-hidden="true">›</span>
                </button>
              ))}
            </div>
            <p className="tf-minimal-return-sheet-caption">
              Only record as paid after the money has actually been sent.
            </p>
          </Sheet>
        </div>
      ) : null}
      {settlement ? (
        <div
          className="tf-minimal-return-sheet tf-minimal-return-settlement"
          data-figma-node={held ? "2529:12502" : "2527:12286"}
        >
          <Sheet
            title="How should we settle this?"
            onClose={() => setSettlement(false)}
            initialFocus="container"
          >
            <div className="tf-minimal-return-options">
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  choosePayment("Later");
                  setRefundChosen(true);
                  setSettlement(false);
                }}
              >
                <strong>Refund</strong>
                <small>Pay now or record for later</small>
              </button>
              <button
                type="button"
                disabled={locked || !p.record.customer_id}
                onClick={() => {
                  choosePayment("Store credit");
                  setSettlement(false);
                }}
              >
                <strong>Store credit</strong>
                <small>
                  {p.record.customer_id
                    ? "Keep " +
                      money(settlementAmount) +
                      " on " +
                      String(
                        p.record.document.document.h.customer_name ||
                          "the customer",
                      ) +
                      "'s account"
                    : "Identify the original customer first"}
                </small>
              </button>
            </div>
            <p className="tf-minimal-return-sheet-caption">
              Credited to the customer on this invoice.
            </p>
          </Sheet>
        </div>
      ) : null}
      {p.review ? (
        <div
          className={
            "tf-minimal-return-sheet tf-minimal-return-review" +
            (allocation.balanceReduction>0?" tf-minimal-return-review-allocated":"")+
            (paid || p.outcome === "Store credit"
              ? " tf-minimal-return-review-settled"
              : "")
          }
          data-figma-node={reviewNode}
        >
          <Sheet
            title="Review return"
            paused={p.busy}
            onClose={() => p.setReview(false)}
            initialFocus="container"
          >
            <div className="tf-minimal-return-review-cards">
              {selected.map(([id, value]) => {
                const source = p.record.lines?.find((l) => l.id === id);
                if (!source) return null;
                const valueNow = selectedReturnValue(p.record, [[id, value]]);
                return (
                  <div className="tf-minimal-return-review-card" key={id}>
                    <div className="tf-minimal-return-review-item">
                      <strong>
                        {[source.snapshot.name, variant(source)]
                          .filter(Boolean)
                          .join(" · ")}
                      </strong>
                      <b>{money(valueNow.amount)}</b>
                      <small>
                        {value.quantity}{" "}
                        {value.quantity === 1 ? "piece" : "pieces"}
                      </small>
                    </div>
                    <div className="tf-minimal-return-review-datum">
                      <span>Condition</span>
                      <strong>
                        {value.disposition === "Back to sale"
                          ? "Good to sell"
                          : "Not fit to sell"}
                      </strong>
                    </div>
                    <div className="tf-minimal-return-review-datum">
                      <span>Location</span>
                      <strong>
                        {value.disposition === "Back to sale"
                          ? locationName
                          : p.outcome === "Store credit"
                            ? "Kept aside · not for sale"
                            : "Kept aside · " + locationName}
                      </strong>
                    </div>
                    {allocation.balanceReduction>0?<div className="tf-minimal-return-review-datum tf-minimal-return-review-total">
                      <span>Invoice balance reduced</span><strong>{money(allocation.lines[id]?.balanceReduction||0)}</strong>
                    </div>:null}
                    <div className="tf-minimal-return-review-datum tf-minimal-return-review-total">
                      <span>
                        {p.amount === 0
                          ? "Return value"
                          : paid
                            ? "Refund paid · " + method
                            : p.outcome === "Store credit"
                              ? "Store credit"
                              : "Refund due"}
                      </span>
                      <strong>{money(allocation.lines[id]?.excess??valueNow.amount)}</strong>
                    </div>
                  </div>
                );
              })}
            </div>
            <Button
              variant="primary"
              loading={p.busy}
              disabled={locked || !valid}
              onClick={p.confirm}
            >
              {settlementAmount===0?"Confirm return":paid
                ? "Confirm return"
                : p.outcome === "Store credit"
                  ? "Confirm return"
                  : "Confirm return"}
            </Button>
            <p className="tf-minimal-return-sheet-caption">
              {settlementAmount === 0
                ? allocation.balanceReduction>0?"Return reduces the unpaid invoice balance. No new refund or credit.":"Physical return only. No new refund or credit."
                : p.outcome === "Store credit"
                  ? "For " +
                    String(
                      p.record.document.document.h.customer_name ||
                        "the original customer",
                    ) +
                    " · no cash refund"
                  : paid
                    ? [method, p.refundReference.trim(), "already sent"]
                        .filter(Boolean)
                        .join(" · ")
                    : "Refund can be paid later."}
            </p>
          </Sheet>
        </div>
      ) : null}
    </section>
  );
}
