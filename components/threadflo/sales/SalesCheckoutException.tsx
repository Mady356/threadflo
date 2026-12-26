"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { RecoveryStock } from "@/lib/threadflo/sales-checkout-stock-recovery";
import { checkoutRecoveryTarget } from "@/lib/threadflo/sales-checkout-stock-recovery";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import {
  classificationIssue,
  validTaxDate,
  type TaxProfile,
} from "@/lib/tax/classification";
import { saleSupplyState, saleTax } from "@/lib/tax/sales";
import { gstStates } from "@/lib/tax/states";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import { PrimaryActionBar } from "../foundation";
import { Button, TaskHeader, money, RecordIdentity } from "../ui";

/** C32: valid-tax standalone conflict, using T22's same strictly scoped source.
 * No duplicate stock loader, inferred availability or invented tax error. */
export function SalesCheckoutException({
  visit,
  rows,
  availableOriginal,
  location,
  loading,
  failure,
  busy,
  error,
  retentionFailure = "",
  back,
  edit,
  available,
  cart,
  changeLocation,
  keepDraft,
  retry,
}: {
  visit: SalesVisit;
  rows: RecoveryStock[];
  availableOriginal: number;
  location: string;
  loading: boolean;
  failure: string;
  busy: boolean;
  error: string;
  retentionFailure?: string;
  back: () => void;
  edit: () => void;
  available: () => void;
  cart: () => void;
  changeLocation: () => void;
  keepDraft: () => void;
  retry: () => void;
}) {
  const target = checkoutRecoveryTarget(visit, error),
    here = rows.find((row) => row.place.id === visit.document.h.godown),
    other = rows.find(
      (row) => row.place.id !== visit.document.h.godown && row.quantity > 0,
    ),
    variant =
      variantLabel(target?.line.variant) ||
      [
        target?.line.pieceColour || target?.line.requestedColour,
        target?.line.pieceSize || target?.line.requestedSize,
      ]
        .filter(Boolean)
        .join(" / ");
  const quantity = (value: number) =>
    quantityUnit(target?.line.unit || "pcs") === "pcs"
      ? `${value} ${value === 1 ? "piece" : "pieces"}`
      : `${value} ${target?.line.unit || "units"}`;
  const net = saleTax(visit.document).snapshot?.totals.payable;
  const count = visit.document.lines.reduce(
    (sum, line) => sum + Number(line.qty),
    0,
  );
  const context = [
    visit.document.lines.every((line) => quantityUnit(line.unit) === "pcs")
      ? quantity(count)
      : undefined,
    net == null ? undefined : money(net / 100),
  ]
    .filter(Boolean)
    .join(" · ");
  const known = !loading && !failure && here && target;
  const availability = loading
    ? "Checking current stock…"
    : !known
      ? "Availability not confirmed"
      : availableOriginal +
        " of " +
        target.requested +
        " available at " +
        location;
  return (
    <section
      className="sales-v2-task checkout-exception-task"
      aria-label="Checkout needs review"
      data-figma-node="2956:29088"
    >
      <TaskHeader
        title="Checkout"
        context={context}
        onBack={back}
        backIcon="invoice"
        disabled={busy}
      />
      <div className="sales-v2-exception-scroll">
        <p className="invoice-register-status" data-attention>
          Stock changed before the invoice was issued
        </p>
        <div className="tf-directory-row checkout-stock-affected">
          <RecordIdentity
            name={target?.line.name || "Review original selection"}
            detail={[variant, availability].filter(Boolean).join(" · ")}
          />
          {known && (
            <span className="tf-directory-value">
              {availableOriginal}{" "}
              {quantityUnit(target.line.unit || "pcs") === "pcs" &&
              availableOriginal === 1
                ? "pc"
                : target.line.unit || "pcs"}
            </span>
          )}
        </div>
        <p>
          The invoice has not been issued. Choose available pieces or edit the
          cart.
        </p>
        {failure && (
          <div role="alert">
            <p>{failure}</p>
            <Button disabled={busy || loading} onClick={retry}>
              Retry availability
            </Button>
          </div>
        )}
        <details>
          <summary>Stock and draft options</summary>
          <p>Stock is checked again before issue.</p>
          {known && (
            <p>
              {Math.max(0, target.requested - availableOriginal)} short ·{" "}
              {here.more ? "At least " : ""}
              {quantity(here.quantity)} at {location}
            </p>
          )}
          <Button disabled={busy} onClick={changeLocation}>
            Other godown
            {!loading && !failure && other
              ? " · " +
                other.place.name +
                " · " +
                (other.more ? "At least " : "") +
                quantity(other.quantity)
              : ""}
          </Button>
          <Button disabled={busy} onClick={edit}>
            Change quantity / godown
          </Button>
          <Button disabled={busy} onClick={keepDraft}>
            Keep draft
          </Button>
        </details>
        {retentionFailure && <p role="alert">{retentionFailure}</p>}
      </div>
      <PrimaryActionBar flow>
        <Button
          variant="primary"
          disabled={busy || loading || Boolean(failure)}
          onClick={available}
        >
          Choose available pieces
        </Button>
        <Button disabled={busy} onClick={cart}>
          Back to cart
        </Button>
      </PrimaryActionBar>
    </section>
  );
}

