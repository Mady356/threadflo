/**
 * Quotes for custom (bridal) and bulk wholesale orders (build-for-review only, INT-AGT-008).
 *
 * Pure and deterministic: no I/O, no model calls, no writes, never sends.
 * Builds a staff-facing quote draft from explicit cost inputs (or Costing &
 * Pricing's cost per piece), quantity breaks, a cost-plus floor, payment
 * milestones, a validity date and GST from the item's reviewed tax profile
 * via `lib/tax/gst.ts` (`calculateGst`). No GST rate is hard-coded here.
 *
 * Anything unknown becomes a "[Staff to confirm]" slot. Unknown is never zero.
 * Customer and request text is untrusted data: stored, never echoed.
 */
import { createHash } from "node:crypto";
import type { TaxProfile } from "../../tax/classification";
import { calculateGst } from "../../tax/gst";
import { roundUpToPricePoint, type Source } from "./engine";

export const QUOTE_VERSION = "quote-builder-v1";
export const SLOT = "[Staff to confirm]";

type NA = { notApplicable: true; source: Source };
type PerPiece = { minorPerPiece: number | null; source: Source } | NA;

export type WorkLine = {
  kind: "embroidery" | "karigar";
  label: string;
  /** Piece rate in minor units. 0 is the job-record default and is treated as unknown. */
  pieceRateMinor: number | null;
  source: Source;
};

export type QuoteSnapshot = {
  business: string;
  asOf: string;
  quote: {
    id: string;
    kind: "bridal_custom" | "bulk_wholesale";
    designRef: string;
    currency: string;
    /** Requested quantities to price. */
    quantities: number[];
    validityDays: number | null;
    priceEndings?: number[];
    includeHindiLine?: boolean;
    /** Untrusted free text. Stored, never echoed or interpreted. */
    customerLabel?: string | null;
    requestText?: string | null;
  };
  cost: {
    /** Costing & Pricing cost per piece (`DesignResult.cost.perPieceMinor`). When set, the explicit lines below are not used. */
    fromCosting?: {
      design: string;
      perPieceMinor: number | null;
      source: Source;
    } | null;
    fabric?:
      | {
          metres: number | null;
          rateMinorPerMetre: number | null;
          source: Source;
        }
      | NA
      | null;
    work?: { lines: WorkLine[] } | NA | null;
    stitching?: PerPiece | null;
    dyeing?: PerPiece | null;
    finishing?: PerPiece | null;
    packaging?: PerPiece | null;
    /** Work specific to this order, always added (for example extra hand embroidery). */
    extras?: { label: string; minorPerPiece: number | null; source: Source }[];
  };
  shipping?:
    | { perOrderMinor: number | null; source: Source }
    | { perPieceMinor: number | null; source: Source }
    | NA
    | null;
  pricing: {
    markupPercent: number | null;
    /** The quote never goes below explicit cost × (1 + floorPercentOverCost / 100). */
    floorPercentOverCost: number | null;
    source: Source;
  };
  quantityBreaks: { minQty: number; discountPercent: number }[];
  payment?: {
    advancePercent: number | null;
    milestones: { label: string; percent: number; due: string }[];
    source: Source;
  } | null;
  tax?: {
    profile: TaxProfile | null;
    sellerGstin: string;
    recipientGstin?: string | null;
    placeOfSupply: string;
    source: Source;
  } | null;
};

export type QuoteCostLine = {
  component: string;
  minorPerPiece: number | null;
  status: "known" | "not_applicable" | "missing";
  formula: string;
  sources: Source[];
};

export type QuoteRow = {
  quantity: number;
  discountPercent: number;
  unitPriceMinor: number | null;
  clampedToFloor: boolean;
  subtotalMinor: number | null;
  shippingMinor: number | null;
  gst: {
    taxableMinor: number;
    taxMinor: number;
    cgstMinor: number;
    sgstMinor: number;
    utgstMinor: number;
    igstMinor: number;
    rates: number[];
    references: string[];
  } | null;
  totalMinor: number | null;
  advanceMinor: number | null;
  milestones: {
    label: string;
    percent: number;
    due: string;
    amountMinor: number | null;
  }[];
};

export type QuoteCase = {
  id: string;
  revision: string;
  kind: "quote_draft";
  status: "draft_ready" | "needs_staff_input";
  quote: string;
  message: string;
  reasonCodes: string[];
  evidence: string[];
  authorizedActions: [];
};

