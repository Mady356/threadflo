/**
 * Supplier bill checker.
 *
 * Reads ONE extracted supplier invoice (the purchase_invoice_v1 contract in
 * lib/vision/contracts.ts) and reports what does not add up. Earlier bills from
 * the same supplier are optional and only add the duplicate and price-change
 * checks. It never corrects the invoice: the result holds findings and evidence,
 * not replacement values.
 *
 * A field that was read with low confidence produces "check the photo" instead of
 * a finding, because a misread digit and a supplier's mistake look the same here.
 */
import { gstinState } from "../../tax/gst";
import { gstStates } from "../../tax/states";
import type { Invoice, InvoiceLine } from "../../vision/contracts";
import {
  type Caveat,
  NO_ACTIONS,
  type NoActions,
  basisPoints,
  daysBetween,
  fingerprint,
  formatBps,
  formatPaise,
  isIsoDate,
  normaliseName,
  normaliseUnit,
  quote,
  revision,
  rupeesToPaise,
} from "./shared";

export type Severity = "high" | "medium" | "low" | "info";
export type Evidence = { label: string; value: string };
export type BillFinding = {
  code: string;
  severity: Severity;
  field: string;
  message: string;
  evidence: Evidence[];
};
export type PhotoCheck = { field: string; reason: string };

export type EarlierBill = {
  /** The caller's own reference for the earlier bill, e.g. a purchase entry id. */
  reference: string;
  supplierGstin: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  grandTotalPaise: number | null;
  lines?: {
    itemCode: string | null;
    description: string | null;
    unit: string | null;
    ratePaise: number | null;
  }[];
};

export type BillCheckThresholds = {
  /** Below this an extracted field is "check the photo". */
  lowConfidence: number;
  /** Differences up to this many paise are treated as rounding. */
  tolerancePaise: number;
  /** A round-off larger than this is reported. */
  maxRoundOffPaise: number;
  /** A bill older than this many days (against asOf) is reported. */
  oldBillDays: number;
  /** A rate change of at least this many basis points against the last bill is reported. */
  priceChangeBps: number;
};

export const BILL_CHECK_DEFAULTS: BillCheckThresholds = {
  lowConfidence: 0.85, // same cut-off as reviewInvoice in lib/vision/contracts.ts
  tolerancePaise: 100, // same ₹1 tolerance as reviewInvoice
  maxRoundOffPaise: 50,
  oldBillDays: 180,
  priceChangeBps: 500,
};

export type BillCheckInput = {
  invoice: Invoice;
  /** Today's date (ISO). Without it the future-date and old-bill checks are skipped. */
  asOf?: string | null;
  /** The shop's own GSTIN, used only when the bill shows no buyer GSTIN or place of supply. */
  buyerGstin?: string | null;
  /** Earlier bills. Optional; the single invoice is enough for every other check. */
  history?: EarlierBill[];
  thresholds?: Partial<BillCheckThresholds>;
};

export type BillCheckResult = {
  kind: "supplier_bill_check";
  fingerprint: string;
  revision: string;
  status: "findings" | "check_photo" | "no_findings";
  summary: string;
  findings: BillFinding[];
  checkThePhoto: PhotoCheck[];
  checksRun: string[];
  checksSkipped: { check: string; reason: string }[];
  caveats: Caveat[];
  authorizedActions: NoActions;
};

const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const BASE36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** Rates that appear in GST rate schedules, old and current. Plausibility only. */
const KNOWN_GST_RATES = [0, 0.1, 0.25, 1.5, 3, 5, 6, 12, 18, 28, 40];

/** The 15th character of a GSTIN, computed from the first 14. */
export function gstinCheckCharacter(first14: string): string | null {
  if (!/^[0-9A-Z]{14}$/.test(first14)) return null;
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const product = BASE36.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return BASE36[(36 - (sum % 36)) % 36];
}

export function gstinProblem(
  value: string,
): "format" | "state" | "check_character" | null {
  if (!GSTIN_FORMAT.test(value)) return "format";
  if (!Object.hasOwn(gstStates, value.slice(0, 2))) return "state";
  return gstinCheckCharacter(value.slice(0, 14)) === value[14]
    ? null
    : "check_character";
}

export const normaliseInvoiceNumber = (value: string | null | undefined) =>
  String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^0+/, "");

