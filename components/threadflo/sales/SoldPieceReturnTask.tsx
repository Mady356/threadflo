"use client";
import { Fragment, useState } from "react";
import { FullScreenTask } from "../FullScreenTask";
import { Button, EditableField, RecordIdentity, money } from "../ui";

type Piece = {
  id: string;
  barcode: string;
  name: string;
  variant: string;
  amount: number;
  soldAmount: number;
  condition: string;
};

type Props = {
  context: string;
  customer?: string;
  pieces: Piece[];
  locations: { id: string; name: string }[];
  location: string;
  amount: number;
  outcome: string;
  paid: boolean;
  method: string;
  reference: string;
  busy: boolean;
  valid: boolean;
  review: boolean;
  close: () => void;
  addMore?: () => void;
  remove: (id: string) => void;
  condition: (id: string, saleable: boolean) => void;
  receiveAt: (id: string) => void;
  settle: (option: string, reference: string) => void;
  setReference: (reference: string) => void;
  setReview: (value: boolean) => void;
  confirm: () => void;
};

const methods = [
  ["Cash", "Money returned at the counter"],
  ["UPI", "Money already sent via UPI"],
  ["Bank transfer", "Money already transferred"],
] as const;
const displayMethod = (method: string) =>
  method === "Bank transfer" ? "Bank" : method;
const referenceLabel = (method: string) =>
  method === "Cash"
    ? "Cash receipt"
    : method === "UPI"
      ? "UPI reference"
      : "UTR / bank reference";
const fact = (label: string, value: string) => (
  <div className="tf-review-value">
    <span>{label}</span>
    <span>{value}</span>
  </div>
);

