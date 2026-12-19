"use client";
import { useId, useState } from "react";
import {
  invoiceInterstate,
  invoiceTaxSummary,
} from "@/lib/threadflo/purchase-invoice";
import {
  calculate,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import { Button, EditableField, Sheet, money } from "../ui";

const taxKeys = ["freight_gst", "packing_gst", "other_ch_gst"] as const;

export function PurchaseCharges({
  doc,
  update,
  onClose,
}: {
  doc: VoucherDocument;
  update: (change: (doc: VoucherDocument) => void) => void;
  onClose: () => void;
}) {
  const advancedId = useId();
  const [advanced, setAdvanced] = useState(false);
  const [patch, setPatch] = useState<Record<string, string>>({});
  const [source, setSource] = useState<string | null>(null);
  const header = { ...doc.h, ...patch };
  const value = (key: string) => String(header[key] ?? "");
  const change = (key: string, val: string) =>
    setPatch((old) => ({ ...old, [key]: val }));
  const percent =
    value("discount_percent") !== "" || !Number(value("discount_ch"));
  const [discountUnit, setDiscountUnit] = useState(
    percent ? "percent" : "amount",
  );
  const rates = [...new Set(taxKeys.map(value))];
  const goods = [...new Set(invoiceTaxSummary(doc).map((row) => row.rate))];
  function field(key: string, label: string, min = 0, max?: number) {
    return (
      <EditableField label={label}>
        <input
          type="number"
          step="any"
          inputMode="decimal"
          min={min}
          max={max}
          placeholder="0"
          value={value(key)}
          onChange={(e) => change(key, e.target.value)}
        />
      </EditableField>
    );
  }
  function percentField(label: string, amount: string, placeholder: string, setAmount: (amount: string) => void) {
    return <EditableField label={label}>
      <div className="purchase-captured-input">
        <input aria-label={label + " · %"} type="number" step="any" inputMode="decimal" min={0} max={100}
          placeholder={placeholder} value={amount} onChange={event => setAmount(event.target.value)} />
        {(amount || /^\d+(\.\d+)?$/.test(placeholder)) && <span aria-hidden="true">%</span>}
      </div>
    </EditableField>;
  }
  return (
    <Sheet compact className="purchase-charge-sheet" title="Discounts, charges & GST" onClose={onClose}
      initialFocus="container" headerAction={<button type="button" className="purchase-charge-options"
        aria-label="Additional invoice details" title="Additional invoice details" aria-controls={advancedId}
        aria-expanded={advanced} onClick={() => setAdvanced(value => !value)}>
        <img src="/approved/icons/more.svg" alt="" width="20" height="20" />
      </button>}>
      <form
        className="purchase-charge-fields"
        onSubmit={(event) => {
          event.preventDefault();
          update((current) => {
            Object.assign(current.h, patch);
            if (source !== null)
              current.sourceTotal = source === "" ? undefined : Number(source);
          });
          onClose();
        }}
      >
        {discountUnit === "percent"
          ? percentField("Invoice discount", value("discount_percent"), "0", val => change("discount_percent", val))
          : field("discount_ch", "Invoice discount · ₹")}
        {field("freight", "Freight · ₹")}
        {field("packing", "Packing · ₹")}
        {field("other_ch", "Other charges · ₹")}
        {percentField("Charge GST", rates.length === 1 ? rates[0] : "",
          rates.length !== 1 ? "Per charge" : goods.length === 1 ? String(goods[0]) : "Goods rate",
          rate => setPatch(old => ({...old, freight_gst: rate, packing_gst: rate, other_ch_gst: rate})))}
        {field("round_off", "Round off · ₹", -1, 1)}
        <fieldset id={advancedId} hidden={!advanced} onInvalidCapture={() => setAdvanced(true)}>
          <legend>Additional invoice details</legend>
          <EditableField label="Invoice discount basis">
            <select
              value={discountUnit}
              onChange={(e) => {
                setDiscountUnit(e.target.value);
                setPatch((old) => ({
                  ...old,
                  discount_ch: "",
                  discount_percent: "",
                }));
              }}
            >
              <option value="percent">Percentage</option>
              <option value="amount">Amount</option>
            </select>
          </EditableField>
          {field("freight_gst", "Freight GST · %", 0, 100)}
          {field("packing_gst", "Packing GST · %", 0, 100)}
          {field("other_ch_gst", "Other charges GST · %", 0, 100)}
          <EditableField label="GST treatment">
            <select
              value={value("tax_treatment")}
              onChange={(e) => change("tax_treatment", e.target.value)}
            >
              <option value="">Use invoice evidence / GSTINs</option>
              <option value="igst">IGST</option>
              <option value="cgst_sgst">CGST + SGST</option>
            </select>
          </EditableField>
          <EditableField label="Buyer GSTIN">
            <input
              value={value("buyer_gstin")}
              onChange={(e) => change("buyer_gstin", e.target.value)}
            />
          </EditableField>
          <EditableField label="Supplier invoice total">
            <input
              type="number"
              min={0}
              step="any"
              value={source ?? String(doc.sourceTotal ?? "")}
              onChange={(e) => setSource(e.target.value)}
            />
          </EditableField>
          <p>
            Calculated total ·{" "}
            {money(
              calculate(
                { ...doc, h: header },
                invoiceInterstate({ ...doc, h: header }),
              ).net,
            )}
          </p>
        </fieldset>
        <Button type="submit" variant="primary">
          Save changes
        </Button>
        <Button type="button" onClick={onClose}>
          Cancel
        </Button>
      </form>
    </Sheet>
  );
}