function stateCode(text: string | null | undefined): string | null {
  const value = String(text ?? "").trim();
  if (!value) return null;
  const leading = /^(\d{2})(?!\d)/.exec(value)?.[1];
  if (leading && Object.hasOwn(gstStates, leading)) return leading;
  const name = normaliseName(value.replace(/^\d+\s*[-–:]?\s*/, ""));
  const found = Object.entries(gstStates).find(
    ([, label]) => normaliseName(label) === name,
  );
  return found ? found[0] : null;
}

type LineSums = {
  gross: number;
  discount: number;
  taxable: number;
  rate: number | null;
  expectedTax: number | null;
  statedTax: number | null;
  statedAmount: number | null;
};

function lineSums(line: InvoiceLine): LineSums | null {
  if (line.quantity === null || line.rate === null) return null;
  const gross = Math.round(line.quantity * line.rate * 100);
  if (!Number.isSafeInteger(gross)) return null;
  // A bill with no discount column extracts as null/null: no discount was printed.
  const discount =
    rupeesToPaise(line.discount_amount) ??
    (line.discount_percent !== null
      ? Math.round((gross * line.discount_percent) / 100)
      : 0);
  const taxable = gross - discount;
  const parts = [line.cgst_percent, line.sgst_percent, line.igst_percent];
  const rate =
    line.gst_percent ??
    (parts.some((part) => part !== null)
      ? parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
      : null);
  return {
    gross,
    discount,
    taxable,
    rate,
    expectedTax: rate === null ? null : Math.round((taxable * rate) / 100),
    statedTax: rupeesToPaise(line.tax_amount),
    statedAmount: rupeesToPaise(line.line_amount),
  };
}

const lineLabel = (line: InvoiceLine, index: number) =>
  `Line ${index + 1}${line.description || line.supplier_item_code ? ` (“${quote(line.supplier_item_code || line.description, 40)}”)` : ""}`;

