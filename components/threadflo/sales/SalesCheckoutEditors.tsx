"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Sheet, money } from "../ui";
import {
  paymentAllocation,
  visitTotals,
  type SalesVisit,
  type SalePayment,
} from "@/lib/threadflo/sales-visit";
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
  const line = lines[0],
    [rate, setRate] = useState(String(line.rate)),
    qty = lines.reduce((n, l) => n + number(l.qty), 0),
    preset = typeof line.presetRate === "number" ? line.presetRate : null,
    valid = amountValid(rate),
    difference = preset === null ? null : (preset - Number(rate)) * qty;
  return (
    <div
      className="sales-v2-checkout-editor sales-v2-rate-editor"
      data-figma-node="2455:7672"
    >
      <Sheet
        title="Edit item price"
        onClose={close}
        paused={busy}
        initialFocus="container"
      >
        <p className="sales-v2-editor-subtitle">
          {[line.name, line.variant, `${qty} ${line.unit}`]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <div className="sales-v2-editor-field">
          <span>Preset selling rate (GST incl.)</span>
          <strong>
            {preset === null
              ? "Not recorded"
              : `${money(preset)} / ${line.unit === "pcs" ? "piece" : line.unit}`}
          </strong>
        </div>
        <AmountField
          label="Agreed rate for this invoice"
          value={rate}
          change={setRate}
          disabled={busy || !canOverride}
          suffix={`/ ${line.unit === "pcs" ? "piece" : line.unit}`}
        />
        <div className="sales-v2-editor-notice">
          <span>Only this transaction is changing.</span>
          <small>Item Master and receipt prices remain intact.</small>
        </div>
        <div className="sales-v2-editor-result">
          <strong>
            {qty} {line.unit === "pcs" ? "pieces" : line.unit} ×{" "}
            {valid ? money(Number(rate)) : "—"}
          </strong>
          <strong>{valid ? money(qty * Number(rate)) : "—"}</strong>
        </div>
        <p className="sales-v2-editor-difference">
          {difference === null
            ? "Original preset price is not recorded."
            : difference === 0
              ? "Same as preset for this line"
              : `${money(Math.abs(difference))} ${difference > 0 ? "less" : "more"} than preset for this line`}
        </p>
        {!canOverride ? (
          <p role="alert">A manager must approve a transaction price change.</p>
        ) : null}
        <Button
          variant="primary"
          disabled={busy || !canOverride || !valid}
          onClick={() => {
            const ids = new Set(lines.map((l) => l.id));
            update((v) => {
              delete v.document.taxSnapshot;
              for (const l of v.document.lines)
                if (ids.has(l.id)) {
                  l.rate = Number(rate);
                  l.priceOverridden = true;
                  l.priceKnown = true;
                }
            });
            close();
          }}
        >
          Apply invoice rate
        </Button>
      </Sheet>
    </div>
  );
}
export function CheckoutAdjustments({
  visit,
  busy,
  canOverride,
  close,
  update,
}: Shared & { canOverride: boolean }) {
  const keys = ["discount_ch", "freight", "packing", "other_ch"] as const,
    [values, setValues] = useState(
      () =>
        Object.fromEntries(
          keys.map((k) => [k, String(number(visit.document.h[k]))]),
        ) as Record<(typeof keys)[number], string>,
    ),
    [expanded, setExpanded] = useState<"freight" | "other" | null>(null);
  const draft = structuredClone(visit);
  delete draft.document.taxSnapshot;
  for (const k of keys) draft.document.h[k] = Number(values[k]);
  const totals = visitTotals(draft),
    valid = keys.every((k) => amountValid(values[k])) && totals.net >= 0;
  return (
    <div
      className="sales-v2-checkout-editor sales-v2-adjustments-editor"
      data-figma-node="2455:7752"
    >
      <Sheet
        title="Discount & charges"
        onClose={close}
        paused={busy}
        initialFocus="container"
      >
        <p className="sales-v2-editor-subtitle">Checkout adjustments only</p>
        <AmountField
          label="Bill discount (amount)"
          value={values.discount_ch}
          change={(v) => setValues({ ...values, discount_ch: v })}
          disabled={busy || !canOverride}
        />
        <div className="sales-v2-editor-charges">
          <h3>Additional charges</h3>
          <button
            type="button"
            disabled={busy || !canOverride}
            onClick={() =>
              setExpanded(expanded === "freight" ? null : "freight")
            }
          >
            <span>Delivery / freight</span>
            <span>{money(Number(values.freight))} ＋</span>
          </button>
          <button
            type="button"
            disabled={busy || !canOverride}
            onClick={() => setExpanded(expanded === "other" ? null : "other")}
          >
            <span>Packing / alteration / other</span>
            <span>
              {Number(values.packing) + Number(values.other_ch) > 0
                ? money(Number(values.packing) + Number(values.other_ch))
                : "Add"}{" "}
              ›
            </span>
          </button>
        </div>
        {expanded ? (
          <div className="sales-v2-editor-charge-fields">
            {(expanded === "freight"
              ? ["freight"]
              : ["packing", "other_ch"]
            ).map((k) => (
              <AmountField
                key={k}
                label={
                  k === "freight"
                    ? "Delivery / freight amount"
                    : k === "packing"
                      ? "Packing amount"
                      : "Other charge amount"
                }
                value={values[k as keyof typeof values]}
                change={(v) => setValues({ ...values, [k]: v })}
                disabled={busy || !canOverride}
              />
            ))}
          </div>
        ) : null}
        <div className="sales-v2-editor-notice">
          <span>Each new charge needs a tax classification.</span>
          <small>GST is not determined by Retail/Wholesale.</small>
        </div>
        <div className="sales-v2-editor-result">
          <strong>Adjusted invoice total</strong>
          <strong>{valid ? money(totals.net) : "Review amounts"}</strong>
        </div>
        {!canOverride ? (
          <p role="alert">A manager must approve discounts and charges.</p>
        ) : null}
        <Button
          variant="primary"
          disabled={busy || !canOverride || !valid}
          onClick={() => {
            update((v) => {
              delete v.document.taxSnapshot;
              for (const k of keys) v.document.h[k] = Number(values[k]);
            });
            close();
          }}
        >
          Save adjustments
        </Button>
      </Sheet>
    </div>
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
      ? `Due ${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(due + "T00:00:00Z"))}`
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
    <div
      className="sales-v2-checkout-editor sales-v2-breakdown-editor"
      data-figma-node="2455:7834"
    >
      <Sheet
        title="Payment breakdown"
        onClose={close}
        paused={busy}
        initialFocus="container"
      >
        <p className="sales-v2-editor-subtitle">
          Total invoice · {money(total)}
        </p>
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
                  <option key={m}>{m}</option>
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
        <div className="sales-v2-breakdown-credit">
          <div>
            <strong>Credit / outstanding</strong>
            <strong>
              {allocation ? money(allocation.remaining) : "Review amounts"}
            </strong>
          </div>
          <label>
            <span>{dueLabel}</span>
            <input
              type="date"
              aria-label="Credit due date"
              value={dueValid ? due : ""}
              disabled={busy}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
        </div>
        <Button
          variant="navigation"
          className="tf-native-outline sales-v2-add-payment"
          disabled={busy || payments.length >= 4}
          onClick={() => {
            const mode = (
              ["UPI", "Bank transfer", "Cash", "Card"] as const
            ).find((mode) => !payments.some((p) => p.mode === mode));
            if (mode)
              setPayments([
                ...payments,
                { id: crypto.randomUUID(), mode, amount: 0 },
              ]);
          }}
        >
          ＋ Add another method
        </Button>
        <p className="sales-v2-breakdown-note">
          Receipt allocations must add up with credit to {money(total)}.
        </p>
        {error ? <p role="alert">{error}</p> : null}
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
          Save allocations
        </Button>
      </Sheet>
    </div>
  );
}