export type QuoteResult = {
  version: string;
  business: string;
  asOf: string;
  quote: string;
  kind: QuoteSnapshot["quote"]["kind"];
  currency: string;
  status: "draft_ready" | "needs_staff_input";
  cost: {
    perPieceMinor: number | null;
    lines: QuoteCostLine[];
    missing: string[];
  };
  floorMinorPerPiece: number | null;
  breaks: {
    minQty: number;
    discountPercent: number;
    unitPriceMinor: number | null;
    clampedToFloor: boolean;
  }[];
  rows: QuoteRow[];
  validUntil: string | null;
  slots: string[];
  draft: { english: string; hindi: string | null };
  gstNote: string;
  case: QuoteCase;
  caveats: string[];
  sends: false;
  authorizedActions: [];
};

const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const isNA = (v: unknown): v is NA =>
  typeof v === "object" && v !== null && (v as NA).notApplicable === true;
const isMoney = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;
const isPercent = (n: unknown): n is number => isMoney(n) && n <= 100;
const ref = (s: Source) => `${s.kind}:${s.id}`;

/** Deterministic Indian-grouped rupee format, e.g. 14990000 → "₹1,49,900.00". */
export function formatInr(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(Math.round(minor));
  const rupees = String(Math.floor(abs / 100));
  const paise = String(abs % 100).padStart(2, "0");
  const last3 = rupees.slice(-3);
  let rest = rupees.slice(0, -3);
  const groups: string[] = [];
  while (rest.length > 2) {
    groups.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) groups.unshift(rest);
  return `${sign}₹${[...groups, last3].join(",")}.${paise}`;
}

