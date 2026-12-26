"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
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
  close: () => void;
  addMore?: () => void;
  remove: (id: string) => void;
  condition: (id: string, saleable: boolean) => void;
  receiveAt: (id: string) => void;
  settle: (option: string, reference: string) => void;
  setReference: (reference: string) => void;
  confirm: () => void;
};

const methods = [
  ["Cash", "Money returned at the counter"],
  ["UPI", "Money already sent by UPI"],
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

/** 04.02–04.07 and 04.22. The page shows what will be recorded, so it confirms directly. */
export function SoldPieceReturnTask(p: Props) {
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState("Later");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const value = money(p.amount);
  const credit = p.outcome === "Store credit";
  const refund = credit
    ? ["Store credit", p.customer].filter(Boolean).join(" · ")
    : p.paid
      ? "Refund paid · " + displayMethod(p.method)
      : "Refund later";
  const allChosen = p.pieces.every((piece) => piece.condition);
  const held = p.pieces.some((piece) => piece.condition === "Damaged");
  const locationName = p.locations.find(
    (location) => location.id === p.location,
  )?.name;

  function openRefund() {
    setDraft(credit ? "Store credit" : p.paid ? p.method : "Later");
    setChoosing(true);
  }
  function back() {
    if (p.busy) return;
    if (choosing) setChoosing(false);
    else p.close();
  }
  function apply() {
    // A method the merchant already chose keeps its reference.
    p.settle(draft, draft === p.method && p.paid ? p.reference : "");
    setChoosing(false);
  }
  const choice = (
    key: string,
    title: string,
    detail: string,
    disabled = false,
  ) => (
    <button
      key={key}
      type="button"
      className="tf-directory-row"
      aria-pressed={draft === key}
      onClick={() => setDraft(key)}
      disabled={disabled || p.busy}
    >
      <span className="checkout-choice-dot" aria-hidden="true" />
      <RecordIdentity name={title} detail={detail} />
    </button>
  );
  const node = choosing
    ? "2959:29768"
    : !allChosen
      ? "2959:29590"
      : credit
        ? "2959:30726"
        : p.paid
          ? "2959:29866"
          : held
            ? "2959:29703"
            : "2959:29641";
  const disabled = p.busy || !p.valid || !locationName;
  const footer = choosing ? (
    <>
      <Button
        variant="primary"
        onClick={apply}
        disabled={p.busy || (draft === "Store credit" && !p.customer)}
      >
        Done
      </Button>
      <Button onClick={back} disabled={p.busy}>
        Cancel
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
        loading={p.busy}
        disabled={disabled}
        onClick={p.confirm}
      >
        Confirm return
      </Button>
    </>
  );
  return (
    <FullScreenTask
      title={choosing ? "Refund" : "Return goods"}
      context={choosing ? "Return value " + value : p.context}
      node={node}
      className="checkout-native-task sold-return-task"
      onBack={back}
      locked={p.busy}
      footer={footer}
    >
      {choosing ? (
        <>
          {methods.map(([id, detail]) =>
            choice(id, "Refund now · " + displayMethod(id), detail),
          )}
          {choice(
            "Later",
            "Refund later",
            "Record " + value + " owed and pay it later",
          )}
          {choice(
            "Store credit",
            "Store credit",
            p.customer
              ? "Add " + value + " to " + p.customer + "’s account"
              : "Choose the customer on the invoice first",
            !p.customer,
          )}
        </>
      ) : (
        <>
          <h2 className="sold-return-heading">
            Coming back
            {p.addMore && (
              <button type="button" onClick={p.addMore} disabled={p.busy}>
                Add items
              </button>
            )}
          </h2>
          {p.pieces.map((piece) => {
            const detail = [
              piece.name,
              variantLabel(piece.variant),
              "sold " + money(piece.soldAmount),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <Fragment key={piece.id}>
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
                  {["Good to sell", "Not fit to sell"].map((label, i) => {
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
                {piece.condition === "Damaged" && (
                  <p className="checkout-note">
                    <span className="sold-return-qc" aria-hidden="true" /> Kept
                    aside · not for sale
                  </p>
                )}
              </Fragment>
            );
          })}
          {allChosen && (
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
          {fact("Return value", value)}
          <button
            type="button"
            className="tf-directory-row"
            onClick={openRefund}
            disabled={p.busy}
          >
            <RecordIdentity name="Refund" detail={refund} />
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
    </FullScreenTask>
  );
}
