"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import { useEffect, useRef, useState } from "react";
import { Button, money } from "../ui";
import {
  paymentAllocation,
  visitTotals,
  type SalesVisit,
  type SalePayment,
} from "@/lib/threadflo/sales-visit";
import { FullScreenTask } from "../FullScreenTask";
import { checkoutItemTotals } from "@/lib/threadflo/sales-cart";
import { number, type VoucherLine } from "@/lib/threadflo/voucher-config";
const amountValid = (v: string) =>
  v.trim() !== "" &&
  Number.isFinite(Number(v)) &&
  Number(v) >= 0 &&
  Math.abs(Number(v) * 100 - Math.round(Number(v) * 100)) < 1e-6;
type Shared = {
  visit: SalesVisit;
  busy: boolean;
  close: () => void;
  update: (fn: (v: SalesVisit) => void) => void;
};
function CurrencyInput({
  label,
  value,
  change,
  disabled,
  suffix,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  disabled: boolean;
  suffix?: string;
}) {
  const format = (raw: string) =>
    amountValid(raw)
      ? Number(raw).toLocaleString("en-IN", { maximumFractionDigits: 2 })
      : raw;
  const [display, setDisplay] = useState(() => format(value)),
    focused = useRef(false);
  useEffect(() => {
    if (!focused.current)
      setDisplay(
        amountValid(value)
          ? Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })
          : value,
      );
  }, [value]);
  // Never replace/reformat the focused input: doing so can destroy a select-all
  // selection or a trailing decimal and append digits to the old money amount.
  return (
    <span className="sales-v2-editor-money">
      <span aria-hidden="true">₹</span>
      <span className="sales-v2-currency-value">
        <span aria-hidden="true">{display || "0"}</span>
        <input
          aria-label={label}
          type="text"
          inputMode="decimal"
          value={display}
          disabled={disabled}
          onFocus={() => {
            focused.current = true;
          }}
          onBlur={() => {
            focused.current = false;
            setDisplay(format(value));
          }}
          onChange={(e) => {
            setDisplay(e.target.value);
            change(e.target.value.replaceAll(",", ""));
          }}
        />
      </span>
      {suffix ? (
        <span className="sales-v2-editor-money-suffix">{suffix}</span>
      ) : null}
    </span>
  );
}
function AmountField({
  label,
  value,
  change,
  disabled,
  suffix,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  disabled: boolean;
  suffix?: string;
}) {
  return (
    <label className="sales-v2-editor-field">
      <span>{label}</span>
      <CurrencyInput
        label={label}
        value={value}
        change={change}
        disabled={disabled}
        suffix={suffix}
      />
    </label>
  );
}
export function CheckoutRateEditor({
  visit,
  lines,
  busy,
  canOverride,
  close,
  update,
}: Shared & { lines: VoucherLine[]; canOverride: boolean }) {
  const line = lines[0];
  const [rate, setRate] = useState(String(line.rate));
  const qty = lines.reduce((sum, item) => sum + number(item.qty), 0);
  const valid = amountValid(rate);
  const tax = visit.document.h.tax_inclusive ? "inclusive" : "exclusive";
  function apply() {
    const ids = new Set(lines.map((item) => item.id));
    update((v) => {
      delete v.document.taxSnapshot;
      for (const item of v.document.lines) {
        if (!ids.has(item.id)) continue;
        item.rate = Number(rate);
        item.priceOverridden = true;
        item.priceKnown = true;
      }
    });
    close();
  }
  return (
    <FullScreenTask
      title="Edit item price"
      context={[line.name, variantLabel(line.variant)].filter(Boolean).join(" · ")}
      node="2956:28434"
      className="sales-v2-checkout-editor"
      onBack={close}
      locked={busy}
      footer={
        <>
          <Button
            variant="primary"
            disabled={busy || !canOverride || !valid}
            onClick={apply}
          >
            Apply rate
          </Button>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
        </>
      }
    >
      <div className="sales-edit-item">
        <strong>{line.name}</strong>
        <small>
          {qty} {line.unit} ·{" "}
          {typeof line.presetRate === "number"
            ? `retail rate ${money(line.presetRate)}`
            : "Retail rate not recorded."}
        </small>
      </div>
      <AmountField
        label={`Unit rate · GST ${tax}`}
        value={rate}
        change={setRate}
        disabled={busy || !canOverride}
      />
      <div className="sales-edit-summary">
        <span>Line amount</span>
        <span>{valid ? money(qty * Number(rate)) : "—"}</span>
      </div>
      <p className="sales-edit-note">Price changes apply to this sale only.</p>
      {!canOverride && (
        <p role="alert">A manager must approve a transaction price change.</p>
      )}
    </FullScreenTask>
  );
}
export function CheckoutAdjustments({
  visit,
  busy,
  canOverride,
  close,
  update,
  openTax,
}: Shared & { canOverride: boolean; openTax?: () => void }) {
  const keys = ["discount_ch", "freight", "packing", "other_ch"] as const;
  const [values, setValues] = useState(
    () =>
      Object.fromEntries(
        keys.map((key) => [key, String(number(visit.document.h[key]))]),
      ) as Record<(typeof keys)[number], string>,
  );
  const draft = structuredClone(visit);
  delete draft.document.taxSnapshot;
  for (const key of keys) draft.document.h[key] = Number(values[key]);
  const totals = visitTotals(draft);
  const valid =
    keys.every((key) => amountValid(values[key])) && totals.net >= 0;
  const tax = visit.document.h.tax_inclusive ? "inclusive" : "exclusive";
  const change = (key: (typeof keys)[number], value: string) =>
    setValues((previous) => ({ ...previous, [key]: value }));
  function apply() {
    update((v) => {
      delete v.document.taxSnapshot;
      for (const key of keys) v.document.h[key] = Number(values[key]);
    });
    close();
  }
  return (
    <FullScreenTask
      title="Bill details"
      context={`${visit.document.h.sale_type || "Retail"} · ${visit.document.h.customer_name || "Walk-in"}`}
      node="2956:28469"
      className="sales-v2-checkout-editor"
      onBack={close}
      locked={busy}
      footer={
        <>
          <Button
            variant="primary"
            disabled={busy || !canOverride || !valid}
            onClick={apply}
          >
            Apply changes
          </Button>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
        </>
      }
    >
      <div className="sales-edit-summary">
        <span>Items · GST {tax}</span>
        <span>{money(checkoutItemTotals(visit).items)}</span>
      </div>
      <AmountField
        label="Bill discount"
        value={values.discount_ch}
        change={(value) => change("discount_ch", value)}
        disabled={busy || !canOverride}
      />
      <details className="sales-edit-charges">
        <summary>
          <small>Other charges</small>
          {money(
            number(values.freight) +
              number(values.packing) +
              number(values.other_ch),
          )}
        </summary>
        {(["freight", "packing", "other_ch"] as const).map((key) => (
          <AmountField
            key={key}
            label={
              {
                freight: "Delivery / freight amount",
                packing: "Packing amount",
                other_ch: "Other charge amount",
              }[key]
            }
            value={values[key]}
            change={(value) => change(key, value)}
            disabled={busy || !canOverride}
          />
        ))}
        <p className="sales-edit-note">
          Each new charge needs a tax classification.
        </p>
      </details>
      <div className="sales-edit-summary">
        <span>Total · GST {tax}</span>
        <span>{valid ? money(totals.net) : "Review amounts"}</span>
      </div>
      <details className="sales-edit-tax">
        <summary>
          <strong>GST breakdown</strong>
          <small>View tax details</small>
        </summary>
        {(["cgst", "sgst", "igst"] as const).map((key) => (
          <div className="sales-edit-summary" key={key}>
            <span>{key.toUpperCase()}</span>
            <span>{valid ? money(totals[key]) : "—"}</span>
          </div>
        ))}
        {openTax && (
          <Button
            disabled={
              busy ||
              keys.some(
                (key) => Number(values[key]) !== number(visit.document.h[key]),
              )
            }
            onClick={openTax}
          >
            Open tax details
          </Button>
        )}
      </details>
      {!canOverride && (
        <p role="alert">A manager must approve discounts and charges.</p>
      )}
    </FullScreenTask>
  );
}
export function CheckoutPaymentBreakdown({
  visit,
  busy,
  credit,
  close,
  update,
}: Shared & { credit: number }) {
  const [payments, setPayments] = useState<SalePayment[]>(() =>
      structuredClone(visit.payments),
    ),
    [due, setDue] = useState(String(visit.document.h.due_date || ""));
  const dueValid =
    !due ||
    (/^\d{4}-\d{2}-\d{2}$/.test(due) &&
      Number.isFinite(Date.parse(due)) &&
      new Date(due).toISOString().slice(0, 10) === due);
  const dueLabel =
    due && dueValid
      ? `${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(due + "T00:00:00Z"))}`
      : due
        ? "Review due date"
        : "Choose due date";
  const total = Math.max(0, visitTotals(visit).net - credit);
  let allocation: ReturnType<typeof paymentAllocation> | undefined,
    error = "";
  try {
    allocation = paymentAllocation(payments, total);
    if (payments.some((p) => !amountValid(String(p.amount))))
      throw Error("Use valid payment amounts with at most two decimals.");
    if (new Set(payments.map((p) => p.mode)).size !== payments.length)
      throw Error("Choose distinct payment methods.");
  } catch (e) {
    error = (e as Error).message;
  }
  const change = (index: number, fn: (p: SalePayment) => void) =>
    setPayments((old) =>
      old.map((p, i) => {
        if (index !== i) return p;
        const next = { ...p };
        fn(next);
        return next;
      }),
    );
  return (
    <FullScreenTask
      title="Payment"
      context={`Total ${money(total)}`}
      node="2956:28511"
      className="sales-v2-checkout-editor"
      onBack={close}
      locked={busy}
      footer={
        <>
          <Button
            variant="primary"
            disabled={busy || !allocation || Boolean(error) || !dueValid}
            onClick={() => {
              update((v) => {
                v.payments = payments;
                v.document.h.due_date = due;
              });
              close();
            }}
          >
            Apply payment
          </Button>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
        </>
      }
    >
      <h2>Received</h2>
      <div className="sales-v2-breakdown-methods">
        {payments.map((p, i) => (
          <div className="sales-v2-breakdown-method" key={p.id}>
            <select
              aria-label={`Payment method ${i + 1}`}
              disabled={busy}
              value={p.mode}
              onChange={(e) =>
                e.target.value === "remove"
                  ? setPayments((old) => old.filter((_, n) => n !== i))
                  : change(i, (p) => {
                      p.mode = e.target.value as SalePayment["mode"];
                    })
              }
            >
              {["UPI", "Bank transfer", "Cash", "Card"].map((m) => (
                <option key={m} value={m}>
                  {m === "Bank transfer" ? "Bank" : m}
                </option>
              ))}
              <option value="remove">Remove method</option>
            </select>
            <CurrencyInput
              label={`Amount received ${i + 1}`}
              value={String(p.amount || "")}
              disabled={busy}
              change={(value) =>
                change(i, (p) => {
                  p.amount = Number(value);
                })
              }
            />
            <input
              aria-label={`Payment reference ${i + 1}`}
              maxLength={200}
              disabled={busy}
              value={p.reference || ""}
              placeholder="Reference optional"
              onChange={(e) =>
                change(i, (p) => {
                  p.reference = e.target.value;
                })
              }
            />
          </div>
        ))}
      </div>
      <Button
        variant="navigation"
        className="sales-v2-add-payment"
        disabled={busy || payments.length >= 4}
        onClick={() => {
          const mode = (["UPI", "Bank transfer", "Cash", "Card"] as const).find(
            (mode) => !payments.some((p) => p.mode === mode),
          );
          if (mode)
            setPayments([
              ...payments,
              { id: crypto.randomUUID(), mode, amount: 0 },
            ]);
        }}
      >
        + Add payment method
      </Button>
      <div className="sales-edit-summary">
        <span>Total received</span>
        <span>{allocation ? money(allocation.paid) : "Review amounts"}</span>
      </div>
      <h2>Credit</h2>
      <div className="sales-edit-summary">
        <span>Outstanding</span>
        <span>
          {allocation ? money(allocation.remaining) : "Review amounts"}
        </span>
      </div>
      <label className="sales-edit-due">
        <small>Due date</small>
        <span>{dueLabel}</span>
        <input
          type="date"
          aria-label="Credit due date"
          value={dueValid ? due : ""}
          disabled={busy}
          onChange={(e) => setDue(e.target.value)}
        />
      </label>
      <p className="sales-edit-note">Record only money actually received.</p>
      {error && <p role="alert">{error}</p>}
    </FullScreenTask>
  );
}