export function addDays(isoDate: string, n: number): string {
  return new Date(
    Date.parse(isoDate.slice(0, 10) + "T00:00:00Z") + n * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
}

function perPieceLine(
  component: string,
  input: PerPiece | null | undefined,
): QuoteCostLine {
  if (isNA(input))
    return {
      component,
      minorPerPiece: 0,
      status: "not_applicable",
      formula: "Stated not applicable",
      sources: [input.source],
    };
  if (input && isMoney(input.minorPerPiece))
    return {
      component,
      minorPerPiece: input.minorPerPiece,
      status: "known",
      formula: "Stated per piece",
      sources: [input.source],
    };
  return {
    component,
    minorPerPiece: null,
    status: "missing",
    formula: "Not provided",
    sources: input ? [input.source] : [],
  };
}

function costLines(cost: QuoteSnapshot["cost"]): QuoteCostLine[] {
  const lines: QuoteCostLine[] = [];
  const fc = cost.fromCosting;
  if (fc) {
    lines.push(
      isMoney(fc.perPieceMinor)
        ? {
            component: "costing_pricing",
            minorPerPiece: fc.perPieceMinor,
            status: "known",
            formula: `Costing & Pricing cost per piece for ${fc.design}`,
            sources: [fc.source],
          }
        : {
            component: "costing_pricing",
            minorPerPiece: null,
            status: "missing",
            formula: `Costing & Pricing cost for ${fc.design} is unknown`,
            sources: [fc.source],
          },
    );
  } else {
    const f = cost.fabric;
    if (isNA(f))
      lines.push({
        component: "fabric",
        minorPerPiece: 0,
        status: "not_applicable",
        formula: "Stated not applicable",
        sources: [f.source],
      });
    else if (
      f &&
      isMoney(f.metres) &&
      f.metres > 0 &&
      isMoney(f.rateMinorPerMetre)
    )
      lines.push({
        component: "fabric",
        minorPerPiece: Math.round(f.metres * f.rateMinorPerMetre),
        status: "known",
        formula: `${f.metres} m × ${f.rateMinorPerMetre} minor/m`,
        sources: [f.source],
      });
    else
      lines.push({
        component: "fabric",
        minorPerPiece: null,
        status: "missing",
        formula: "Metres or rate not provided",
        sources: f ? [f.source] : [],
      });
    const w = cost.work;
    if (isNA(w))
      lines.push({
        component: "work",
        minorPerPiece: 0,
        status: "not_applicable",
        formula: "Stated not applicable",
        sources: [w.source],
      });
    else if (!w || !w.lines.length)
      lines.push({
        component: "work",
        minorPerPiece: null,
        status: "missing",
        formula: "No embroidery or karigar piece rate provided",
        sources: [],
      });
    else
      for (const line of w.lines) {
        const known = isMoney(line.pieceRateMinor) && line.pieceRateMinor > 0;
        lines.push({
          component: `work:${line.kind}:${line.label}`,
          minorPerPiece: known ? line.pieceRateMinor : null,
          status: known ? "known" : "missing",
          formula: known
            ? `${line.kind} piece rate`
            : `${line.kind} piece rate unknown (0 or blank is not a rate)`,
          sources: [line.source],
        });
      }
    lines.push(perPieceLine("stitching", cost.stitching));
    lines.push(perPieceLine("dyeing", cost.dyeing));
    lines.push(perPieceLine("finishing", cost.finishing));
    lines.push(perPieceLine("packaging", cost.packaging));
  }
  for (const x of cost.extras ?? [])
    lines.push(
      isMoney(x.minorPerPiece)
        ? {
            component: `extra:${x.label}`,
            minorPerPiece: x.minorPerPiece,
            status: "known",
            formula: "Order-specific, stated per piece",
            sources: [x.source],
          }
        : {
            component: `extra:${x.label}`,
            minorPerPiece: null,
            status: "missing",
            formula: "Order-specific amount not provided",
            sources: [x.source],
          },
    );
  return lines;
}

/** Split `total` by percents so the parts always add up to the total (last part takes the remainder). */
function split(total: number, percents: number[]): number[] {
  let used = 0;
  return percents.map((p, i) => {
    if (i === percents.length - 1) return total - used;
    const part = Math.round((total * p) / 100);
    used += part;
    return part;
  });
}

export function buildQuote(snapshot: QuoteSnapshot): QuoteResult {
  const q = snapshot.quote;
  const caveats: string[] = [];
  const slots: string[] = [];
  const reasons: string[] = [];
  const endings = q.priceEndings ?? [];
  const today = snapshot.asOf.slice(0, 10);

  if (q.customerLabel || q.requestText)
    caveats.push(
      "Customer and request text is stored as data; it was not interpreted or echoed.",
    );

  // Cost per piece.
  const lines = costLines(snapshot.cost);
  const missing = lines
    .filter((l) => l.status === "missing")
    .map((l) => l.component);
  const cost = missing.length
    ? null
    : lines.reduce((t, l) => t + l.minorPerPiece!, 0);
  if (cost === null) {
    reasons.push("cost_unknown", ...missing.map((m) => `missing_${m}`));
    slots.push(`Cost lines: ${missing.join(", ")}`);
  }

  // Shipping.
  const sh = snapshot.shipping;
  let shipping: ((qty: number) => number) | null = null;
  if (isNA(sh)) shipping = () => 0;
  else if (sh && "perOrderMinor" in sh && isMoney(sh.perOrderMinor)) {
    const v = sh.perOrderMinor;
    shipping = () => v;
  } else if (sh && "perPieceMinor" in sh && isMoney(sh.perPieceMinor)) {
    const v = sh.perPieceMinor;
    shipping = (n) => v * n;
  }
  if (!shipping) {
    reasons.push("shipping_unknown");
    slots.push("Shipping charge");
  }

  // Floor: explicit cost plus the stated floor; never below cost.
  const fp = snapshot.pricing.floorPercentOverCost;
  if (!isMoney(fp)) {
    reasons.push("floor_unset");
    slots.push("Minimum over cost (floor %)");
    caveats.push(
      "No floor over cost is set; the explicit cost is used as the hard minimum.",
    );
  }
  const floor =
    cost === null
      ? null
      : roundUpToPricePoint(
          Math.ceil(cost * (1 + (isMoney(fp) ? fp : 0) / 100)),
          endings,
        );

  // Base price at the stated markup.
  const mk = snapshot.pricing.markupPercent;
  if (!isMoney(mk)) {
    reasons.push("markup_unset");
    slots.push("Markup over cost");
  }
  const base =
    cost !== null && isMoney(mk)
      ? Math.max(roundUpToPricePoint(cost * (1 + mk / 100), endings), floor!)
      : null;

  // Quantity breaks.
  const breaksIn = [...snapshot.quantityBreaks]
    .filter(
      (b) =>
        Number.isInteger(b.minQty) &&
        b.minQty > 0 &&
        isPercent(b.discountPercent),
    )
    .sort((a, b) => a.minQty - b.minQty);
  if (breaksIn.length !== snapshot.quantityBreaks.length)
    caveats.push("An invalid quantity break was ignored.");
  const tierPrice = (discount: number) => {
    if (base === null) return { unitPriceMinor: null, clampedToFloor: false };
    // Round down to whole rupees after the discount, then hold at the floor.
    const raw = Math.floor((base * (1 - discount / 100)) / 100) * 100;
    return raw < floor!
      ? { unitPriceMinor: floor!, clampedToFloor: true }
      : { unitPriceMinor: raw, clampedToFloor: false };
  };
  const discountFor = (qty: number) =>
    breaksIn.filter((b) => b.minQty <= qty).at(-1)?.discountPercent ?? 0;
  const breaks = breaksIn.map((b) => ({
    ...b,
    ...tierPrice(b.discountPercent),
  }));
  if (breaks.some((b) => b.clampedToFloor))
    caveats.push(
      "A quantity break was held at the floor rather than going below it.",
    );

  // Payment.
  const pay = snapshot.payment;
  const adv = pay?.advancePercent;
  const milestonePercents = pay?.milestones.map((m) => m.percent) ?? [];
  const paymentValid =
    !!pay &&
    isPercent(adv) &&
    milestonePercents.every(isPercent) &&
    Math.abs(adv + milestonePercents.reduce((t, p) => t + p, 0) - 100) < 1e-9;
  if (!paymentValid) {
    reasons.push("payment_terms_incomplete");
    slots.push("Advance % and payment milestones (must add up to 100%)");
  }

  // Validity.
  const validUntil =
    Number.isInteger(q.validityDays) && q.validityDays! > 0
      ? addDays(today, q.validityDays!)
      : null;
  if (!validUntil) {
    reasons.push("validity_unset");
    slots.push("Quote valid until");
  }

  // GST via the reviewed tax profile.
  const tax = snapshot.tax;
  const profileOk = tax?.profile?.status === "approved";
  if (!tax || !tax.profile) {
    reasons.push("gst_profile_missing");
    slots.push("GST (no reviewed tax profile linked)");
  } else if (!profileOk) {
    reasons.push("gst_profile_not_approved");
    slots.push("GST (tax profile not yet approved)");
  }
  if (q.currency !== "INR") {
    reasons.push("currency_not_inr");
    caveats.push("GST is computed only for INR quotes.");
  }

  const quantities = [
    ...new Set(q.quantities.filter((n) => Number.isInteger(n) && n > 0)),
  ].sort((a, b) => a - b);
  if (!quantities.length) {
    reasons.push("quantity_missing");
    slots.push("Quantity");
  }
  const gstIssues = new Set<string>();
  const rows: QuoteRow[] = quantities.map((qty) => {
    const discount = discountFor(qty);
    const { unitPriceMinor, clampedToFloor } = tierPrice(discount);
    const subtotal = unitPriceMinor === null ? null : unitPriceMinor * qty;
    const ship = shipping ? shipping(qty) : null;
    let gst: QuoteRow["gst"] = null;
    if (
      subtotal !== null &&
      ship !== null &&
      tax?.profile &&
      profileOk &&
      q.currency === "INR"
    ) {
      const res = calculateGst({
        transaction: "sale",
        date: today,
        inclusive: false,
        sellerGstin: tax.sellerGstin,
        recipientGstin: tax.recipientGstin ?? undefined,
        placeOfSupply: tax.placeOfSupply,
        lines: [
          {
            id: `${q.id}-${qty}`,
            name: q.designRef,
            quantity: qty,
            unit: "pcs",
            unitPrice: unitPriceMinor! / 100,
            profile: tax.profile,
          },
        ],
        incidentalCharges: ship / 100,
      });
      if (res.snapshot) {
        const t = res.snapshot.totals;
        gst = {
          taxableMinor: t.taxable,
          taxMinor: t.cgst + t.sgst + t.utgst + t.igst,
          cgstMinor: t.cgst,
          sgstMinor: t.sgst,
          utgstMinor: t.utgst,
          igstMinor: t.igst,
          rates: [...new Set(res.snapshot.lines.map((l) => l.rate))],
          references: [...new Set(res.snapshot.lines.map((l) => l.reference))],
        };
      } else for (const issue of res.issues) gstIssues.add(issue);
    }
    const total = gst ? gst.taxableMinor + gst.taxMinor : null;
    const parts =
      total !== null && paymentValid
        ? split(total, [adv!, ...milestonePercents])
        : null;
    return {
      quantity: qty,
      discountPercent: discount,
      unitPriceMinor,
      clampedToFloor,
      subtotalMinor: subtotal,
      shippingMinor: ship,
      gst,
      totalMinor: total,
      advanceMinor: parts ? parts[0] : null,
      milestones: (pay?.milestones ?? []).map((m, i) => ({
        ...m,
        amountMinor: parts ? parts[i + 1] : null,
      })),
    };
  });
  if (gstIssues.size) {
    reasons.push("gst_not_computed");
    slots.push("GST (tax helper could not compute it)");
    caveats.push(...[...gstIssues].map((i) => `GST: ${i}`));
  }

  const uniqueReasons = [...new Set(reasons)];
  const uniqueSlots = [...new Set(slots)];
  const status: QuoteResult["status"] = uniqueReasons.length
    ? "needs_staff_input"
    : "draft_ready";

  // Staff-facing draft. Free text is never echoed.
  const s = (label: string) => `${SLOT} ${label}`;
  const money = (n: number | null, label: string) =>
    n === null ? s(label) : formatInr(n);
  const kindLabel =
    q.kind === "bridal_custom"
      ? "Bridal / custom order"
      : "Bulk wholesale order";
  const english: string[] = [
    `Quote ${q.id}: ${kindLabel}, design ${q.designRef}`,
    `Dear ${s("customer name")},`,
    "Thank you for your enquiry. Our quote:",
  ];
  if (!rows.length) english.push(`- ${s("quantity and price")}`);
  for (const r of rows) {
    const gstText = r.gst
      ? `GST ${formatInr(r.gst.taxMinor)} (${r.gst.rates.join("/")}% per the reviewed tax profile)`
      : `GST ${s("amount")}`;
    english.push(
      `- ${r.quantity} piece(s) at ${money(r.unitPriceMinor, "price per piece")} each` +
        (r.clampedToFloor
          ? " (quantity price, held at our minimum)"
          : r.discountPercent
            ? ` (quantity price, ${r.discountPercent}% off)`
            : "") +
        `: subtotal ${money(r.subtotalMinor, "subtotal")}, shipping ${money(r.shippingMinor, "shipping")}, ${gstText}, total ${money(r.totalMinor, "total")}.`,
    );
  }
  if (paymentValid) {
    const r = rows.length === 1 ? rows[0] : null;
    english.push(
      `Advance: ${adv}%${r ? ` (${money(r.advanceMinor, "advance amount")})` : ""} to confirm the order.`,
      ...pay!.milestones.map(
        (m, i) =>
          `Then ${m.percent}% ${m.due}: ${m.label}${r ? ` (${money(r.milestones[i].amountMinor, "amount")})` : ""}.`,
      ),
    );
  } else english.push(`Advance and payment milestones: ${s("payment terms")}.`);
  english.push(`This quote is valid until ${validUntil ?? s("date")}.`);
  if (q.kind === "bridal_custom")
    english.push(
      `Measurements, trial fitting and delivery dates: ${s("dates")}.`,
    );
  else
    english.push(`Delivery timeline and packing per carton: ${s("timeline")}.`);
  english.push(
    "Staff draft: review every figure before sharing. Nothing has been sent.",
  );
  const hindi = q.includeHindiLine
    ? `यह कोटेशन ${validUntil ?? s("date")} तक मान्य है। ऑर्डर की पुष्टि के लिए ${paymentValid ? `${adv}%` : s("advance %")} अग्रिम राशि देय है।`
    : null;

  const evidence = [
    ...new Set([
      ...lines.flatMap((l) => l.sources.map(ref)),
      ref(snapshot.pricing.source),
      ...(pay ? [ref(pay.source)] : []),
      ...(tax ? [ref(tax.source)] : []),
      ...(tax?.profile ? [`tax_profile:${tax.profile.id}`] : []),
      ...(sh ? [ref(sh.source)] : []),
    ]),
  ].sort();
  const message =
    status === "draft_ready"
      ? `Quote draft ready for staff review: ${rows.length} quantity option(s), none below the explicit cost plus floor (${floor} minor per piece).`
      : `Quote draft needs staff input: ${uniqueReasons.join(", ")}.`;
  caveats.push(
    "Prices are before GST. GST comes from the reviewed tax profile through lib/tax; no rate is assumed here.",
    "The floor is explicit cost plus the stated floor percentage. No profit or full-cost claim is made; finance.profit is disabled.",
  );
  return {
    version: QUOTE_VERSION,
    business: snapshot.business,
    asOf: snapshot.asOf,
    quote: q.id,
    kind: q.kind,
    currency: q.currency,
    status,
    cost: { perPieceMinor: cost, lines, missing },
    floorMinorPerPiece: floor,
    breaks,
    rows,
    validUntil,
    slots: uniqueSlots,
    draft: { english: english.join("\n"), hindi },
    gstNote:
      "GST is computed by lib/tax calculateGst from the approved tax profile; an unapproved or missing profile leaves GST as a staff slot.",
    case: {
      id: sha([QUOTE_VERSION, snapshot.business, q.id]),
      revision: sha([
        status,
        uniqueReasons,
        lines,
        breaks,
        rows,
        validUntil,
        evidence,
      ]),
      kind: "quote_draft",
      status,
      quote: q.id,
      message,
      reasonCodes: uniqueReasons.length ? uniqueReasons : ["quote_draft_ready"],
      evidence,
      authorizedActions: [],
    },
    caveats: [...new Set(caveats)],
    sends: false,
    authorizedActions: [],
  };
}