export function checkSupplierBill(input: BillCheckInput): BillCheckResult {
  const t = { ...BILL_CHECK_DEFAULTS, ...input.thresholds };
  const { invoice } = input;
  const findings: BillFinding[] = [];
  const photo: PhotoCheck[] = [];
  const run = new Set<string>();
  const skipped: BillCheckResult["checksSkipped"] = [];
  const caveats: Caveat[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) <= t.tolerancePaise;
  const add = (
    code: string,
    severity: Severity,
    field: string,
    message: string,
    evidence: Evidence[],
  ) => findings.push({ code, severity, field, message, evidence });
  const askPhoto = (field: string, reason: string) => {
    if (!photo.some((p) => p.field === field && p.reason === reason))
      photo.push({ field, reason });
  };
  const skip = (check: string, reason: string) =>
    skipped.push({ check, reason });

  const unreadable = invoice.quality_issues.some(
    (issue) => issue === "unreadable" || issue === "blur",
  );
  if (unreadable)
    caveats.push({
      code: "photo_quality",
      detail:
        "The extraction marked the photo as blurred or unreadable, so every field is treated as low confidence.",
    });
  const low = (confidence: number) =>
    unreadable || confidence < t.lowConfidence;
  const lowSupplier = low(invoice.confidence.supplier);
  const lowNumber = low(invoice.confidence.invoice_number);
  const lowDate = low(invoice.confidence.invoice_date);
  const lowTotals = low(invoice.confidence.totals);
  const lowLine = invoice.items.map((line) => low(line.confidence));

  // ── GSTIN format and check character ────────────────────────────────────────
  const supplierGstin = invoice.supplier.gstin?.trim().toUpperCase() || null;
  const buyerOnBill = invoice.buyer?.gstin?.trim().toUpperCase() || null;
  const gstinCheck = (
    value: string | null,
    field: string,
    who: string,
    lowConfidence: boolean,
  ) => {
    if (!value) return;
    run.add("gstin");
    const problem = gstinProblem(value);
    if (!problem) return;
    if (lowConfidence)
      return askPhoto(
        field,
        `The ${who} GSTIN was read with low confidence and does not validate. Compare it with the photo.`,
      );
    const messages = {
      format: `The ${who} GSTIN is not in the 15-character GSTIN format.`,
      state: `The ${who} GSTIN starts with a state code that is not in the GST state list.`,
      check_character: `The ${who} GSTIN's last character does not match its check character. One character is wrong on the bill or was misread.`,
    };
    add(
      `gstin_${problem}`,
      problem === "format" ? "medium" : "high",
      field,
      messages[problem],
      [
        { label: "GSTIN as read", value: quote(value, 20) },
        ...(problem === "check_character"
          ? [
              {
                label: "Check character computed from the first 14",
                value: gstinCheckCharacter(value.slice(0, 14)) ?? "",
              },
            ]
          : []),
      ],
    );
  };
  if (!supplierGstin) {
    run.add("gstin");
    if (lowSupplier)
      askPhoto(
        "supplier.gstin",
        "No supplier GSTIN was read and the supplier block has low confidence.",
      );
    else
      add(
        "supplier_gstin_missing",
        "low",
        "supplier.gstin",
        "No supplier GSTIN was read from this bill.",
        [{ label: "Supplier GSTIN", value: "not present in the extraction" }],
      );
  }
  gstinCheck(supplierGstin, "supplier.gstin", "supplier", lowSupplier);
  gstinCheck(
    buyerOnBill,
    "buyer.gstin",
    "buyer",
    unreadable || low(invoice.confidence.overall),
  );

  // ── Lines: arithmetic, tax, HSN ─────────────────────────────────────────────
  if (!invoice.items.length)
    skip("line_arithmetic", "No line items were extracted.");
  const sums = invoice.items.map(lineSums);
  invoice.items.forEach((line, index) => {
    const field = `items.${index}`;
    const label = lineLabel(line, index);
    if (lowLine[index]) {
      askPhoto(
        field,
        `${label} was read with low confidence. Its quantity, rate, tax and HSN were not checked.`,
      );
      return;
    }
    const s = sums[index];
    if (!s) {
      askPhoto(
        field,
        `${label}: quantity or rate was not read, so the line could not be checked.`,
      );
      return;
    }
    run.add("line_arithmetic");
    if (s.taxable < 0)
      add(
        "line_discount_exceeds_value",
        "high",
        field,
        `${label}: the discount is larger than quantity × rate.`,
        [
          { label: "Quantity × rate", value: formatPaise(s.gross) },
          { label: "Discount", value: formatPaise(s.discount) },
        ],
      );
    if (s.statedAmount === null)
      skip("line_arithmetic", `${label}: no line amount was read.`);
    else {
      const withTax = s.statedTax ?? s.expectedTax;
      const matches =
        near(s.statedAmount, s.taxable) ||
        (withTax !== null && near(s.statedAmount, s.taxable + withTax));
      if (!matches)
        add(
          "line_arithmetic",
          "high",
          `${field}.line_amount`,
          `${label}: quantity × rate does not give the printed line amount, with or without tax.`,
          [
            {
              label: "Quantity × rate",
              value: `${line.quantity} × ₹${line.rate} = ${formatPaise(s.gross)}`,
            },
            ...(s.discount
              ? [
                  {
                    label: "Discount on the line",
                    value: formatPaise(s.discount),
                  },
                ]
              : []),
            { label: "Worked out before tax", value: formatPaise(s.taxable) },
            ...(withTax !== null
              ? [
                  {
                    label: "Worked out with tax",
                    value: formatPaise(s.taxable + withTax),
                  },
                ]
              : []),
            {
              label: "Printed line amount",
              value: formatPaise(s.statedAmount),
            },
          ],
        );
    }

    if (s.rate === null) skip("line_tax", `${label}: no GST rate was read.`);
    else {
      run.add("line_tax");
      const { cgst_percent: c, sgst_percent: g, igst_percent: i } = line;
      if (!KNOWN_GST_RATES.includes(s.rate))
        add(
          "gst_rate_unusual",
          "medium",
          `${field}.gst_percent`,
          `${label}: ${s.rate}% is not a rate found in the GST schedules.`,
          [{ label: "Rate as read", value: `${s.rate}%` }],
        );
      if ((c ?? 0) !== (g ?? 0))
        add(
          "cgst_sgst_differ",
          "medium",
          field,
          `${label}: the CGST and SGST rates differ.`,
          [
            { label: "CGST", value: `${c ?? "not read"}%` },
            { label: "SGST", value: `${g ?? "not read"}%` },
          ],
        );
      if ((i ?? 0) > 0 && ((c ?? 0) > 0 || (g ?? 0) > 0))
        add(
          "igst_with_cgst_sgst",
          "medium",
          field,
          `${label}: IGST and CGST/SGST are both charged on the same line.`,
          [
            { label: "IGST", value: `${i}%` },
            { label: "CGST + SGST", value: `${(c ?? 0) + (g ?? 0)}%` },
          ],
        );
      if (
        line.gst_percent !== null &&
        [c, g, i].some((part) => part !== null) &&
        Math.abs(line.gst_percent - ((c ?? 0) + (g ?? 0) + (i ?? 0))) > 0.01
      )
        add(
          "gst_components_disagree",
          "medium",
          field,
          `${label}: the GST rate and its CGST/SGST/IGST parts do not add up.`,
          [
            { label: "GST rate", value: `${line.gst_percent}%` },
            {
              label: "Parts added",
              value: `${(c ?? 0) + (g ?? 0) + (i ?? 0)}%`,
            },
          ],
        );
      if (
        s.statedTax !== null &&
        s.expectedTax !== null &&
        !near(s.statedTax, s.expectedTax)
      )
        add(
          "line_tax_mismatch",
          "high",
          `${field}.tax_amount`,
          `${label}: the printed tax is not ${s.rate}% of the taxable value.`,
          [
            { label: "Taxable value", value: formatPaise(s.taxable) },
            { label: `${s.rate}% of it`, value: formatPaise(s.expectedTax) },
            { label: "Printed tax", value: formatPaise(s.statedTax) },
          ],
        );
    }

    run.add("hsn");
    const hsn = (line.hsn_sac ?? "").replace(/\s/g, "");
    if (!hsn)
      add(
        "hsn_missing",
        "low",
        `${field}.hsn_sac`,
        `${label}: no HSN code was read.`,
        [{ label: "HSN", value: "not present in the extraction" }],
      );
    else if (!/^\d+$/.test(hsn) || ![4, 6, 8].includes(hsn.length))
      add(
        "hsn_implausible",
        "medium",
        `${field}.hsn_sac`,
        `${label}: the HSN is not a 4, 6 or 8 digit code.`,
        [{ label: "HSN as read", value: quote(hsn, 16) }],
      );
  });

  // ── Totals and round-off ────────────────────────────────────────────────────
  const anyLowLine = lowLine.some(Boolean);
  const allSums = sums.every((s): s is LineSums => s !== null)
    ? (sums as LineSums[])
    : null;
  const totals = {
    subtotal: rupeesToPaise(invoice.totals.subtotal),
    discount: rupeesToPaise(invoice.totals.discount),
    tax: rupeesToPaise(invoice.totals.tax),
    rounding: rupeesToPaise(invoice.totals.rounding),
    grand: rupeesToPaise(invoice.totals.grand_total),
  };
  if (!invoice.items.length) skip("totals", "No line items were extracted.");
  else if (lowTotals || anyLowLine || !allSums)
    askPhoto(
      "totals",
      lowTotals
        ? "The totals were read with low confidence. Compare subtotal, tax, round-off and grand total with the photo."
        : "At least one line could not be trusted, so the totals were not checked against the lines.",
    );
  else {
    const gross = allSums.reduce((n, s) => n + s.gross, 0);
    const taxable = allSums.reduce((n, s) => n + s.taxable, 0);
    const lineDiscount = gross - taxable;
    const charges = invoice.charges ?? [];
    const chargeBase = charges.some((c) => c.amount === null)
      ? null
      : charges.reduce((n, c) => n + (rupeesToPaise(c.amount) ?? 0), 0);
    const chargeTaxes = charges.map(
      (c) =>
        rupeesToPaise(c.tax_amount) ??
        (c.amount !== null && c.gst_percent !== null
          ? Math.round(c.amount * c.gst_percent)
          : null),
    );
    const chargeTax = chargeTaxes.some((value) => value === null)
      ? null
      : chargeTaxes.reduce<number>((n, value) => n + (value ?? 0), 0);

    if (totals.subtotal === null) skip("subtotal", "No subtotal was read.");
    else {
      run.add("subtotal");
      if (!near(totals.subtotal, gross) && !near(totals.subtotal, taxable))
        add(
          "subtotal_mismatch",
          "medium",
          "totals.subtotal",
          "The printed subtotal is not the sum of the lines.",
          [
            {
              label: "Lines added (quantity × rate)",
              value: formatPaise(gross),
            },
            ...(lineDiscount
              ? [
                  {
                    label: "Lines added after line discounts",
                    value: formatPaise(taxable),
                  },
                ]
              : []),
            { label: "Printed subtotal", value: formatPaise(totals.subtotal) },
          ],
        );
    }

    // The printed discount may be the whole discount or only the bill-level part.
    const billDiscounts =
      totals.discount === null
        ? [0]
        : [totals.discount, Math.max(0, totals.discount - lineDiscount)];
    if (totals.tax === null) skip("tax_total", "No tax total was read.");
    else if (allSums.some((s) => s.rate === null))
      skip(
        "tax_total",
        "A line has no GST rate, so the tax total was not recomputed.",
      );
    else if (chargeTax === null)
      skip(
        "tax_total",
        "A freight or packing charge has no readable amount or rate.",
      );
    else {
      run.add("tax_total");
      const candidates = [...new Set(billDiscounts)].map(
        (billDiscount) =>
          allSums.reduce((n, s) => {
            const base =
              taxable > 0
                ? s.taxable - Math.round((billDiscount * s.taxable) / taxable)
                : s.taxable;
            return n + Math.round((base * (s.rate ?? 0)) / 100);
          }, 0) + chargeTax,
      );
      if (!candidates.some((value) => near(value, totals.tax!)))
        add(
          "tax_total_mismatch",
          "high",
          "totals.tax",
          "The printed tax total is not what the line rates give.",
          [
            {
              label: "Tax worked out from the lines and charges",
              value: formatPaise(candidates[0]),
            },
            { label: "Printed tax total", value: formatPaise(totals.tax) },
          ],
        );
    }
    const summary = invoice.tax_summary;
    if (
      summary &&
      totals.tax !== null &&
      [summary.cgst, summary.sgst, summary.igst].some((v) => v !== null)
    ) {
      run.add("tax_summary");
      const parts =
        (rupeesToPaise(summary.cgst) ?? 0) +
        (rupeesToPaise(summary.sgst) ?? 0) +
        (rupeesToPaise(summary.igst) ?? 0);
      if (!near(parts, totals.tax))
        add(
          "tax_summary_mismatch",
          "medium",
          "tax_summary",
          "CGST + SGST + IGST do not add up to the printed tax total.",
          [
            { label: "CGST + SGST + IGST", value: formatPaise(parts) },
            { label: "Printed tax total", value: formatPaise(totals.tax) },
          ],
        );
      if (
        summary.cgst !== null &&
        summary.sgst !== null &&
        !near(rupeesToPaise(summary.cgst)!, rupeesToPaise(summary.sgst)!)
      )
        add(
          "cgst_sgst_amounts_differ",
          "medium",
          "tax_summary",
          "The CGST and SGST amounts differ.",
          [
            { label: "CGST", value: formatPaise(rupeesToPaise(summary.cgst)!) },
            { label: "SGST", value: formatPaise(rupeesToPaise(summary.sgst)!) },
          ],
        );
    }

    if (totals.grand === null) skip("grand_total", "No grand total was read.");
    else if (totals.tax === null)
      skip(
        "grand_total",
        "No tax total was read, so the grand total was not recomputed.",
      );
    else if (chargeBase === null)
      skip(
        "grand_total",
        "A freight or packing charge has no readable amount.",
      );
    else {
      run.add("grand_total");
      const candidates = [...new Set(billDiscounts)].map(
        (billDiscount) =>
          taxable -
          billDiscount +
          chargeBase +
          totals.tax! +
          (totals.rounding ?? 0),
      );
      // With no printed round-off, a difference of up to the round-off limit is an implied round-off.
      if (!candidates.some((value) => near(value, totals.grand!)))
        add(
          "grand_total_mismatch",
          "high",
          "totals.grand_total",
          "The printed grand total is not lines − discount + charges + tax + round-off.",
          [
            {
              label: "Lines after discounts",
              value: formatPaise(taxable - billDiscounts[0]),
            },
            ...(chargeBase
              ? [{ label: "Charges", value: formatPaise(chargeBase) }]
              : []),
            { label: "Printed tax", value: formatPaise(totals.tax) },
            {
              label: "Printed round-off",
              value:
                totals.rounding === null
                  ? "none read"
                  : formatPaise(totals.rounding),
            },
            { label: "Worked out", value: formatPaise(candidates[0]) },
            { label: "Printed grand total", value: formatPaise(totals.grand) },
          ],
        );
      if (totals.rounding === null)
        caveats.push({
          code: "round_off_not_read",
          detail:
            "No round-off was read, so the grand total was allowed to differ by up to ₹1.",
        });
    }
    if (totals.rounding !== null) {
      run.add("round_off");
      if (Math.abs(totals.rounding) > t.maxRoundOffPaise)
        add(
          "round_off_large",
          "low",
          "totals.rounding",
          "The round-off is larger than 50 paise.",
          [{ label: "Printed round-off", value: formatPaise(totals.rounding) }],
        );
      else if (
        totals.rounding !== 0 &&
        totals.grand !== null &&
        totals.grand % 100 !== 0
      )
        add(
          "round_off_not_whole_rupee",
          "low",
          "totals.rounding",
          "A round-off is printed but the grand total is not a whole rupee amount.",
          [
            { label: "Printed round-off", value: formatPaise(totals.rounding) },
            { label: "Printed grand total", value: formatPaise(totals.grand) },
          ],
        );
    }
  }

  // ── CGST/SGST versus IGST against the two states ────────────────────────────
  const supplierState = supplierGstin
    ? gstinState(supplierGstin) || null
    : null;
  const placeState = stateCode(invoice.invoice.place_of_supply);
  const buyerState =
    placeState ??
    (buyerOnBill ? gstinState(buyerOnBill) || null : null) ??
    stateCode(invoice.buyer?.state) ??
    (input.buyerGstin
      ? gstinState(input.buyerGstin.trim().toUpperCase()) || null
      : null);
  const summary = invoice.tax_summary;
  const chargedIgst =
    (summary?.igst ?? 0) > 0 ||
    invoice.items.some((l) => (l.igst_percent ?? 0) > 0);
  const chargedLocal =
    (summary?.cgst ?? 0) > 0 ||
    (summary?.sgst ?? 0) > 0 ||
    invoice.items.some(
      (l) => (l.cgst_percent ?? 0) > 0 || (l.sgst_percent ?? 0) > 0,
    );
  if (!supplierState)
    skip(
      "tax_type",
      "The supplier's state could not be read from a valid GSTIN.",
    );
  else if (!buyerState)
    skip(
      "tax_type",
      "No place of supply, buyer GSTIN or buyer state was available.",
    );
  else if (!chargedIgst && !chargedLocal)
    skip(
      "tax_type",
      "The bill does not show whether CGST/SGST or IGST was charged.",
    );
  else if (lowSupplier || lowTotals || anyLowLine)
    askPhoto(
      "tax_type",
      "The GSTIN, a line or the totals were read with low confidence, so CGST/SGST versus IGST was not checked.",
    );
  else {
    run.add("tax_type");
    const interstate = supplierState !== buyerState;
    const evidence = [
      {
        label: "Supplier state (from GSTIN)",
        value: `${supplierState} ${gstStates[supplierState]}`,
      },
      {
        label: placeState ? "Place of supply" : "Buyer state",
        value: `${buyerState} ${gstStates[buyerState]}`,
      },
      {
        label: "Charged on the bill",
        value: [chargedLocal ? "CGST/SGST" : "", chargedIgst ? "IGST" : ""]
          .filter(Boolean)
          .join(" and "),
      },
    ];
    if (chargedIgst && chargedLocal)
      add(
        "tax_type_mixed",
        "high",
        "tax_summary",
        "The bill charges both IGST and CGST/SGST.",
        evidence,
      );
    else if (interstate !== chargedIgst)
      add(
        "tax_type_mismatch",
        "high",
        "tax_summary",
        interstate
          ? "Supplier and place of supply are in different states, but the bill charges CGST/SGST instead of IGST."
          : "Supplier and place of supply are in the same state, but the bill charges IGST instead of CGST/SGST.",
        evidence,
      );
    if (invoice.invoice.reverse_charge)
      caveats.push({
        code: "reverse_charge",
        detail:
          "The bill is marked reverse charge. The tax-type check does not model reverse charge.",
      });
  }

  // ── Dates ───────────────────────────────────────────────────────────────────
  const invoiceDate = invoice.invoice.invoice_date;
  const asOf = isIsoDate(input.asOf) ? input.asOf : null;
  if (lowDate)
    askPhoto(
      "invoice.invoice_date",
      "The invoice date was read with low confidence.",
    );
  else if (!isIsoDate(invoiceDate))
    askPhoto(
      "invoice.invoice_date",
      invoiceDate
        ? "The invoice date is not a real calendar date as read."
        : "No invoice date was read.",
    );
  else {
    run.add("invoice_date");
    if (invoiceDate < "2017-07-01")
      add(
        "date_before_gst",
        "medium",
        "invoice.invoice_date",
        "The invoice date is before GST began (1 July 2017).",
        [{ label: "Invoice date", value: invoiceDate }],
      );
    if (!asOf)
      skip("invoice_date_against_today", "No as-of date was supplied.");
    else if (invoiceDate > asOf)
      add(
        "date_in_future",
        "high",
        "invoice.invoice_date",
        "The invoice is dated in the future.",
        [
          { label: "Invoice date", value: invoiceDate },
          { label: "Checked on", value: asOf },
        ],
      );
    else if (daysBetween(invoiceDate, asOf) > t.oldBillDays)
      add(
        "date_old",
        "low",
        "invoice.invoice_date",
        `The invoice is more than ${t.oldBillDays} days old.`,
        [
          { label: "Invoice date", value: invoiceDate },
          {
            label: "Days before the check date",
            value: String(daysBetween(invoiceDate, asOf)),
          },
        ],
      );
    const due = invoice.invoice.due_date;
    if (isIsoDate(due) && due < invoiceDate)
      add(
        "due_before_invoice",
        "medium",
        "invoice.due_date",
        "The due date is before the invoice date.",
        [
          { label: "Invoice date", value: invoiceDate },
          { label: "Due date", value: due },
        ],
      );
  }

  // ── Earlier bills: duplicate and price change ───────────────────────────────
  const history = input.history ?? [];
  const number = normaliseInvoiceNumber(invoice.invoice.invoice_number);
  if (!history.length) {
    skip("duplicate", "No earlier bills were supplied.");
    skip("price_change", "No earlier bills were supplied.");
  } else {
    run.add("duplicate");
    const sameSupplier = (bill: EarlierBill) =>
      !!supplierGstin &&
      bill.supplierGstin?.trim().toUpperCase() === supplierGstin;
    for (const bill of history) {
      const reference = quote(bill.reference, 40);
      if (
        number &&
        sameSupplier(bill) &&
        normaliseInvoiceNumber(bill.invoiceNumber) === number
      ) {
        const evidence = [
          { label: "Earlier bill", value: reference },
          { label: "Supplier GSTIN", value: supplierGstin! },
          {
            label: "Invoice number",
            value: `${quote(invoice.invoice.invoice_number, 30)} / earlier ${quote(bill.invoiceNumber, 30)}`,
          },
        ];
        if (lowNumber || lowSupplier)
          askPhoto(
            "invoice.invoice_number",
            `The invoice number or GSTIN was read with low confidence and matches earlier bill ${reference}. Compare with the photo before treating it as a duplicate.`,
          );
        else
          add(
            "duplicate_invoice",
            "high",
            "invoice.invoice_number",
            "An earlier bill has the same supplier GSTIN and invoice number.",
            evidence,
          );
      } else if (
        totals.grand !== null &&
        bill.grandTotalPaise === totals.grand &&
        isIsoDate(invoiceDate) &&
        bill.invoiceDate === invoiceDate &&
        (!supplierGstin || !bill.supplierGstin || sameSupplier(bill))
      ) {
        if (lowTotals || lowDate)
          askPhoto(
            "totals.grand_total",
            `The amount or date was read with low confidence and matches earlier bill ${reference}.`,
          );
        else
          add(
            "duplicate_candidate",
            "medium",
            "invoice",
            "An earlier bill has the same amount and date. It may be the same bill entered under another number.",
            [
              { label: "Earlier bill", value: reference },
              { label: "Amount", value: formatPaise(totals.grand) },
              { label: "Date", value: invoiceDate },
              {
                label: "Invoice numbers",
                value: `${quote(invoice.invoice.invoice_number, 30) || "none"} / earlier ${quote(bill.invoiceNumber, 30) || "none"}`,
              },
            ],
          );
      }
    }

    // Price change against the most recent earlier bill that has the same item in the same unit.
    if (!supplierGstin)
      skip(
        "price_change",
        "No supplier GSTIN, so earlier bills cannot be tied to this supplier.",
      );
    else {
      const earlier = history
        .filter(
          (bill) =>
            sameSupplier(bill) &&
            isIsoDate(bill.invoiceDate) &&
            normaliseInvoiceNumber(bill.invoiceNumber) !== number &&
            (!isIsoDate(invoiceDate) || bill.invoiceDate! <= invoiceDate),
        )
        .sort((a, b) =>
          a.invoiceDate! < b.invoiceDate!
            ? 1
            : a.invoiceDate! > b.invoiceDate!
              ? -1
              : 0,
        );
      if (!earlier.length)
        skip(
          "price_change",
          "No earlier dated bill from this supplier GSTIN was supplied.",
        );
      else run.add("price_change");
      const key = (code: string | null, description: string | null) =>
        normaliseName(code)
          ? `code:${normaliseName(code)}`
          : normaliseName(description)
            ? `name:${normaliseName(description)}`
            : null;
      invoice.items.forEach((line, index) => {
        if (!earlier.length || lowLine[index] || line.rate === null) return;
        const itemKey = key(line.supplier_item_code, line.description);
        const unit = normaliseUnit(line.unit);
        const ratePaise = rupeesToPaise(line.rate);
        if (!itemKey || ratePaise === null) return;
        for (const bill of earlier) {
          const match = (bill.lines ?? []).find(
            (l) => key(l.itemCode, l.description) === itemKey,
          );
          if (!match) continue;
          if (
            match.ratePaise === null ||
            !Number.isSafeInteger(match.ratePaise) ||
            match.ratePaise <= 0
          )
            break;
          if (!unit || normaliseUnit(match.unit) !== unit) {
            skip(
              "price_change",
              `${lineLabel(line, index)}: the unit differs from, or is unclear against, the earlier bill, so rates were not compared.`,
            );
            break;
          }
          const change = basisPoints(
            ratePaise - match.ratePaise,
            match.ratePaise,
          )!;
          if (Math.abs(change) >= t.priceChangeBps)
            add(
              "price_changed",
              "info",
              `items.${index}.rate`,
              `${lineLabel(line, index)}: the rate is ${change > 0 ? "higher" : "lower"} than on the last bill. This is a change to look at, not an error.`,
              [
                {
                  label: "Rate on this bill",
                  value: `${formatPaise(ratePaise)} per ${unit}`,
                },
                {
                  label: `Rate on ${quote(bill.reference, 40)} (${bill.invoiceDate})`,
                  value: `${formatPaise(match.ratePaise)} per ${unit}`,
                },
                { label: "Change", value: formatBps(change) },
              ],
            );
          break;
        }
      });
    }
  }

  const order: Record<Severity, number> = {
    high: 0,
    medium: 1,
    low: 2,
    info: 3,
  };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  const problems = findings.filter((f) => f.severity !== "info").length;
  const status = findings.length
    ? "findings"
    : photo.length
      ? "check_photo"
      : "no_findings";
  const body = { findings, photo, skipped, caveats };
  return {
    kind: "supplier_bill_check",
    fingerprint: fingerprint("supplier-bill", [
      supplierGstin,
      number,
      invoiceDate,
    ]),
    revision: revision(body),
    status,
    summary:
      status === "no_findings"
        ? "The checks that ran found nothing. This does not confirm the bill is correct."
        : `${problems} thing${problems === 1 ? "" : "s"} to look at, ${findings.length - problems} note${findings.length - problems === 1 ? "" : "s"}, ${photo.length} field${photo.length === 1 ? "" : "s"} to check against the photo. Nothing on the bill was changed.`,
    findings,
    checkThePhoto: photo,
    checksRun: [...run].sort(),
    checksSkipped: skipped,
    caveats,
    authorizedActions: NO_ACTIONS,
  };
}
