"use client";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { RecoveryStock } from "@/lib/threadflo/sales-checkout-stock-recovery";
import { checkoutRecoveryTarget } from "@/lib/threadflo/sales-checkout-stock-recovery";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import {
  classificationIssue,
  validTaxDate,
  type TaxProfile,
} from "@/lib/tax/classification";
import { gstinState, validState } from "@/lib/tax/gst";
import { Button, TaskHeader } from "../ui";

/** C32: valid-tax standalone conflict, using T22's same strictly scoped source.
 * No duplicate stock loader, inferred availability or invented tax error. */
export function SalesCheckoutException({
  visit,
  rows,
  location,
  loading,
  failure,
  busy,
  error,
  retentionFailure = "",
  back,
  edit,
  changeLocation,
  keepDraft,
  retry,
}: {
  visit: SalesVisit;
  rows: RecoveryStock[];
  location: string;
  loading: boolean;
  failure: string;
  busy: boolean;
  error: string;
  retentionFailure?: string;
  back: () => void;
  edit: () => void;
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
      target?.line.variant ||
      [target?.line.requestedColour, target?.line.requestedSize]
        .filter(Boolean)
        .join(" / ");
  const quantity = (value: number) =>
    quantityUnit(target?.line.unit || "pcs") === "pcs"
      ? `${value} ${value === 1 ? "piece" : "pieces"}`
      : `${value} ${target?.line.unit || "units"}`;
  return (
    <section
      className="sales-v2-task sales-v2-checkout-exception"
      aria-label="Checkout needs review"
      data-figma-node="2455:8246"
    >
      <TaskHeader
        title="Checkout needs review"
        onBack={back}
        backIcon="invoice"
        disabled={busy}
      />
      <div className="sales-v2-exception-scroll">
        <header>
          <strong>
            {[target?.line.name, location].filter(Boolean).join(" · ")}
          </strong>
          <small>Inventory conflict</small>
        </header>
        <div className="sales-v2-exception-row">
          <strong>Requested sale</strong>
          <small>
            {target
              ? `${quantity(target.requested)}${variant ? ` · ${variant}` : ""}`
              : "Review each original cart line"}
          </small>
          <span>Before issue</span>
        </div>
        <div className="sales-v2-exception-row">
          <strong>Available here now</strong>
          <small>
            {loading
              ? "Checking current stock…"
              : failure || !here
                ? "Availability not confirmed"
                : `${here.more ? "At least " : ""}${quantity(here.quantity)} · ${location}`}
          </small>
          <span>
            {!loading && !failure && here && !here.more && target
              ? `${Math.max(0, target.requested - here.quantity)} short`
              : "Recheck exact stock before issue"}
          </span>
        </div>
        <button
          type="button"
          className="sales-v2-exception-other"
          onClick={changeLocation}
          disabled={busy}
        >
          <small>Other godown</small>
          <strong>
            {!loading && !failure && other
              ? `${other.more ? "At least " : ""}${quantity(other.quantity)} · ${other.place.name} · select ›`
              : "Choose another authorised godown ›"}
          </strong>
        </button>
        <aside>
          <strong>No hidden reservation</strong>
          <small>
            Reduce quantity or deliberately change the invoice source godown.
            Recheck exact stock on confirmation.
          </small>
        </aside>
        {failure ? (
          <div role="alert">
            <p>{failure}</p>
            <Button disabled={loading || busy} onClick={retry}>
              Retry availability
            </Button>
          </div>
        ) : null}
        {retentionFailure ? <p role="alert">{retentionFailure}</p> : null}
      </div>
      <footer>
        <Button variant="primary" disabled={busy} onClick={edit}>
          Change quantity / godown
        </Button>
        <Button disabled={busy} onClick={keepDraft}>
          Keep draft
        </Button>
      </footer>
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
  keepDraft,
  retentionFailure = "",
}: {
  visit: SalesVisit;
  busy: boolean;
  back: () => void;
  edit: () => void;
  keepDraft: () => void;
  retentionFailure?: string;
}) {
  const doc = visit.document,
    h = doc.h;
  const classified =
    doc.lines.length > 0 &&
    doc.lines.every((line) => {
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
    });
  const placeRecorded = Boolean(
    gstinState(String(h.seller_gstin || "")) &&
      ((h.supply_mode === "pickup" &&
        !doc.lines.some((line) => line.handover === "Deliver")) ||
        (h.supply_mode === "delivery" &&
          validState(String(h.supply_state || "")))),
  );
  return (
    <section
      className="sales-v2-task sales-v2-checkout-exception"
      aria-label="Invoice needs details"
      data-figma-node="2455:8280"
    >
      <TaskHeader
        title="Invoice needs details"
        onBack={back}
        backIcon="invoice"
        disabled={busy}
      />
      <div className="sales-v2-exception-scroll">
        <header>
          <strong>Pending validation · no invoice issued</strong>
          <small>Tax data missing</small>
        </header>
        <div className="sales-v2-exception-row">
          <strong>Item Master tax field</strong>
          <small>
            {classified
              ? "Reviewed HSN or SAC recorded"
              : "HSN or SAC not verified"}
          </small>
          <span>
            {classified ? "Retained — no default applied" : "Needs correction"}
          </span>
        </div>
        <div className="sales-v2-exception-row">
          <strong>Place of supply</strong>
          <small>
            {placeRecorded
              ? "Recorded — validation still required"
              : "Customer / seller state ambiguous"}
          </small>
          <span>Needs review</span>
        </div>
        <div className="sales-v2-exception-row">
          <strong>Invoice document type</strong>
          <small>Determine for actual transaction</small>
          <span>Not assumed</span>
        </div>
        <aside>
          <strong>Do not invent a GST rate</strong>
          <small>
            Hold as a draft until business, item tax code and applicable
            statutory fields are resolved.
          </small>
        </aside>
        {retentionFailure ? <p role="alert">{retentionFailure}</p> : null}
      </div>
      <footer>
        <Button variant="primary" disabled={busy} onClick={edit}>
          Review item tax details
        </Button>
        <Button disabled={busy} onClick={keepDraft}>
          Keep as draft
        </Button>
      </footer>
    </section>
  );
}
