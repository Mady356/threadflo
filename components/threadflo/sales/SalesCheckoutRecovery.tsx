"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import { useEffect, useRef, useState } from "react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { saleTax } from "@/lib/tax/sales";
import { TaskHeader, Button } from "../ui";
import {
  checkoutRecoveryBasis,
  checkoutRecoveryTarget,
  readCheckoutRecoveryStock,
  retainedCheckoutChoice,
  type RecoveryStock,
  type RecoveryChoice,
  type RecoveryPlace,
} from "@/lib/threadflo/sales-checkout-stock-recovery";
import "./checkout-recovery.css";
import {
  SalesCheckoutException,
  SalesCheckoutTaxException,
} from "./SalesCheckoutException";

/** T22–24/34: draft-only recovery. Selection is an explicit retained subset,
 * never replacement stock, a tender adjustment, tax guess or a new command. */
export function SalesCheckoutRecovery({
  kind,
  visit,
  locations,
  location,
  busy,
  error,
  back,
  cart,
  tax,
  changeLocation,
  choosePiece,
  continueStock,
  reviewTax,
  keepDraft,
}: {
  kind: "stock" | "tax";
  visit: SalesVisit;
  locations: RecoveryPlace[];
  location: string;
  busy: boolean;
  error: string;
  back: () => void;
  cart: () => void;
  tax: () => void;
  changeLocation: () => void;
  choosePiece: (id: string) => void;
  continueStock: (
    basis: string,
    group: string[],
    choices: RecoveryChoice[],
  ) => boolean;
  reviewTax: () => void;
  keepDraft: () => void | Promise<boolean>;
}) {
  const [page, setPage] = useState<
      "stock" | "available" | "tax" | "tax-review"
    >(kind),
    [rows, setRows] = useState<RecoveryStock[]>([]),
    [loading, setLoading] = useState(kind === "stock"),
    [failure, setFailure] = useState(""),
    [attempt, setAttempt] = useState(0),
    [selected, setSelected] = useState(true),
    [checking, setChecking] = useState(false);
  const [expandedStock, setExpandedStock] = useState(false);
  const [expandedTax, setExpandedTax] = useState(false);
  const [retentionFailure, setRetentionFailure] = useState("");
  const [retaining, setRetaining] = useState(false);
  const retainingRequest = useRef(false);
  async function retainDraft() {
    if (retainingRequest.current) return;
    retainingRequest.current = true;
    setRetaining(true);
    setRetentionFailure("");
    try {
      if ((await keepDraft()) === false && mounted.current)
        setRetentionFailure(
          "This draft could not be retained. Keep this screen open and retry.",
        );
    } finally {
      retainingRequest.current = false;
      if (mounted.current) setRetaining(false);
    }
  }
  const basis = checkoutRecoveryBasis(visit),
    latest = useRef(basis),
    latestVisit = useRef(visit),
    pending = useRef(false),
    pendingRequest = useRef<AbortController | null>(null),
    mounted = useRef(true),
    target = checkoutRecoveryTarget(visit, error),
    placeKey = JSON.stringify(locations),
    taxState = saleTax(visit.document),
    taxValid = Boolean(taxState.snapshot && !taxState.issues.length);
  latest.current = basis;
  latestVisit.current = visit;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingRequest.current?.abort();
    };
  }, []);
  useEffect(() => setPage(kind), [kind]);
  useEffect(() => {
    if (kind !== "stock") return;
    const controller = new AbortController();
    setRows([]);
    setLoading(true);
    setFailure("");
    setSelected(true);
    void readCheckoutRecoveryStock(
      latestVisit.current,
      error,
      JSON.parse(placeKey),
      {
        signal: controller.signal,
      },
    )
      .then((next) => {
        if (!controller.signal.aborted && latest.current === basis)
          setRows(next);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setFailure(
            reason instanceof Error
              ? reason.message
              : "Current stock unavailable. Nothing changed.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [kind, basis, placeKey, error, attempt]);
  const here = rows.find((row) => row.place.id === visit.document.h.godown),
    other = rows.find(
      (row) => row.place.id !== visit.document.h.godown && row.quantity > 0,
    ),
    choices = here ? retainedCheckoutChoice(visit, error, here) : [],
    quantity = choices.reduce((sum, choice) => sum + choice.quantity, 0),
    variant = String(
      variantLabel(target?.line.variant) ||
        [
          target?.line.requestedColour || target?.line.pieceColour,
          target?.line.requestedSize || target?.line.pieceSize,
        ]
          .filter(Boolean)
          .join(" / "),
    );
  async function continueOriginal() {
    if (pending.current || busy || !selected || !quantity || loading || failure)
      return;
    pending.current = true;
    setChecking(true);
    setFailure("");
    const original = basis;
    const controller = new AbortController();
    pendingRequest.current = controller;
    try {
      const fresh = await readCheckoutRecoveryStock(visit, error, locations, {
          sourceOnly: true,
          signal: controller.signal,
        }),
        source = fresh.find((row) => row.place.id === visit.document.h.godown);
      if (controller.signal.aborted || !mounted.current) return;
      if (latest.current !== original)
        throw Error(
          "The draft changed during the stock check. Review the current selection again.",
        );
      const confirmed = source
        ? retainedCheckoutChoice(visit, error, source)
        : [];
      if (JSON.stringify(confirmed) !== JSON.stringify(choices)) {
        setRows(fresh);
        throw Error(
          "Stock changed again. Review the current exact pieces before continuing.",
        );
      }
      if (
        !target ||
        !continueStock(
          original,
          target.group.map((line) => line.id),
          confirmed,
        )
      )
        throw Error(
          "The original request must be resolved before changing this draft. Nothing changed.",
        );
    } catch (reason) {
      if (!controller.signal.aborted && mounted.current)
        setFailure(
          reason instanceof Error
            ? reason.message
            : "Stock unavailable. Nothing changed.",
        );
    } finally {
      pending.current = false;
      if (mounted.current) setChecking(false);
    }
  }
  if (kind === "tax" && page === "tax" && !expandedTax)
    return (
      <SalesCheckoutTaxException
        visit={visit}
        busy={busy || retaining}
        back={back}
        edit={() => setExpandedTax(true)}
        tax={tax}
        valid={taxValid}
        review={reviewTax}
        keepDraft={() => void retainDraft()}
        retentionFailure={retentionFailure}
      />
    );
  if (page === "stock" && taxValid && !expandedStock)
    return (
      <SalesCheckoutException
        visit={visit}
        rows={rows}
        availableOriginal={quantity}
        location={location}
        loading={loading}
        failure={failure}
        busy={busy || retaining}
        error={error}
        back={back}
        edit={() => setExpandedStock(true)}
        available={() => setPage("available")}
        cart={cart}
        changeLocation={changeLocation}
        keepDraft={() => void retainDraft()}
        retentionFailure={retentionFailure}
        retry={() => setAttempt((value) => value + 1)}
      />
    );
  const available = page === "available",
    review = page === "tax-review",
    taxPage = page === "tax" || review;
  const field = (
    label: string,
    value: string,
    action?: () => void,
    pressed?: boolean,
  ) =>
    action ? (
      <Button
        key={label}
        variant="navigation"
        className="tf-recovery-field"
        disabled={busy || checking}
        aria-pressed={pressed}
        onClick={action}
      >
        <small>{label}</small>
        <strong>{value}</strong>
      </Button>
    ) : (
      <div className="tf-recovery-field" key={label}>
        <small>{label}</small>
        <strong>{value}</strong>
      </div>
    );
  return (
    <section
      className="tf-checkout-recovery"
      aria-label={
        taxPage
          ? review
            ? "Tax details"
            : "Invoice needs details"
          : available
            ? "Available pieces"
            : "Checkout needs review"
      }
      data-figma-node={
        taxPage
          ? review
            ? "2551:13942"
            : "2548:13848"
          : available
            ? "2548:13822"
            : "2548:13796"
      }
    >
      <TaskHeader
        title={
          taxPage
            ? review
              ? "Tax details"
              : "Invoice needs details"
            : available
              ? "Available pieces"
              : "Checkout needs review"
        }
        context={
          taxPage
            ? review
              ? "Original checkout · SI pending"
              : "Checkout · pending validation"
            : available
              ? [target?.line.name, variant].filter(Boolean).join(" · ")
              : [location, target?.line.name].filter(Boolean).join(" · ")
        }
        onBack={() => {
          if (available) setPage("stock");
          else if (review) setPage("tax");
          else back();
        }}
        backIcon="people"
        disabled={busy || checking}
      />
      <div className="tf-recovery-scroll">
        <h2>
          {taxPage
            ? review
              ? "Review required details"
              : "Tax details missing"
            : available
              ? "Choose quantity"
              : "Stock changed"}
        </h2>
        <p>
          {taxPage
            ? review
              ? "Use business and Item Master records."
              : "Nothing has been issued."
            : available
              ? "Only confirmed stock can be invoiced."
              : "The selected quantity is no longer available."}
        </p>
        <div className="tf-recovery-fields">
          {taxPage ? (
            <>
              {field(
                review ? "Item classification" : "Item tax code",
                review && taxValid
                  ? "Verified by authorized staff"
                  : "Needs verification",
                review ? tax : undefined,
              )}
              {field(
                review ? "Seller and supply state" : "Customer / seller state",
                review && taxValid
                  ? "Confirmed from entity/customer"
                  : "Not confirmed",
                review ? tax : undefined,
              )}
              {field(
                review ? "Tax calculation" : "Document type",
                review && taxValid
                  ? "Validated before invoice issue"
                  : "Requires review",
                review ? tax : undefined,
              )}
            </>
          ) : (
            <>
              {!available
                ? field(
                    "Requested quantity",
                    target
                      ? `${target.requested}${variant ? " · " + variant : ""}`
                      : "Review the original cart",
                  )
                : null}
              {field(
                available ? location : "Available here now",
                loading
                  ? "Checking current stock…"
                  : failure
                    ? "Availability not confirmed"
                    : available
                      ? `${quantity} ${quantity === 1 ? "piece" : "pieces"} · ${selected ? "selected" : "not selected"}`
                      : here
                        ? `${here.more ? "At least " : ""}${here.quantity} · ${location}`
                        : "Availability not confirmed",
                available && quantity
                  ? () => setSelected((value) => !value)
                  : undefined,
                available ? selected : undefined,
              )}
              {field(
                "Other location",
                other
                  ? `${other.place.name} · ${other.more ? "at least " : ""}${other.quantity} ${available ? `pieces · not selected` : "available"}`
                  : "No other availability confirmed",
                available ? changeLocation : undefined,
              )}
            </>
          )}
        </div>
        <p className="tf-recovery-note">
          {taxPage
            ? review
              ? "Do not enter a default or guessed rate."
              : "Tax rates cannot be guessed."
            : available
              ? "Change location only deliberately."
              : "No invoice was issued."}
        </p>
        {!taxPage && !available ? (
          <Button
            variant="navigation"
            className="tf-recovery-tax-link"
            onClick={() => setPage("tax")}
          >
            {taxValid
              ? "Review invoice tax details ›"
              : "Also review missing invoice tax details ›"}
          </Button>
        ) : null}
        {failure ? (
          <p role="alert" className="tf-recovery-error">
            {failure}
            <Button
              variant="navigation"
              onClick={() => setAttempt((value) => value + 1)}
              disabled={loading || checking}
            >
              Retry availability
            </Button>
          </p>
        ) : null}
        {available && !quantity && !loading && !failure ? (
          <Button
            variant="navigation"
            onClick={() => (target ? choosePiece(target.line.id) : cart())}
          >
            Choose exact stock
          </Button>
        ) : null}
      </div>
      <footer>
        <strong>
          {taxPage
            ? review
              ? taxValid
                ? "Details verified · ready for review"
                : "Draft retained · verification required"
              : "Draft saved · issue blocked"
            : available
              ? `${location} · ${selected ? quantity : 0} exact ${quantity === 1 ? "piece" : "pieces"}`
              : here && !here.more
                ? `${Math.max(0, (target?.requested || 0) - here.quantity)} piece short · confirm availability`
                : "Confirm exact availability"}
        </strong>
        <Button
          variant="primary"
          disabled={
            busy ||
            checking ||
            (available && (!selected || !quantity || loading || !!failure)) ||
            (review && !taxValid)
          }
          onClick={() => {
            if (taxPage) {
              if (review) {
                if (taxValid) reviewTax();
              } else setPage("tax-review");
            } else if (available) void continueOriginal();
            else setPage("available");
          }}
        >
          {checking
            ? "Checking exact stock…"
            : taxPage
              ? review
                ? "Save and review invoice"
                : "Review tax details"
              : available
                ? `Continue with ${quantity} ${quantity === 1 ? "piece" : "pieces"}`
                : "Review available pieces"}
        </Button>
      </footer>
    </section>
  );
}