/** C33 is the initial missing-details summary. Actual known source fields are
 * not relabelled as missing simply to reproduce a sample transaction. */
export function SalesCheckoutTaxException({
  visit,
  busy,
  back,
  edit,
  tax,
  valid,
  review,
  keepDraft,
  retentionFailure = "",
}: {
  visit: SalesVisit;
  busy: boolean;
  back: () => void;
  edit: () => void;
  tax: () => void;
  valid: boolean;
  review: () => void;
  keepDraft: () => void;
  retentionFailure?: string;
}) {
  const doc = visit.document,
    h = doc.h;
  const classified = (line: (typeof doc.lines)[number]) => {
    try {
      const profile = JSON.parse(
        String(line.tax_profile || "null"),
      ) as TaxProfile | null;
      return Boolean(
        profile &&
        profile.status === "approved" &&
        validTaxDate(String(h.date || "")) &&
        validTaxDate(profile.effectiveFrom) &&
        profile.effectiveFrom <= String(h.date) &&
        !classificationIssue(profile),
      );
    } catch {
      return false;
    }
  };
  const place = saleSupplyState(doc);
  const issues = saleTax(doc).issues;
  return (
    <section
      className="sales-v2-task checkout-exception-task"
      aria-label="Invoice needs details"
      data-figma-node="2956:29118"
    >
      <TaskHeader
        title="Tax details"
        context="Invoice not issued"
        onBack={back}
        backIcon="invoice"
        disabled={busy}
      />
      <div className="sales-v2-exception-scroll">
        <p className="invoice-register-status" data-attention={!valid || undefined}>
          {valid ? "Tax details verified" : "Tax details need attention"}
        </p>
        {groupCartLines(doc.lines).map((group) => (
          <button
            key={group[0].id}
            className="tf-directory-row"
            disabled={busy}
            onClick={tax}
          >
            <RecordIdentity
              name={group[0].name || group[0].code || "Item"}
              detail={
                group.every(classified)
                  ? "Reviewed HSN or SAC recorded"
                  : "HSN or GST information missing"
              }
            />
            <span aria-hidden="true">›</span>
          </button>
        ))}
        <button className="checkout-supply-field" disabled={busy} onClick={tax}>
          <small>Place of supply</small>
          <span>{gstStates[place] || "Needs review"}</span>
        </button>
        <p>Fill in what is missing before issuing the invoice.</p>
        <details>
          <summary>Tax and draft options</summary>
          {issues.map((issue, index) => (
            <p key={index}>{issue}</p>
          ))}
          <Button disabled={busy} onClick={edit}>
            Review item tax details
          </Button>
          <Button disabled={busy} onClick={keepDraft}>
            Keep as draft
          </Button>
        </details>
        {retentionFailure && <p role="alert">{retentionFailure}</p>}
      </div>
      <PrimaryActionBar flow>
        <Button variant="primary" disabled={busy || !valid} onClick={review}>
          Save and continue
        </Button>
        <Button disabled={busy} onClick={back}>
          Back to checkout
        </Button>
      </PrimaryActionBar>
    </section>
  );
}