export function SoldPieceReturnTask(p: Props) {
  const [stage, setStage] = useState<"items" | "settlement" | "payment">(
    "items",
  );
  const [draft, setDraft] = useState("Later");
  const [method, setMethod] = useState(p.method);
  const [reference, setReference] = useState(p.reference);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const value = money(p.amount);
  const credit = p.outcome === "Store credit";
  const settlement = credit
    ? ["Store credit", p.customer].filter(Boolean).join(" · ")
    : p.paid
      ? "Refund paid · " + displayMethod(p.method)
      : "Refund later";
  const allChosen = p.pieces.every((piece) => piece.condition);
  const held = p.pieces.some((piece) => piece.condition === "Damaged");
  const locationName = p.locations.find(
    (location) => location.id === p.location,
  )?.name;
  const amountRow = credit
    ? "Store credit for " + (p.customer || "the original customer")
    : p.paid
      ? "Refund paid · " + displayMethod(p.method)
      : "Refund due";

  function openSettlement() {
    setDraft(credit ? "Store credit" : p.paid ? "Now" : "Later");
    setMethod(p.method);
    setReference(p.reference);
    setStage("settlement");
  }
  function back() {
    if (p.busy) return;
    if (stage === "payment") setStage("settlement");
    else if (stage === "settlement") setStage("items");
    else if (p.review) p.setReview(false);
    else p.close();
  }
  function apply() {
    if (draft === "Now" && stage === "settlement") {
      setStage("payment");
      return;
    }
    p.settle(
      draft === "Now" ? method : draft,
      draft === "Now" ? reference : "",
    );
    setStage("items");
  }
  const choice = (
    key: string,
    title: string,
    detail: string,
    pressed: boolean,
    choose: () => void,
    disabled = false,
  ) => (
    <button
      key={key}
      type="button"
      className="tf-directory-row"
      aria-pressed={pressed}
      onClick={choose}
      disabled={disabled || p.busy}
    >
      <span className="checkout-choice-dot" aria-hidden="true" />
      <RecordIdentity name={title} detail={detail} />
    </button>
  );
  const node =
    stage === "settlement"
      ? "2959:29768"
      : stage === "payment"
        ? "2959:29815"
        : p.review
          ? credit
            ? "2959:30788"
            : p.paid
              ? "2959:30040"
              : held
                ? "2959:29984"
                : "2959:29931"
          : !allChosen
            ? "2959:29590"
            : credit
              ? "2959:30726"
              : p.paid
                ? "2959:29866"
                : held
                  ? "2959:29703"
                  : "2959:29641";
  const title =
    stage === "settlement"
      ? "Settlement"
      : stage === "payment"
        ? "Refund payment"
        : p.review
          ? "Review return"
          : "Return goods";
  const disabled = p.busy || !p.valid || !locationName;
  const footer =
    stage !== "items" ? (
      <>
        <Button
          variant="primary"
          onClick={apply}
          disabled={p.busy || (draft === "Store credit" && !p.customer)}
        >
          {stage === "payment" ? "Use payment" : "Use settlement"}
        </Button>
        <Button onClick={back} disabled={p.busy}>
          Cancel
        </Button>
      </>
    ) : p.review ? (
      <>
        <Button
          variant="primary"
          loading={p.busy}
          disabled={disabled}
          onClick={p.confirm}
        >
          {credit ? "Confirm return + credit" : "Confirm return"}
        </Button>
        <Button onClick={back} disabled={p.busy}>
          Back to return
        </Button>
      </>
    ) : (
      <>
        <span className="sold-return-total">
          {credit
            ? "Store credit"
            : p.pieces.length + (p.pieces.length === 1 ? " pc" : " pcs")}{" "}
          · {value}
        </span>
        <Button
          variant="primary"
          disabled={disabled}
          onClick={() => p.setReview(true)}
        >
          Review return
        </Button>
      </>
    );
  return (
    <FullScreenTask
      title={title}
      context={
        stage === "settlement"
          ? "Return value " + value
          : stage === "payment"
            ? value
            : p.context
      }
      node={node}
      className="checkout-native-task sold-return-task"
      onBack={back}
      locked={p.busy}
      footer={footer}
    >
      {stage === "settlement" ? (
        <>
          {choice(
            "Later",
            "Refund later",
            "Record " + value + " refundable; pay separately",
            draft === "Later",
            () => setDraft("Later"),
          )}
          {choice(
            "Now",
            "Refund now",
            "Money has already been returned",
            draft === "Now",
            () => setDraft("Now"),
          )}
          {choice(
            "Store credit",
            "Store credit",
            p.customer
              ? "Add " + value + " to " + p.customer + "’s account"
              : "Identify the original customer first",
            draft === "Store credit",
            () => setDraft("Store credit"),
            !p.customer,
          )}
        </>
      ) : stage === "payment" ? (
        <>
          {methods.map(([id, detail]) =>
            choice(id, displayMethod(id), detail, method === id, () => {
              if (method !== id) setReference("");
              setMethod(id);
            }),
          )}
          <EditableField label={referenceLabel(method)}>
            <input
              maxLength={200}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </EditableField>
          <p className="checkout-note">
            Record as paid only when funds have actually been sent.
          </p>
        </>
      ) : (
        <>
          <h2 className="sold-return-heading">
            {p.review
              ? p.pieces.length === 1
                ? "Returned piece"
                : "Returned pieces"
              : "Items being returned"}
            {!p.review && p.addMore && (
              <button type="button" onClick={p.addMore} disabled={p.busy}>
                Add items
              </button>
            )}
          </h2>
          {p.pieces.map((piece) => {
            const detail = [
              piece.name,
              piece.variant,
              !p.review && "sold " + money(piece.soldAmount),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <Fragment key={piece.id}>
                {p.review ? (
                  <>
                    <div className="tf-directory-row">
                      <RecordIdentity name={piece.barcode} detail={detail} />
                      <span className="tf-directory-value">
                        {money(piece.amount)}
                      </span>
                    </div>
                    {fact(
                      "Condition",
                      piece.condition === "Sellable"
                        ? "Saleable"
                        : "Not saleable",
                    )}
                    {fact("Receive at", locationName || "Choose location")}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="tf-directory-row"
                      aria-expanded={expanded[piece.id] ?? true}
                      disabled={p.busy}
                      onClick={() =>
                        setExpanded((old) => ({
                          ...old,
                          [piece.id]: !(old[piece.id] ?? true),
                        }))
                      }
                    >
                      <RecordIdentity name={piece.barcode} detail={detail} />
                      <span className="tf-directory-value">1 pc</span>
                      <span aria-hidden="true">›</span>
                    </button>
                    {(expanded[piece.id] ?? true) && (
                      <button
                        type="button"
                        className="sold-return-remove"
                        onClick={() => p.remove(piece.id)}
                        disabled={p.busy}
                      >
                        Remove piece
                      </button>
                    )}
                    <h2>Condition</h2>
                    <div
                      className="sold-return-condition"
                      role="group"
                      aria-label={"Condition for " + piece.barcode}
                    >
                      {["Saleable", "Not saleable"].map((label, i) => {
                        const selected =
                          piece.condition === (i ? "Damaged" : "Sellable");
                        return (
                          <Button
                            key={label}
                            variant={selected ? "primary" : "secondary"}
                            aria-pressed={selected}
                            disabled={p.busy}
                            onClick={() => p.condition(piece.id, !i)}
                          >
                            {label}
                          </Button>
                        );
                      })}
                    </div>
                  </>
                )}
                {piece.condition === "Damaged" && (
                  <p className="checkout-note">
                    <span className="sold-return-qc" aria-hidden="true" /> QC
                    hold · unavailable for sale
                  </p>
                )}
              </Fragment>
            );
          })}
          {!p.review && allChosen && (
            <>
              <h2>Receive at</h2>
              <select
                className="tf-directory-row"
                aria-label="Receiving location"
                disabled={p.busy}
                value={p.location}
                onChange={(event) => p.receiveAt(event.target.value)}
              >
                {!locationName && <option value="">Choose location</option>}
                {p.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {p.review && <h2>Settlement</h2>}
          {fact("Return value", value)}
          {p.review ? (
            <>
              {fact(amountRow, value)}

              <p className="checkout-note">
                Original invoice stays issued. Stock and settlement are recorded
                as linked events.
              </p>
            </>
          ) : (
            <>
              <button
                type="button"
                className="tf-directory-row"
                onClick={openSettlement}
                disabled={p.busy}
              >
                <RecordIdentity name="Settlement" detail={settlement} />
                <span aria-hidden="true">›</span>
              </button>
              {p.paid && (
                <EditableField label={referenceLabel(p.method)}>
                  <input
                    maxLength={200}
                    value={p.reference}
                    onChange={(event) => p.setReference(event.target.value)}
                  />
                </EditableField>
              )}
            </>
          )}
        </>
      )}
    </FullScreenTask>
  );
}
